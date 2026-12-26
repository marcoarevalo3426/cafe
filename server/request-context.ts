import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { validRequestId } from "../src/request-id";

export const requestContext = new AsyncLocalStorage<{ requestId: string }>();
export const requestIdFor = (value?: unknown) =>
  validRequestId(value) ?? randomUUID();

export function safeErrorDetails(error: any) {
  const safeName = (value: unknown) =>
    typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(value)
      ? value
      : undefined;
  return {
    errorType: safeName(error?.name) ?? "Error",
    ...(validRequestId(error?.$metadata?.requestId)
      ? { providerRequestId: validRequestId(error.$metadata.requestId) }
      : {}),
    ...(Number.isInteger(error?.$metadata?.httpStatusCode)
      ? { providerStatus: error.$metadata.httpStatusCode }
      : {}),
    ...(Number.isInteger(error?.$metadata?.attempts)
      ? { providerAttempts: error.$metadata.attempts }
      : {}),
  };
}

export function requestRoute(path: string, route?: unknown) {
  if (Array.isArray(route)) route = route.includes(path) ? path : route[0];
  if (typeof route === "string") return route;
  return [
    "/api/bootstrap",
    "/api/admin/bootstrap",
    "/api/auth/request",
    "/api/admin/auth/request",
    "/health",
    "/hooks",
  ].includes(path)
    ? path
    : "unmatched";
}
