import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  getEmailSettings: vi.fn(),
  getFinancesOverview: vi.fn(),
  getIntegrations: vi.fn(),
  getMe: vi.fn(),
  getReadinessOverview: vi.fn(),
  getSite: vi.fn(),
  getSiteDomain: vi.fn(),
  getSiteSummary: vi.fn(),
  listReadinessIssues: vi.fn(),
  listSites: vi.fn(),
  listStorefrontKeys: vi.fn(),
}));
const getReadinessIssue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server", () => server);
vi.mock("@/lib/api/readiness", async (original) => ({
  ...(await original<typeof import("@/lib/api/readiness")>()),
  getReadinessIssue,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/websites",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
/** An async server component, which this renderer cannot draw. */
vi.mock("@/components/dashboard/settings-shell", () => ({
  SettingsShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/dashboard/create-website-wizard", () => ({
  CreateWebsiteWizard: () => "wizard",
}));

import HealthPage from "@/app/(platform)/(dashboard)/dashboard/health/page";
import IntegrationsPage from "@/app/(platform)/(dashboard)/dashboard/integrations/page";
import SettlementsPage from "@/app/(platform)/(dashboard)/dashboard/orders/settlements/page";
import SettingsEmailPage from "@/app/(platform)/(dashboard)/dashboard/settings/email/page";
import WebsiteDetailPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/page";
import NewWebsitePage from "@/app/(platform)/(dashboard)/dashboard/websites/new/page";
import WebsitesPage from "@/app/(platform)/(dashboard)/dashboard/websites/page";
import { ACCOUNT_HOLD_COPY, EDITING_BLOCKED_COPY, ORG_WIDE_REACH_COPY } from "@/lib/api/org";

const now = "2026-12-23T12:00:00.000Z";
const site = {
  id: 1, name: "Atelier", slug: "atelier", status: "live", themeId: "studio", customDomain: null,
  storefrontUrl: "https://atelier.example.com", agentDiscovery: true, purchasesEnabled: true, indexed: true,
  abandonedCartEmails: false, newOrderEmails: true, alertStaffIds: [], lowStockEmailAt: 5, contactEmail: null, paymentProviders: { x402: false, stripe: true }, createdAt: now,
};
const issue = {
  id: "i1", severity: "warning", component: "product_data", code: "MISSING_IMAGE", title: "No image",
  status: "open", scope: { siteId: 1, productId: 2, categoryId: null, channelId: null },
  affectedFields: [], evidence: [], recommendation: "Add one.", expectedImpact: "", assignedTo: null,
  detectedAt: now, updatedAt: now,
};
const counts = { critical: 0, warning: 1, opportunity: 0 };

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  server.listSites.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
  server.getSite.mockResolvedValue(site);
  server.getSiteSummary.mockRejectedValue(new Error("not needed"));
  server.listStorefrontKeys.mockResolvedValue({ keys: [] });
  server.getSiteDomain.mockResolvedValue({
    siteId: 1, domain: "shop.example.com", status: "pending", verifiedAt: null, checkedAt: null,
    problem: null, records: [], pointsToMarkii: false, platform: null, expectedTarget: "x",
  });
  server.getFinancesOverview.mockResolvedValue({
    sales: [], orderCount: 0, testOrderCount: 0, sites: [],
  });
  server.getIntegrations.mockResolvedValue({
    google: { status: "connected", merchantId: "123", lastSyncAt: null },
  });
  server.getEmailSettings.mockResolvedValue({
    customerEmail: { code: "ready", canSend: true, message: "Sending.", senderAddress: null },
    domains: [{
      id: 1, domain: "mail.example.com", senderAddress: "a@mail.example.com", fromName: null, replyTo: null,
      status: "pending", verifiedAt: null, lastCheckedAt: null, problem: null, dns: [],
    }],
    suppressions: [{ email: "x@example.com", reason: "manual", detail: null, createdAt: now, removable: true }],
    platformEmail: { status: "ready", scope: "" }, providerConfigured: true,
    fallbackSender: { ok: true, domain: null, verifiedForSending: null, dkimStatus: null, problem: null },
    sendingLimit: null,
  });
  server.getReadinessOverview.mockResolvedValue({
    scope: "organization", scopeId: null, score: 80, grade: "good", trend: null, components: [], counts, computedAt: now,
  });
  server.listReadinessIssues.mockResolvedValue({ items: [issue], total: 1, page: 1, limit: 50, counts });
  getReadinessIssue.mockResolvedValue(issue);
});

const as = (role: string, state = "active", storeIds: number[] | "all" = "all") =>
  server.getMe.mockResolvedValue({ role, standing: { state }, storeIds, org: { currency: "USD" }, entitlements: { abandonedCartMaxDays: 90 } });
const none = Promise.resolve({});
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);
const links = () => screen.queryAllByRole("link").map((a) => a.textContent);
const show = async (page: Promise<React.ReactNode>) => {
  const ui = await page;
  await act(async () => {
    render(ui);
  });
};
const cases = (allowed: string, denied: string): [string, string, boolean][] => [
  [allowed, "active", true],
  ["viewer", "active", false],
  [denied, "active", false],
  ["owner", "expired", false],
  ["owner", "suspended", false],
];

