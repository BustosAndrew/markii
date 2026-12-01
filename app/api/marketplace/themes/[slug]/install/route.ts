import { NextResponse } from "next/server";
import { z } from "zod";
import { invokeAction } from "@/lib/actions";
import { orgHandler } from "@/lib/auth/handler";
import { unbundleImages } from "@/lib/builder/theme-assets";
import { readThemeFile } from "@/lib/builder/theme-import";
import { installableVersion } from "@/lib/marketplace/queries";

/**
 * `POST /api/marketplace/themes/:slug/install { siteId, discardUnpublished? }`
 * (D54) — put a marketplace theme into one of the org's stores' **draft**.
 *
 * Who may install which version is decided here (`installableVersion`): a
 * free theme while it is listed, a paid one for an org that bought it, your
 * own at any time, and nothing once Markii has taken it down. Then it is the
 * theme-import path exactly: the package's images are checked and stored in
 * this org's uploads, and **`builder.importTheme`** writes the draft — a
 * registry action, `high`, so a person does it, audited, never publishing.
 * `?dryRun=1` stores nothing and reports what the install would do.
 */
const body = z.object({ siteId: z.number().int().positive(), discardUnpublished: z.boolean().default(false) }).strict();

export const POST = orgHandler(
  async (req, { params, orgId, session }) => {
    const { slug } = await params;
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
    const raw = await req.text();
    const { siteId, discardUnpublished } = body.parse(raw ? JSON.parse(raw) : {});
    const { listing, version } = await installableVersion(slug, orgId);

    const file = await readThemeFile(version.packagePath);
    const { pkg, report } = await unbundleImages(file, orgId, { store: !dryRun });
    const outcome = await invokeAction(
      "builder.importTheme",
      { siteId, package: { ...pkg, name: `${listing.name} (marketplace, v${version.version})` }, discardUnpublished },
      { actor: session.actor, dryRun },
    );
    return NextResponse.json(
      { ...outcome, theme: { slug: listing.slug, name: listing.name, version: version.version }, images: report },
      { headers: { "cache-control": "no-store" } },
    );
  },
  { permission: "cms.write" },
);
