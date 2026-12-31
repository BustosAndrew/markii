import { describe, expect, it } from "vitest";
import { kindOf } from "./cleanup";
import { PRIVATE_BUCKET, PUBLIC_BUCKET } from "./buckets";

const UUID = "b488c25c-3f56-433b-9b59-9ff83bbbd2c8";
const HASH = "497790947d4666760ce38f3c00e852c71fdb66cae849bae8e9ede352719e1581";

/** What the nightly cleanup may delete is decided from the path, so an unknown path must stay unknown. */
describe("kindOf", () => {
  it("knows every place a photo is stored", () => {
    for (const [path, id] of [
      [`org_1/${UUID}.png`, UUID],
      [`org_1/${UUID}`, UUID],
      [`org_1/product-photos/${HASH}.webp`, HASH],
      [`org_1/theme-assets/${HASH}.jpg`, HASH],
    ]) expect(kindOf(PUBLIC_BUCKET, path)).toEqual({ kind: "photo", id });
  });

  it("knows files a row owns from files that are only passing through", () => {
    expect(kindOf(PRIVATE_BUCKET, `org_1/files/${UUID}/course.zip`).kind).toBe("owned");
    expect(kindOf(PRIVATE_BUCKET, "org_1/marketplace/7/v1.json").kind).toBe("owned");
    for (const folder of ["theme-exports/3/a-theme.json", "next-exports/3/a.zip", "store-exports/3/a.zip", `theme-imports/3/user-x/${UUID}.json`]) {
      expect(kindOf(PRIVATE_BUCKET, `org_1/${folder}`).kind).toBe("temporary");
    }
  });

  it("knows a document given to an agent, and its text beside it", () => {
    for (const name of [`${UUID}.pdf`, `${UUID}.pdf.json`, `${UUID}.md.json`]) expect(kindOf(PRIVATE_BUCKET, `org_1/agent-documents/${UUID}/${name}`).kind).toBe("document");
    for (const path of [`org_1/agent-documents/${UUID}.pdf`, `org_1/agent-documents/${UUID}/notes.pdf`]) expect(kindOf(PRIVATE_BUCKET, path).kind).toBe("unknown");
    expect(kindOf(PUBLIC_BUCKET, `org_1/agent-documents/${UUID}/${UUID}.pdf`).kind).toBe("unknown");
  });

  it("does not claim to know anything else", () => {
    for (const path of ["logo.png", "org_1/logo.png", `org_1/new-folder/${UUID}.png`, `org_1/${UUID}.png/x`, "org_1/files/", ""]) {
      expect(kindOf(PUBLIC_BUCKET, path).kind).toBe("unknown");
    }
    // A photo in the private store, or a sold file in the public one, is where it should not be.
    for (const path of [`org_1/${UUID}.png`, "org_1/files/", "org_1/backups/1.zip", "files/a.zip"]) expect(kindOf(PRIVATE_BUCKET, path).kind).toBe("unknown");
  });
});