describe.each(cases("developer", "commerce_manager"))("cms.write: %s, %s account", (role, state, canEdit) => {
  beforeEach(() => {
    as(role, state);
  });

  it(`${canEdit ? "can" : "cannot"} change a website or its domain, and always sees them`, async () => {
    await show(WebsiteDetailPage({ params: Promise.resolve({ slug: "atelier" }) }));
    expect((screen.getByLabelText("Custom domain") as HTMLInputElement).value).toBe("shop.example.com");
    const purchases = screen.getByRole("switch", { name: "Purchases" }) as HTMLButtonElement;
    expect(purchases.getAttribute("aria-checked")).toBe("true");
    expect(purchases.closest("fieldset")!.disabled).toBe(!canEdit);
    const edits = ["Change domain", "Check DNS", "Remove", "Pause website", "Delete"];
    expect(edits.filter((name) => buttons().includes(name))).toEqual(canEdit ? edits : []);
    expect((screen.getByLabelText("Custom domain") as HTMLInputElement).disabled).toBe(!canEdit);
  });

  it(`${canEdit ? "is" : "is not"} offered a new website`, async () => {
    await show(WebsitesPage({ searchParams: none }));
    for (const link of ["Build with AI", "Set it up yourself"]) expect(links().includes(link), link).toBe(canEdit);
    cleanup();
    await show(SettlementsPage({ searchParams: none }));
    expect(links().includes("Create website")).toBe(canEdit);
    cleanup();
    await show(NewWebsitePage());
    expect(screen.queryByText("wizard") !== null).toBe(canEdit);
    expect(screen.queryByText(EDITING_BLOCKED_COPY) !== null).toBe(!canEdit);
  });
});

describe.each(cases("catalog_manager", "developer"))("catalog.write: %s, %s account", (role, state, canEdit) => {
  beforeEach(() => {
    as(role, state);
  });

  it(`${canEdit ? "can" : "cannot"} change the Google connection`, async () => {
    await show(IntegrationsPage());
    expect(screen.getByText(/Merchant ID 123/)).toBeTruthy();
    expect(buttons().includes("Disconnect")).toBe(canEdit);
    expect(screen.queryByText(EDITING_BLOCKED_COPY) !== null).toBe(!canEdit);
  });

  it(`${canEdit ? "can" : "cannot"} triage a health issue, and can always read it`, async () => {
    await show(HealthPage());
    await act(async () => {
      fireEvent.click(screen.getByText("No image"));
    });
    expect(getReadinessIssue).toHaveBeenCalledWith("i1");
    expect(buttons().includes("Close")).toBe(true);
    expect(buttons().includes("Mark resolved")).toBe(canEdit);
    expect(buttons().includes("Dismiss")).toBe(canEdit);
  });
});

describe("email settings, where the two lists need different permissions", () => {
  it.each([
    ["administrator", "active", true, true],
    ["commerce_manager", "active", false, true],
    ["viewer", "active", false, false],
    ["owner", "expired", false, false],
  ])("%s on an %s account: domains %s, suppressions %s", async (role, state, domains, suppressions) => {
    as(role, state);
    await show(SettingsEmailPage());
    expect(screen.getByText("mail.example.com")).toBeTruthy();
    expect(screen.getByText("x@example.com")).toBeTruthy();
    expect(buttons().includes("Add domain")).toBe(domains);
    expect(buttons().includes("Check verification")).toBe(domains);
    expect(buttons().includes("Suppress")).toBe(suppressions);
  });
});

it("tells someone with the right role but only some stores that reach is the reason", async () => {
  as("owner", "active", [1]);
  await show(IntegrationsPage());
  expect(screen.getByText(ORG_WIDE_REACH_COPY)).toBeTruthy();
  expect(buttons().includes("Disconnect")).toBe(false);
  cleanup();
  await show(NewWebsitePage());
  expect(screen.getByText(ORG_WIDE_REACH_COPY)).toBeTruthy();
});

