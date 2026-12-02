import { ApiClientError } from "./types";

/** `409` `details.reason`, when the API named why the write was refused. */
export function conflictReason(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError) || error.code !== "CONFLICT") return undefined;
  if (!error.details || typeof error.details !== "object" || Array.isArray(error.details)) return undefined;
  const reason = (error.details as { reason?: unknown }).reason;
  return typeof reason === "string" ? reason : undefined;
}

export function conflictDetails(error: unknown): Record<string, unknown> {
  if (!(error instanceof ApiClientError) || error.code !== "CONFLICT") return {};
  if (!error.details || typeof error.details !== "object" || Array.isArray(error.details)) return {};
  return error.details as Record<string, unknown>;
}
