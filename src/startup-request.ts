import { ApiError } from "./api-response";

// Applied only to bootstrap GETs, never to order, payment or sign-in mutations.
export async function startupRequest<T>(
  request: (signal: AbortSignal) => Promise<T>,
  options: {
    wait?: (ms: number) => Promise<void>;
    random?: () => number;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const wait =
    options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(
            "The connection timed out. Please try again.",
          );
          error.name = "TimeoutError";
          reject(error);
          controller.abort();
        }, options.timeoutMs ?? 15000);
      });
      return await Promise.race([request(controller.signal), timeout]);
    } catch (error) {
      const temporary =
        error instanceof ApiError
          ? [408, 429, 500, 502, 503, 504].includes(error.status)
          : error instanceof TypeError ||
            (error instanceof Error &&
              ["AbortError", "TimeoutError"].includes(error.name));
      const retryAfter =
        error instanceof ApiError ? error.retryAfterMs : undefined;
      if (
        attempt === 2 ||
        !temporary ||
        (retryAfter !== undefined && retryAfter > 5000)
      )
        throw error;
      clearTimeout(timer);
      await wait(
        Math.max(
          Number.isFinite(retryAfter) ? retryAfter! : 0,
          1000 * 2 ** attempt +
            Math.floor((options.random ?? Math.random)() * 250),
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Unable to connect. Please try again.");
}
