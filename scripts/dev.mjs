#!/usr/bin/env node
/**
 * One-command local development: `npm run dev` from the repository root.
 *
 *  1. starts Docker Desktop if the Docker engine isn't running (Windows/macOS)
 *  2. starts Postgres, Redis and Mailpit (docker compose) and waits until Postgres is healthy
 *  3. applies database migrations
 *  4. runs the API (:8000) and the web app (:3000) together, with prefixed output
 *
 * Ctrl+C stops the API and web app. The database containers keep running (fast restarts);
 * stop them with `npm run dev:down`.
 * Uses only Node.js built-ins.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_DIR = path.join(ROOT, "apps", "api");
const WEB_DIR = path.join(ROOT, "apps", "web");
const isWin = process.platform === "win32";

const color = { api: "\x1b[36m", web: "\x1b[35m", dev: "\x1b[33m", err: "\x1b[31m", reset: "\x1b[0m" };
const log = (msg, tag = "dev") => console.log(`${color[tag] ?? ""}[${tag}]${color.reset} ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// On Windows, `uv`/`npm`/`docker` are resolved through the shell. All arguments are fixed constants
// in this file, so the command is passed as one string (no user input is ever interpolated).
function shellArgs(cmd, args) {
  return isWin ? [[cmd, ...args].join(" "), [], { shell: true }] : [cmd, args, {}];
}

function run(cmd, args, opts = {}) {
  const [c, a, extra] = shellArgs(cmd, args);
  return spawnSync(c, a, { cwd: ROOT, encoding: "utf8", ...extra, ...opts });
}

function fail(msg) {
  log(msg, "err");
  process.exit(1);
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

async function ensureDocker() {
  if (run("docker", ["info", "--format", "{{.ServerVersion}}"]).status === 0) return;
  if (!existsSync(path.join(ROOT, ".env"))) fail("No .env file. Run: python scripts/generate_secrets.py");
  const desktop = isWin
    ? "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"
    : process.platform === "darwin" ? "/Applications/Docker.app" : null;
  if (!desktop || !existsSync(desktop)) fail("Docker is not running. Start Docker and try again.");
  log("Starting Docker Desktop (first start can take a minute)…");
  if (isWin) spawn(desktop, [], { detached: true, stdio: "ignore" }).unref();
  else spawn("open", ["-a", "Docker"], { detached: true, stdio: "ignore" }).unref();
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    if (run("docker", ["info", "--format", "{{.ServerVersion}}"]).status === 0) return;
  }
  fail("Docker did not start within 3 minutes. Open Docker Desktop manually and retry.");
}

async function startInfra() {
  log("Starting Postgres, Redis and Mailpit…");
  const up = run("docker", ["compose", "up", "-d", "postgres", "redis", "mailpit"], { stdio: "inherit" });
  if (up.status !== 0) fail("docker compose failed (see output above).");
  for (let i = 0; i < 60; i++) {
    const ps = run("docker", ["compose", "ps", "postgres", "--format", "{{.Health}}"]);
    if (ps.stdout.trim() === "healthy") return;
    await sleep(1000);
  }
  fail("Postgres did not become healthy. Check: docker compose logs postgres");
}

function migrate() {
  log("Applying database migrations…");
  const r = run("uv", ["run", "alembic", "upgrade", "head"], { cwd: API_DIR, stdio: "inherit" });
  if (r.status !== 0) fail("Migrations failed (see output above).");
}

const children = [];

function start(tag, cmd, args, cwd) {
  const [c, a, extra] = shellArgs(cmd, args);
  const child = spawn(c, a, { cwd, ...extra, env: { ...process.env, FORCE_COLOR: "1" } });
  const prefix = (stream) => {
    let buffer = "";
    stream.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) console.log(`${color[tag]}[${tag}]${color.reset} ${line}`);
    });
  };
  prefix(child.stdout);
  prefix(child.stderr);
  child.on("exit", (code) => {
    if (!shuttingDown) {
      log(`${tag} exited (code ${code}). Stopping everything.`, "err");
      shutdown(1);
    }
  });
  children.push(child);
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("Stopping API and web app… (database containers keep running; `npm run dev:down` stops them)");
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (isWin) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

await ensureDocker();
await startInfra();
migrate();

if (!existsSync(path.join(WEB_DIR, "node_modules"))) {
  log("Installing web dependencies…");
  if (run("npm", ["install"], { cwd: WEB_DIR, stdio: "inherit" }).status !== 0) fail("npm install failed.");
}

if (await portInUse(8000)) {
  log("Port 8000 is already in use. Assuming the API is already running and not starting another.");
} else {
  start("api", "uv", ["run", "uvicorn", "--factory", "omnidesk.main:app_factory", "--host", "127.0.0.1",
    "--port", "8000", "--reload"], API_DIR);
}
if (await portInUse(3000)) {
  log("Port 3000 is already in use. Assuming the web app is already running and not starting another.");
} else {
  start("web", "npm", ["run", "dev"], WEB_DIR);
}

log("Ready soon → app http://localhost:3000 · API docs http://localhost:8000/api/docs · emails http://localhost:8025");
if (children.length === 0) process.exit(0);
