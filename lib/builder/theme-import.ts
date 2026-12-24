import "server-only";

import { z } from "zod";
import { ApiError } from "@/lib/api";
import type { Actor } from "@/lib/actions/types";
import { PRIVATE_BUCKET, downloadFile } from "@/lib/storage";
import { MAX_THEME_FILE_BYTES, limitLabel } from "@/lib/upload-limits";
import { themeFileSchema, type ThemeFile } from "@markii/renderer/theme-package";

/**
 * Where an uploaded theme package waits to be imported (D53), in the private
 * store. Under the actor's own prefix, so the import step can only ever read
 * what the same person uploaded.
 *
 * **A new path for every upload, never a reused slot.** A cache in front of the
 * store can answer with bytes a path no longer holds, so with one slot per
 * person, uploading a corrected file could import the previous one. A fresh id
 * per upload makes every read an address nothing has ever cached.
 */
export const uploadIdSchema = z.string().uuid();

export function themeImportPath(orgId: string, siteId: number, actor: Pick<Actor, "type" | "id">, uploadId: string): string {
  return `${orgId}/theme-imports/${siteId}/${actor.type}-${actor.id}/${uploadIdSchema.parse(uploadId)}.json`;
}

/** Read and check an uploaded theme file. Its images are verified separately, when stored. */
export async function readThemeFile(path: string): Promise<ThemeFile> {
  const got = await downloadFile(PRIVATE_BUCKET, path);
  if (!got.ok) {
    if (got.code === "configuration_required") {
      throw new ApiError("CONFIGURATION_REQUIRED", 503, "File storage is not configured, so a theme package cannot be read.", {
        resolution: got.resolution,
      });
    }
    throw new ApiError("NOT_FOUND", 404, "No theme package has been uploaded for this import. Upload the file first.", {
      reason: "no_upload",
    });
  }
  if (got.bytes.length > MAX_THEME_FILE_BYTES) {
    throw new ApiError("CONFLICT", 409, `This theme file is over the ${limitLabel(MAX_THEME_FILE_BYTES)} limit.`, { reason: "package_too_large" });
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(got.bytes));
  } catch {
    throw new ApiError("VALIDATION_ERROR", 400, "This file is not a theme package — it is not valid JSON.", { reason: "not_json" });
  }
  const parsed = themeFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_ERROR", 400, "This file is not a Markii theme package, or it is from a version this store cannot read.", {
      reason: "invalid_package",
      issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return parsed.data;
}
