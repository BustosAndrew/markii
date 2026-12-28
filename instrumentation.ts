import type { Instrumentation } from "next";

/**
 * Errors in pages, and in routes that do not go through `handler` or `orgHandler`
 * (D151). Those two catch their own and note them in `lib/api.ts`.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { noteServerError } = await import("./lib/server-errors");
  // The route, not the address, which can hold a cart's or a download's token.
  await noteServerError(error, { method: request.method, path: context.routePath });
};
