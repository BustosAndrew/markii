import { apiPost } from "./client";
import { ApiClientError } from "./types";
import { MAX_PHOTO_BYTES, MAX_THROUGH_ROUTE_BYTES, PHOTO_EXTENSIONS, limitLabel } from "../upload-limits";

/**
 * Uploads a photo and answers with its address, which is opaque: store it, never
 * take it apart. State `PHOTO_LIMIT_TEXT` (`lib/upload-limits.ts`) beside every
 * control that calls this.
 */
export async function uploadProductImage(file: File, init?: RequestInit): Promise<{ url: string }> {
  if (!(file.type in PHOTO_EXTENSIONS)) {
    throw new ApiClientError(400, "VALIDATION_ERROR", "Only PNG, JPG, or WebP images are allowed.");
  }
  if (file.size > MAX_PHOTO_BYTES) {
    throw new ApiClientError(400, "VALIDATION_ERROR", `Image must be ${limitLabel(MAX_PHOTO_BYTES)} or smaller.`);
  }
  if (file.size > MAX_THROUGH_ROUTE_BYTES) return uploadDirect(file, init);

  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/uploads", { ...init, method: "POST", body: form });

  if (!res.ok) {
    let code = "INTERNAL";
    let message = res.statusText || "Upload failed";
    try {
      const body = await res.json();
      code = body?.error?.code ?? code;
      message = body?.error?.message ?? message;
    } catch {
      // ignore
    }
    throw new ApiClientError(res.status, code, message);
  }

  return (await res.json()) as { url: string };
}

/** Past what a request to Markii may carry, the photo goes straight to storage (D62). */
async function uploadDirect(file: File, init?: RequestInit): Promise<{ url: string }> {
  const slot = await apiPost<{ uploadUrl: string; method: string; headers: Record<string, string>; url: string }>(
    "/api/uploads/direct",
    { contentType: file.type, sizeBytes: file.size },
    init,
  );
  const put = await fetch(slot.uploadUrl, { method: slot.method, headers: slot.headers, body: file, signal: init?.signal }).catch(() => null);
  if (!put?.ok) throw new ApiClientError(502, "UPLOAD_FAILED", "The upload was interrupted. Check your connection and try again.");
  return { url: slot.url };
}
