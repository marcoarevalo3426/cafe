import { validRequestId } from "./request-id";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public requestId?: string,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

export function apiErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Please try again.";
  return error instanceof ApiError && error.status >= 500 && error.requestId
    ? `${message}\nRequest ID: ${error.requestId}`
    : message;
}

export async function readApiResponse<T>(response: Response): Promise<T> {
  let requestId =
    validRequestId(response.headers.get("X-Request-ID")) ??
    validRequestId(response.headers.get("x-amzn-requestid"));
  const retryAfter = response.headers.get("Retry-After");
  const retryAfterMs =
    retryAfter === null
      ? undefined
      : /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Math.max(0, Date.parse(retryAfter) - Date.now());
  let result: any;
  try {
    result = await response.json();
  } catch {
    // A proxy or an older server can return an HTML error page instead of JSON.
    throw new ApiError(
      "The app received an unexpected response. Refresh the page and try again.",
      response.status,
      requestId,
      retryAfterMs,
    );
  }
  requestId ??= validRequestId(result?.requestId);
  if (!response.ok)
    throw new ApiError(
      typeof result?.error === "string"
        ? result.error
        : "Something went wrong. Please try again.",
      response.status,
      requestId,
      retryAfterMs,
    );
  return result;
}
