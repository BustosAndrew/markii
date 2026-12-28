import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { STORE_LANGUAGES } from "@markii/renderer/languages";
import { mailMoment } from "./dates";

const at = new Date("2026-10-03T02:30:00.000Z");

it("gives the time and says which zone it is in", () => {
  expect(mailMoment(at)).toBe("October 3, 2026 at 2:30 AM UTC");
});

it.each(STORE_LANGUAGES.map((l) => [l.code, l.locale]))("does so in every store language: %s", (_code, locale) => {
  const text = mailMoment(at, locale);
  for (const part of ["2026", "3", "30", "UTC"]) expect(text).toContain(part);
});

it("no email writes a date another way", () => {
  const files = ["lib/email", "lib/email/templates"].flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => `${dir}/${f}`),
  );
  const found = files.filter(
    (f) =>
      f !== "lib/email/dates.ts" &&
      /DateTimeFormat|toLocale(Date|Time)String|toISOString\(\)\.slice\(0, ?10\)/.test(readFileSync(f, "utf8")),
  );
  expect(files.length).toBeGreaterThan(30);
  expect(found, "use mailMoment from lib/email/dates.ts").toEqual([]);
});
