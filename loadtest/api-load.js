// OmniDesk API load test (k6). Exercises the authenticated, tenant-scoped read paths people hit most,
// plus a task write path. It registers its own throw-away users (email verification read from Mailpit),
// so run it only against a development/staging stack with EMAIL_MODE=mock — never production.
//
//   docker run --rm -v "$PWD/loadtest:/scripts" grafana/k6:1.3.0 run /scripts/api-load.js \
//     -e BASE_URL=http://host.docker.internal:8000 -e MAILPIT_URL=http://host.docker.internal:8025
//
// AI, Gemini and other paid/external calls are deliberately excluded.
import http from "k6/http";
import { check, group, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:8000";
const MAILPIT = __ENV.MAILPIT_URL || "http://localhost:8025";
const USERS = Number(__ENV.USERS || 5);
const PASSWORD = "Load-Test-Password-42";

export const options = {
  scenarios: {
    readers: {
      executor: "ramping-vus",
      exec: "reader",
      stages: [
        { duration: "30s", target: Number(__ENV.VUS || 20) },
        { duration: __ENV.HOLD || "2m", target: Number(__ENV.VUS || 20) },
        { duration: "20s", target: 0 },
      ],
    },
    writers: {
      executor: "constant-arrival-rate",
      exec: "writer",
      rate: Number(__ENV.WRITES_PER_SECOND || 2),
      timeUnit: "1s",
      duration: "2m30s",
      preAllocatedVUs: 10,
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:read}": ["p(95)<500"],
    "http_req_duration{kind:write}": ["p(95)<800"],
  },
  setupTimeout: "120s",
};

const overviewTime = new Trend("omnidesk_overview_ms", true);

function verificationToken(email) {
  for (let i = 0; i < 30; i++) {
    const res = http.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent("to:" + email)}`);
    const messages = (res.json("messages") || []);
    if (messages.length) {
      const text = http.get(`${MAILPIT}/api/v1/message/${messages[0].ID}`).json("Text");
      const match = /token=([\w\-.~%]+)/.exec(text);
      if (match) return decodeURIComponent(match[1]);
    }
    sleep(1);
  }
  throw new Error(`no verification email for ${email}`);
}

export function setup() {
  const run = Date.now();
  const accounts = [];
  for (let i = 0; i < USERS; i++) {
    const email = `loadtest-${run}-${i}@example.com`;
    const reg = http.post(`${BASE}/api/v1/auth/register`, JSON.stringify({
      email, password: PASSWORD, full_name: `Load Tester ${i}`,
    }), { headers: { "Content-Type": "application/json" } });
    check(reg, { "registered": (r) => r.status === 201 });
    const verified = http.post(`${BASE}/api/v1/auth/verify-email`,
      JSON.stringify({ token: verificationToken(email) }), { headers: { "Content-Type": "application/json" } });
    const token = verified.cookies.od_at && verified.cookies.od_at[0].value;
    check(verified, { "verified": (r) => r.status === 200 && !!token });
    const auth = { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } };
    const workspace = http.get(`${BASE}/api/v1/workspaces`, auth).json("0.id");
    for (let t = 0; t < 20; t++) {
      http.post(`${BASE}/api/v1/workspaces/${workspace}/tasks`,
        JSON.stringify({ title: `Seed task ${t}`, priority: ["low", "medium", "high"][t % 3] }), auth);
    }
    accounts.push({ token, workspace, email });
  }
  return { accounts };
}

function account(data) {
  return data.accounts[(__VU - 1) % data.accounts.length];
}

export function reader(data) {
  const { token, workspace } = account(data);
  const params = { headers: { Authorization: `Bearer ${token}` }, tags: { kind: "read" } };
  const w = `${BASE}/api/v1/workspaces/${workspace}`;
  group("dashboard", () => {
    const res = http.get(`${w}/overview`, params);
    overviewTime.add(res.timings.duration);
    check(res, { "overview 200": (r) => r.status === 200 });
    check(http.get(`${BASE}/api/v1/me`, params), { "me 200": (r) => r.status === 200 });
    check(http.get(`${w}/notifications/count`, params), { "count 200": (r) => r.status === 200 });
  });
  group("work", () => {
    check(http.get(`${w}/tasks`, params), { "tasks 200": (r) => r.status === 200 });
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 86400000);
    check(http.get(`${w}/calendar/events?start=${now.toISOString()}&end=${end.toISOString()}`, params),
      { "calendar 200": (r) => r.status === 200 });
    check(http.get(`${w}/knowledge/documents`, params), { "documents 200": (r) => r.status === 200 });
    check(http.get(`${w}/billing`, params), { "billing 200": (r) => r.status === 200 });
  });
  sleep(1);
}

export function writer(data) {
  const { token, workspace } = account(data);
  const params = { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                   tags: { kind: "write" } };
  const w = `${BASE}/api/v1/workspaces/${workspace}`;
  const created = http.post(`${w}/tasks`, JSON.stringify({ title: "Load test task", priority: "high" }), params);
  check(created, { "task created": (r) => r.status === 201 });
  if (created.status !== 201) return;
  const id = created.json("id");
  check(http.patch(`${w}/tasks/${id}`, JSON.stringify({ status: "done" }), params),
    { "task updated": (r) => r.status === 200 });
  check(http.del(`${w}/tasks/${id}`, null, params), { "task deleted": (r) => r.status === 204 });
}
