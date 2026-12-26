import { apiBase, loadToken, saveToken, nativeHeaders } from "./platform";
import { readApiResponse } from "./api-response";
import { startupRequest } from "./startup-request";
let token: string | null = null;
export async function initializeSession() {
  token = await loadToken();
}
export async function setSession(next: string | null) {
  token = next;
  await saveToken(next);
}
export async function api<T = any>(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const adminAuth =
    process.env.CAFE_APP_SURFACE === "admin" &&
    ["/auth/request", "/auth/forgot-password", "/bootstrap"].includes(path);
  const request = async (signal?: AbortSignal) => {
    const r = await fetch(`${apiBase}/api${adminAuth ? "/admin" : ""}${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "include",
      ...(signal ? { signal } : {}),
      headers: {
        "Content-Type": "application/json",
        ...nativeHeaders,
        ...(process.env.CAFE_APP_SURFACE === "admin"
          ? { "X-Cafe-Surface": "admin" }
          : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return readApiResponse<T>(r);
  };
  return path === "/bootstrap" && body === undefined
    ? startupRequest(request)
    : request();
}
export const requestKey = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
