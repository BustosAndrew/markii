import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomerDetails } from "@/components/dashboard/customer-details";
import { TransactionsTable } from "@/components/dashboard/transactions-table";
import { LocalDate, LocalDateRange, LocalDateTime } from "@/components/ui/local-date";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const zone = process.env.TZ;
afterEach(() => {
  cleanup();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

/** Drawn by a server in UTC, then loaded by a browser in Los Angeles. */
async function load(page: ReactElement) {
  const errors: unknown[] = [];
  const box = document.createElement("div");
  process.env.TZ = "UTC";
  box.innerHTML = renderToString(page);
  const served = box.textContent;
  process.env.TZ = "America/Los_Angeles";
  const root = await act(async () =>
    hydrateRoot(box, page, { onRecoverableError: (error) => errors.push(error) }),
  );
  const shown = box.textContent;
  act(() => root.unmount());
  return { served, shown, errors };
}

// The evening of October 2 in Los Angeles.
const iso = "2026-10-03T02:30:00.000Z";

describe("a date the server draws in UTC", () => {
  it.each([
    ["date", <LocalDate key="d" value={iso} />, "Oct 3, 2026, UTC", "Oct 2, 2026, PDT"],
    ["date and time", <LocalDateTime key="t" value={iso} />, "2:30 AM UTC", "7:30 PM PDT"],
    ["short date", <LocalDate key="s" value={iso} short />, "10/3/2026", "10/2/2026"],
    ["short date and time", <LocalDateTime key="st" value={iso} short />, "10/3/2026, 2:30:00 AM", "10/2/2026, 7:30:00 PM"],
    ["range", <LocalDateRange key="r" start={iso} end={iso} />, "Oct 3, 2026, UTC – ", "Oct 2, 2026, PDT – "],
  ])("becomes the reader's own without an error: %s", async (_name, page, server, browser) => {
    const { served, shown, errors } = await load(page);
    expect(errors).toEqual([]);
    expect(served).toContain(server);
    expect(shown?.replace(/\u202f/g, " ")).toContain(browser);
  });

  it("does so inside the dashboard's own screens", async () => {
    const order = { id: 1, createdAt: iso, amountCents: 1000, currency: "USD", status: "success", provider: "stripe" };
    const customer = {
      id: 1, email: "a@example.com", firstName: null, lastName: null, phone: null,
      acceptsMarketing: true, marketingConsentAt: iso, tags: [], note: null,
    };
    for (const page of [
      <TransactionsTable key="t" orders={[order] as never} />,
      <CustomerDetails key="c" customer={customer as never} canEdit />,
    ]) {
      const { shown, errors } = await load(page);
      expect(errors).toEqual([]);
      expect(shown).toContain("10/2/2026");
    }
  });

  it.each([null, undefined, "not a date"])("shows the fallback for %s", (value) => {
    expect(render(<LocalDate value={value} fallback="Never" />).container.textContent).toBe("Never");
  });
});

/** Formatting without a fixed `timeZone` gives the server and the browser different text. */
it("no page formats a date itself", () => {
  const root = process.cwd();
  const files = ["components", "app/(platform)"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
      .map((f) => path.join(dir, f).replaceAll("\\", "/")),
  );
  const found = files
    .filter((f) => f !== "components/ui/local-date.tsx")
    .flatMap((f) => {
      const source = readFileSync(path.join(root, f), "utf8");
      const calls = source.matchAll(/(?:\.toLocale(?:Date|Time)String|new Date\([^)]*\)\s*\.toLocaleString)\(([^)]*)\)/g);
      return [...calls].filter((c) => !c[1].includes("timeZone:")).map((c) => `${f}: ${c[0]}`);
    });
  expect(files.length).toBeGreaterThan(100);
  expect(found, "use LocalDate or LocalDateTime from components/ui/local-date.tsx").toEqual([]);
});
