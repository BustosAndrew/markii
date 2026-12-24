import { NextResponse } from "next/server";

/** The one answer to an upload on a deployment with no file store: an explicit refusal, never a link that will not resolve. */
export function storageNotConfigured(what: string): Response {
  return NextResponse.json(
    {
      error: {
        code: "CONFIGURATION_REQUIRED",
        message: `File storage is not configured, so ${what} cannot be stored.`,
        details: { resolution: "File storage is not configured on this deployment. Contact your Markii admin." },
      },
    },
    { status: 503 },
  );
}
