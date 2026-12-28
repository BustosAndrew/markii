import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { tokenExpired } from "./token-state";

it("stops at the moment it was given, and never without one", () => {
  const at = new Date("2027-01-31T23:59:59Z");
  expect(tokenExpired({ expiresAt: at }, new Date("2027-01-31T23:59:58Z"))).toBe(false);
  expect(tokenExpired({ expiresAt: at }, at)).toBe(true);
  expect(tokenExpired({ expiresAt: null })).toBe(false);
});

/** A check of `revokedAt` alone lets an expired token in (D153). These two list or revoke tokens, or say why one was refused. */
it("is how every check of a token is made", () => {
  const alone = ["app", "lib"].flatMap((root) =>
    (readdirSync(root, { recursive: true }) as string[])
      .map((f) => `${root}/${f.replaceAll("\\", "/")}`)
      .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && readFileSync(f, "utf8").includes("isNull(apiTokens.revokedAt)")),
  );
  expect(alone.sort()).toEqual([
    "app/api/org/tokens/route.ts",
    "lib/actions/definitions/team.ts",
    "lib/auth/session.ts",
    "lib/auth/token-state.ts",
  ]);
}, 30_000); // reads every source file