describe("store export and storefront keys, where the role and the hold are separate reasons", () => {
  const dunning = (writes: boolean) => ({ state: "past_due", dunning: { holds: { writes } } });
  it.each([
    ["owner", { state: "active" }, { keys: true, create: true, revoke: true, exports: true }],
    ["owner", dunning(false), { keys: true, create: true, revoke: true, exports: true }],
    ["owner", dunning(true), { keys: true, create: false, revoke: true, exports: true }],
    ["owner", { state: "expired" }, { keys: true, create: false, revoke: true, exports: true }],
    ["owner", { state: "closed" }, { keys: true, create: false, revoke: true, exports: true }],
    ["owner", { state: "suspended" }, { keys: true, create: false, revoke: true, exports: false }],
    ["developer", { state: "active" }, { keys: true, create: true, revoke: true, exports: false }],
    ["developer", { state: "expired" }, { keys: true, create: false, revoke: true, exports: false }],
    ["viewer", { state: "expired" }, { keys: false, create: false, revoke: false, exports: false }],
  ])("%s, %o: %o", async (role, standing, want) => {
    server.getMe.mockResolvedValue({ role, standing, storeIds: "all", org: { currency: "USD" }, entitlements: { abandonedCartMaxDays: 90 } });
    server.listStorefrontKeys.mockResolvedValue({
      keys: [{ id: 3, label: "Next app", prefix: "mksk_live_ab", lastUsedAt: null, revokedAt: null }],
    });
    await show(WebsiteDetailPage({ params: Promise.resolve({ slug: "atelier" }) }));
    expect(screen.queryByText("Next app") !== null).toBe(want.keys);
    expect(buttons().includes("Create key")).toBe(want.create);
    expect(buttons().includes("Revoke")).toBe(want.revoke);
    expect(buttons().includes("Export store")).toBe(want.exports);
    // Whoever loses a control to the hold is told so, and the keys panel says only new keys are off.
    const noNewKeys = screen.queryByText("New keys are unavailable while account writes are on hold.");
    expect(noNewKeys !== null).toBe(want.keys && !want.create);
    expect(screen.queryAllByText(ACCOUNT_HOLD_COPY)).toHaveLength(role === "owner" && !want.exports ? 1 : 0);
  });
});

describe("a site's status while the account is on hold", () => {
  const pastDue = (storefront: boolean) => ({ state: "past_due", dunning: { holds: { writes: true, storefront } } });
  it.each([
    ["live", { state: "active" }, "live"],
    ["live", pastDue(false), "live"],
    ["live", pastDue(true), "offline"],
    ["live", { state: "expired" }, "offline"],
    ["live", { state: "suspended" }, "offline"],
    ["paused", { state: "suspended" }, "paused"],
    ["draft", { state: "expired" }, "draft"],
  ])("%s, %o reads as %s, on its page and its card", async (status, standing, label) => {
    server.getMe.mockResolvedValue({ role: "owner", standing, storeIds: "all", org: { currency: "USD" }, entitlements: { abandonedCartMaxDays: 90 } });
    server.getSite.mockResolvedValue({ ...site, status });
    server.listSites.mockResolvedValue({
      items: [{ ...site, status, productCount: 1, categoryCount: 1 }], total: 1, page: 1, limit: 20,
    });
    const said = () => ["live", "offline", "paused", "draft"].filter((s) => screen.queryAllByText(s).length > 0);
    await show(WebsiteDetailPage({ params: Promise.resolve({ slug: "atelier" }) }));
    expect(said()).toEqual([label]);
    cleanup();
    await show(WebsitesPage({ searchParams: none }));
    expect(said()).toEqual([label]);
  });
});

it.each([["active", true], ["suspended", false]])("on an %s account, the revoke warning offers a new key: %s", async (state, offered) => {
  as("owner", state);
  server.listStorefrontKeys.mockResolvedValue({
    keys: [{ id: 3, label: "Next app", prefix: "mksk_live_ab", lastUsedAt: null, revokedAt: null }],
  });
  await show(WebsiteDetailPage({ params: Promise.resolve({ slug: "atelier" }) }));
  fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
  expect(screen.queryByText(/create a new key instead/) !== null).toBe(offered);
  expect(screen.queryByText(/until the account hold ends/) !== null).toBe(!offered);
});
