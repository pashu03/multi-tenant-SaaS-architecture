import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic auth check only: if there's no sign of a session, send the user
 * to /login before rendering the app shell. Real authorization happens in the
 * API on every request.
 *
 * Which cookies are visible here matters:
 * - `od_at` (access token, Path=/) expires after ~15 minutes.
 * - `od_rt` (refresh token) is scoped to Path=/api/v1/auth, so the browser
 *   never sends it on page requests like /w/… — it can't be checked here.
 * - `od_csrf` (Path=/) lives as long as the refresh token, so it is the
 *   reliable "a session probably exists" hint once `od_at` has expired.
 * When only the hint is present, the client refreshes the session on its first
 * 401 and falls back to /login if that fails.
 */
const SESSION_HINT_COOKIES = ["od_at", "od_csrf", "od_rt"];

export function proxy(request: NextRequest) {
  const hasSession = SESSION_HINT_COOKIES.some((name) => request.cookies.has(name));
  if (hasSession) return NextResponse.next();

  const url = request.nextUrl.clone();
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/app", "/app/:path*", "/w/:path*", "/admin", "/admin/:path*"],
};
