import type { FieldErrorDetail, ProblemDetails } from "./types";

export const API_BASE = "/api/v1";
export const CSRF_COOKIE = "od_csrf";
export const CSRF_HEADER = "X-CSRF-Token";

/** Normalised API error parsed from RFC 9457 problem+json (or a network failure). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly title: string;
  readonly errors: FieldErrorDetail[];
  readonly retryAfter: number | null;

  constructor(init: {
    status: number;
    code: string;
    detail?: string;
    title?: string;
    errors?: FieldErrorDetail[];
    retryAfter?: number | null;
  }) {
    super(init.detail || init.title || init.code);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.detail = init.detail ?? "";
    this.title = init.title ?? "";
    this.errors = init.errors ?? [];
    this.retryAfter = init.retryAfter ?? null;
  }

  /** True when the API could not be reached at all (server down, offline, proxy error). */
  get isNetworkError() {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }

  get isAuthError() {
    return this.status === 401;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) return decodeURIComponent(trimmed.slice(prefix.length));
  }
  return null;
}

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
  /** Skip the automatic refresh-and-retry on 401 (used by auth endpoints). */
  skipAuthRefresh?: boolean;
  /** Accept header (defaults to JSON). */
  accept?: string;
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function buildUrl(path: string, query?: Record<string, QueryValue>) {
  const url = path.startsWith("/api/") ? path : `${API_BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function parseError(response: Response): Promise<ApiError> {
  let problem: ProblemDetails = {};
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json")) {
    try {
      problem = (await response.json()) as ProblemDetails;
    } catch {
      problem = {};
    }
  }
  const retryAfterHeader = response.headers.get("retry-after");
  const retryAfter = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : null;
  // The API always answers with problem+json. A 5xx without a JSON body comes from the
  // web server's /api proxy itself (backend down or unreachable), not from the API.
  const proxyFailure = response.status >= 500 && !contentType.includes("json");
  const fallbackCode = proxyFailure
    ? "network_error"
    : response.status === 404
      ? "not_found"
      : response.status === 403
        ? "forbidden"
        : response.status === 401
          ? "not_authenticated"
          : response.status === 429
            ? "rate_limited"
            : response.status >= 500
              ? "server_error"
              : "request_failed";
  return new ApiError({
    status: response.status,
    code: problem.code ?? fallbackCode,
    detail: problem.detail ?? (response.status >= 500 ? "The server could not complete the request." : undefined),
    title: problem.title ?? response.statusText,
    errors: Array.isArray(problem.errors) ? problem.errors : [],
    retryAfter: Number.isFinite(retryAfter) ? retryAfter : null,
  });
}

async function rawRequest(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: options.accept ?? "application/json" };
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  if (UNSAFE_METHODS.has(method)) {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers[CSRF_HEADER] = csrf;
  }
  try {
    return await fetch(buildUrl(path, options.query), {
      method,
      headers,
      body,
      credentials: "same-origin",
      signal: options.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError({
      status: 0,
      code: "network_error",
      detail: "Can't reach the OmniDesk API. Check your connection or try again shortly.",
    });
  }
}

let refreshInFlight: Promise<boolean> | null = null;

/** Single-flight session refresh shared by every concurrent request. */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = rawRequest("/auth/refresh", { method: "POST" })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function toResult<T>(response: Response): Promise<T> {
  if (response.status === 204 || response.headers.get("content-length") === "0") {
    return undefined as T;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

/**
 * Typed fetch wrapper for the OmniDesk API.
 * - Sends the CSRF double-submit header on unsafe methods.
 * - On a 401, refreshes the session once (single-flight) and retries.
 * - Throws `ApiError` for every non-2xx response.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await rawRequest(path, options);
  if (response.status === 401 && !options.skipAuthRefresh && !path.startsWith("/auth/")) {
    const refreshed = await refreshSession();
    if (refreshed) response = await rawRequest(path, options);
  }
  if (!response.ok) throw await parseError(response);
  return toResult<T>(response);
}

/** Fetch a binary/JSON attachment (e.g. data export) and trigger a browser download. */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  let response = await rawRequest(path, { method: "GET" });
  if (response.status === 401) {
    if (await refreshSession()) response = await rawRequest(path, { method: "GET" });
  }
  if (!response.ok) throw await parseError(response);
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(href);
}

function xhrError(xhr: XMLHttpRequest): ApiError {
  let problem: ProblemDetails = {};
  try {
    problem = JSON.parse(xhr.responseText || "{}") as ProblemDetails;
  } catch {
    problem = {};
  }
  const status = xhr.status;
  const fallbackCode =
    status === 0 ? "network_error" : status === 413 ? "file_too_large" : status === 415 ? "unsupported_file" : "request_failed";
  return new ApiError({
    status,
    code: problem.code ?? fallbackCode,
    detail: problem.detail ?? (status === 0 ? "Can't reach the OmniDesk API. Check your connection or try again shortly." : undefined),
    title: problem.title,
    errors: Array.isArray(problem.errors) ? problem.errors : [],
  });
}

function sendForm<T>(url: string, form: FormData, onProgress?: (fraction: number) => void, signal?: AbortSignal) {
  return new Promise<{ status: number; result?: T; error?: ApiError }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) xhr.setRequestHeader(CSRF_HEADER, csrf);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        let result: T | undefined;
        try {
          result = xhr.responseText ? (JSON.parse(xhr.responseText) as T) : undefined;
        } catch {
          result = undefined;
        }
        resolve({ status: xhr.status, result });
      } else {
        resolve({ status: xhr.status, error: xhrError(xhr) });
      }
    };
    xhr.onerror = () => resolve({ status: 0, error: xhrError(xhr) });
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

/**
 * multipart/form-data upload with progress (fetch can't report upload progress).
 * Sends the CSRF header and refreshes the session once on a 401, like `api()`.
 */
export async function uploadForm<T>(
  path: string,
  buildForm: () => FormData,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<T> {
  const url = buildUrl(path);
  let outcome = await sendForm<T>(url, buildForm(), options.onProgress, options.signal);
  if (outcome.status === 401 && (await refreshSession())) {
    outcome = await sendForm<T>(url, buildForm(), options.onProgress, options.signal);
  }
  if (outcome.error) throw outcome.error;
  return outcome.result as T;
}

/** Map 422 field errors (`loc: ["body", "auth", "token"]`) to dotted form paths ("auth.token"). */
export function fieldErrorMap(error: ApiError): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of error.errors) {
    const loc = (Array.isArray(item.loc) ? item.loc : []).filter((part) => part !== "body" && part !== "query" && part !== "path");
    const key = loc.join(".");
    if (key && !map[key]) map[key] = item.msg;
  }
  return map;
}

export interface StreamEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * POST and consume a Server-Sent Events response (used by the AI assistant).
 * Validation errors arrive as normal JSON problems and are thrown as `ApiError` before any event.
 */
export async function streamEvents(
  path: string,
  options: { body?: unknown; signal?: AbortSignal; onEvent: (event: StreamEvent) => void },
): Promise<void> {
  const request: RequestOptions = { method: "POST", body: options.body, signal: options.signal, accept: "text/event-stream" };
  let response = await rawRequest(path, request);
  if (response.status === 401 && (await refreshSession())) response = await rawRequest(path, request);
  if (!response.ok) throw await parseError(response);
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) {
        try {
          options.onEvent({ event, data: JSON.parse(data) as Record<string, unknown> });
        } catch {
          // Ignore a malformed event rather than abort the whole answer.
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}
