import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";
import { unbundleImages } from "@/lib/builder/theme-assets";
import { readThemeFile } from "@/lib/builder/theme-import";
import { installableVersion } from "@/lib/marketplace/queries";
import { parseJson } from "@/lib/api";

/**
 * `POST /api/marketplace/themes/:slug/install { siteId, acceptTerms, discardUnpublished? }`
 * (D54) — put a marketplace theme into one of the org's stores' **draft**.
 *
 * Two steps because storage is not part of a transaction, as in theme import:
 * this route checks the licence and stores the theme's images in the org's
 * uploads (content-addressed, so a retry reuses them), then
 * **`marketplace.installTheme`** — a registry action, `high`, so a person does
 * it — re-checks the licence, writes the draft and moves a spare licence if
 * one is used. The action decides; this route only does the part it cannot.
 * `?dryRun=1` stores nothing and reports what the install would do.
 */
const body = z
  .object({ siteId: z.number().int().positive(), acceptTerms: z.string().max(20), discardUnpublished: z.boolean().default(false) })
  .strict();

export const POST = orgHandler(
  async (req, { params, orgId, session }) => {
    const { slug } = await params;
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
    const raw = await req.text();
    const input = body.parse(raw ? parseJson(raw) : {});

    if (!dryRun) {
      const { version } = await installableVersion(slug, orgId, input.siteId);
      await unbundleImages(await readThemeFile(version.packagePath), orgId, { store: true });
    }
    const outcome = await invokeAction("marketplace.installTheme", { slug, ...input }, { actor: session.actor, dryRun });
    return NextResponse.json(outcome, { headers: { "cache-control": "no-store" } });
  },
  { permission: "cms.write" },
);
