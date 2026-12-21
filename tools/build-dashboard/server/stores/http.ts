export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Per-request deadline for store calls. The signal also aborts reading the body, so a stalled stream can't hang a panel. */
export const STORE_TIMEOUT_MS = 20_000;
export const deadline = () => AbortSignal.timeout(STORE_TIMEOUT_MS);

export class StoreError extends Error {
  constructor(
    readonly source: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Reads an error body from any of the three APIs without ever echoing request headers. */
export async function storeFail(source: string, res: Response): Promise<never> {
  let message = res.statusText || `HTTP ${res.status}`;
  try {
    const body = (await res.json()) as { errors?: { detail?: string; title?: string; message?: string }[]; error?: { message?: string } | string; error_description?: string };
    message =
      body.errors?.[0]?.detail ?? body.errors?.[0]?.message ?? body.errors?.[0]?.title ?? (typeof body.error === "string" ? body.error_description ?? body.error : body.error?.message) ?? message;
  } catch {
    /* not JSON */
  }
  throw new StoreError(source, res.status, `${source} ${res.status}: ${message}`);
}
