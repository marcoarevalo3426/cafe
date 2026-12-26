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
  const route = path.split("?")[0];
  const adminAuth =
    process.env.CAFE_APP_SURFACE === "admin" &&
    ["/auth/request", "/auth/forgot-password", "/bootstrap"].includes(route);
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
    const result = await readApiResponse<T>(r);
    const resolveImages = (value: any): any => {
      if (Array.isArray(value)) {
        value.forEach(resolveImages);
        return value;
      }
      if (value && typeof value === "object")
        for (const key of Object.keys(value)) {
          if (
            key === "image" &&
            typeof value[key] === "string" &&
            value[key].startsWith("/api/menu-assets/")
          )
            value[key] = apiBase + value[key];
          else resolveImages(value[key]);
        }
      return value;
    };
    return apiBase ? (resolveImages(result) as T) : result;
  };
  return route === "/bootstrap" && body === undefined
    ? startupRequest(request)
    : request();
}
export const requestKey = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
