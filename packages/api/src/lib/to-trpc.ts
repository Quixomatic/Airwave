import { TRPCError } from "@trpc/server";

import { ApiError } from "../services/errors";

/** Map a service-layer ApiError onto tRPC's error codes; rethrow anything else unchanged. */
export function toTRPC(err: unknown): never {
  if (err instanceof ApiError) {
    const code =
      err.status === 404
        ? "NOT_FOUND"
        : err.status === 412
          ? "PRECONDITION_FAILED"
          : err.status === 403
            ? "FORBIDDEN"
            : "BAD_REQUEST";
    throw new TRPCError({ code, message: err.message });
  }
  throw err;
}
