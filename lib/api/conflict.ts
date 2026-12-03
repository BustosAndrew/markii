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

/**
 * Zod's own issue text from a `400 VALIDATION_ERROR`. The HTTP wrapper sets
 * `message` to "Invalid input" and puts the issues in `details` — screens that
 * show `error.message` would hide "Two options cover the same number of stores."
 */
export function validationIssueMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError) || error.status !== 400) return undefined;
  if (!Array.isArray(error.details)) return undefined;
  for (const issue of error.details) {
    if (!issue || typeof issue !== "object" || !("message" in issue)) continue;
    const message = (issue as { message: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return undefined;
}

/** `400 VALIDATION_ERROR` `details.field` — translations send `fields.{key}`. */
export function validationField(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError) || error.status !== 400) return undefined;
  if (!error.details || typeof error.details !== "object" || Array.isArray(error.details)) return undefined;
  const field = (error.details as { field?: unknown }).field;
  return typeof field === "string" && field.trim() ? field.trim() : undefined;
}
