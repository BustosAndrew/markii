import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffRole } from "@/lib/api/org";

/**
 * The website's inner pages, the marketplace and the team page against what the
 * server refuses: a role without the permission, and an account on hold.
 */
const server = vi.hoisted(() => ({
  getDesignPageDocument: vi.fn(),
  getDesignSummary: vi.fn(),
  getEntityTranslations: vi.fn(),
  getMarketplaceTheme: vi.fn(),
  getMe: vi.fn(),
  getSite: vi.fn(),
  getSiteBlogPost: vi.fn(),
  getSiteForm: vi.fn(),
  getTranslationOverview: vi.fn(),
  listCollections: vi.fn(),
  listMembershipTiers: vi.fn(),
  listMyThemeListings: vi.fn(),
  listProducts: vi.fn(),
  listSiteBlogPosts: vi.fn(),
  listSiteFormBlocklist: vi.fn(),
  listSiteFormSubmissions: vi.fn(),
  listSiteForms: vi.fn(),
  listSiteRedirects: vi.fn(),
  listSites: vi.fn(),
  listStaff: vi.fn(),
  listTokens: vi.fn(),
}));
const builder = vi.hoisted(() => ({
  createPreviewSession: vi.fn(),
  getBlockRegistry: vi.fn(),
  getDesign: vi.fn(),
  getDesignRevision: vi.fn(),
  listSavedBlocks: vi.fn(),
  startDesign: vi.fn(),
}));
const confirmThemePurchase = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server", () => server);
vi.mock("@/lib/api/builder", async (original) => ({
  ...(await original<typeof import("@/lib/api/builder")>()),
  ...builder,
}));
vi.mock("@/lib/api/marketplace", async (original) => ({
  ...(await original<typeof import("@/lib/api/marketplace")>()),
  confirmThemePurchase,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/websites/atelier",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
/** Async server components, which this renderer cannot draw. */
vi.mock("@/components/dashboard/settings-shell", () => ({
  SettingsShell: ({ children }: { children: React.ReactNode }) => children,
}));
/** Each fetches for itself and is not what these tests are about. */
vi.mock("@/components/dashboard/marketplace-terms", () => ({ MarketplaceTermsAgreement: () => null, isStaleTerms: () => false }));
vi.mock("@/components/builder/brand-chat", () => ({ BrandChat: () => null }));
vi.mock("@/components/builder/panels", async (original) => ({
  ...(await original<typeof import("@/components/builder/panels")>()),
  ThemePanel: () => null,
}));

import ThemePage from "@/app/(platform)/(dashboard)/dashboard/marketplace/[slug]/page";
import ListingsPage from "@/app/(platform)/(dashboard)/dashboard/marketplace/listings/page";
import ListingPage from "@/app/(platform)/(dashboard)/dashboard/marketplace/listings/[id]/page";
import NewListingPage from "@/app/(platform)/(dashboard)/dashboard/marketplace/listings/new/page";
import TeamPage from "@/app/(platform)/(dashboard)/dashboard/settings/team/page";
import BlogPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/blog/page";
import BlogPostPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/blog/[id]/page";
import NewBlogPostPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/blog/new/page";
import DesignPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/design/page";
import FormsPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/forms/page";
import FormPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/forms/[id]/page";
import BlocklistPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/forms/blocklist/page";
import NewFormPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/forms/new/page";
import SubmissionsPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/forms/submissions/page";
import LanguagesPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/languages/page";
import TranslatePage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/languages/[kind]/[entityId]/page";
import RedirectsPage from "@/app/(platform)/(dashboard)/dashboard/websites/[slug]/redirects/page";
import { EDITING_BLOCKED_COPY, ORG_WIDE_REACH_COPY } from "@/lib/api/org";

const now = "2026-12-23T12:00:00.000Z";
const list = (...items: unknown[]) => ({ siteId: 1, items, total: items.length, page: 1, limit: 100 });
const site = { id: 1, name: "Atelier", slug: "atelier", status: "live", storefrontUrl: "https://atelier.example.com" };
const post = {
  id: 2, handle: "hello", title: "Hello", excerpt: "", autoExcerpt: "", body: "Hi", coverImage: null, coverAlt: "",
  author: "", status: "draft", publishedAt: null, path: "/blog/hello", requiresTierId: null, seo: {}, description: "",
  createdAt: now, updatedAt: now,
};
const form = {
  id: 3, handle: "contact", name: "Contact", path: "/forms/contact",
  fields: [{ name: "email", label: "Email", type: "email", required: true }],
  submitLabel: "Send", successMessage: "Thanks", notifyEmail: null, submissions: 1, createdAt: now, updatedAt: now,
};
const listing = {
  id: 4, slug: "studio", name: "Studio", summary: "", description: "", previewImages: [],
  licenceOptions: [{ stores: null, priceMinor: 0 }], priceMinor: 0, currency: "USD", status: "draft", reviewNote: null,
  sourceSiteId: 1, latestVersion: 0, listedVersion: null, submittedAt: null, reviewedAt: null, createdAt: now,
  updatedAt: now, sales: 0, versions: [],
};
const theme = {
  listingId: 4, slug: "studio", name: "Studio", summary: "", description: "", previewImages: [],
  licenceOptions: [{ stores: 1, priceMinor: 5000 }], priceMinor: 5000, currency: "USD", free: false,
  designer: { name: "Ada" }, demoUrl: null, version: 1, themeId: "studio", documents: 2, owned: true, yours: false,
  licences: [], licensedSiteIds: [],
};

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  server.getSite.mockResolvedValue(site);
  server.listSites.mockResolvedValue(list(site));
  server.getSiteBlogPost.mockResolvedValue(post);
  server.listSiteBlogPosts.mockResolvedValue(list(post));
  server.getSiteForm.mockResolvedValue(form);
  server.listSiteForms.mockResolvedValue(list(form));
  server.listSiteFormBlocklist.mockResolvedValue(list({ id: 5, pattern: "@spam.example", note: "", createdBy: "u", createdAt: now }));
  server.listSiteFormSubmissions.mockResolvedValue(list({
    id: 6, form: { handle: "contact", name: "Contact", exists: true }, values: [{ name: "email", label: "Email", value: "a@spam.example" }], email: "a@spam.example",
    notify: { status: "off", error: null }, createdAt: now,
  }));
  server.listSiteRedirects.mockResolvedValue(list({ id: 7, from: "/old", to: "/new", permanent: true, createdBy: "u", createdAt: now }));
  server.getTranslationOverview.mockResolvedValue({
    siteId: 1, defaultLanguage: "en", languages: ["de"], items: [],
    available: [{ code: "en", name: "English", nativeName: "English" }, { code: "de", name: "German", nativeName: "Deutsch" }],
  });
  server.getEntityTranslations.mockImplementation(async (_slug: string, kind: string) => ({
    siteId: 1, kind, entityId: 1, label: "Zine", defaultLanguage: "en",
    languages: [{ code: "de", offered: true, updatedBy: null, updatedAt: null, fields: [{ key: "name", original: "Zine", translation: null, state: "missing" }] }],
  }));
  server.getDesignSummary.mockResolvedValue({ started: false });
  for (const fn of [server.listProducts, server.listCollections, server.listMembershipTiers, server.listTokens]) fn.mockResolvedValue(list());
  server.listMyThemeListings.mockResolvedValue(list(listing));
  server.getMarketplaceTheme.mockResolvedValue(theme);
  const member = (id: string, role: StaffRole) => ({ id, userId: id, name: null, email: `${id}@example.com`, role, status: "active", storeIds: "all" });
  server.listStaff.mockResolvedValue(list(member("boss", "owner"), member("dev", "developer")));
  builder.getBlockRegistry.mockResolvedValue({ blocks: [], presets: [], data: [] });
  builder.getDesign.mockResolvedValue({
    started: true, revision: 1, agentLock: { active: false, sessionId: null, expiresAt: null }, pages: [], templates: [],
    regions: [], tokens: {}, contrast: [], themeId: "studio", customCss: "", headHtml: "",
  });
  builder.getDesignRevision.mockResolvedValue({ revision: 1, agentLock: { active: false } });
  // Never answers: a frame that loaded would go looking for a real preview host.
  builder.createPreviewSession.mockReturnValue(new Promise(() => {}));
  builder.listSavedBlocks.mockResolvedValue({ items: [] });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

const as = (role: string, state = "active", storeIds: number[] | "all" = "all") =>
  server.getMe.mockResolvedValue({
    role, standing: { state }, storeIds, user: { id: "me" }, entitlements: { staffSeatLimit: 5 }, org: { currency: "USD" },
  });
const at = <T extends object>(extra?: T) => ({ params: Promise.resolve({ slug: "atelier", ...extra } as { slug: string } & T), searchParams: Promise.resolve({}) });
const show = async (page: Promise<React.ReactNode>) => {
  const ui = await page;
  await act(async () => {
    render(ui);
  });
};
const button = (name: string | RegExp) => screen.queryByRole("button", { name }) as HTMLButtonElement | null;
const linkCount = (name: string) => screen.queryAllByRole("link", { name }).length;
const blockedNote = () => screen.queryAllByText(EDITING_BLOCKED_COPY).length > 0;
/** Every form control someone could still type in; the lists' own search and filters are not part of a form. */
const openFields = () =>
  [...document.querySelectorAll<HTMLInputElement>("form input, form select, form textarea")].filter((el) => !el.matches(":disabled")).length;
const cases = (allowed: string, denied: string): [string, string, boolean][] => [
  [allowed, "active", true],
  ["viewer", "active", false],
  [denied, "active", false],
  ["owner", "expired", false],
  ["owner", "suspended", false],
];

describe.each(cases("developer", "catalog_manager"))("cms.write: %s, %s account", (role, state, canEdit) => {
  beforeEach(() => {
    as(role, state);
  });

  it.each([
    ["a new post", () => NewBlogPostPage(at()), "Save"],
    ["a post", () => BlogPostPage(at({ id: "2" })), "Save"],
    ["a new form", () => NewFormPage(at()), "Create form"],
    ["a form", () => FormPage(at({ id: "3" })), "Save"],
    ["redirects", () => RedirectsPage(at()), "Add redirect"],
    ["languages", () => LanguagesPage(at()), "Save languages"],
    ["a post's translation", () => TranslatePage(at({ kind: "post", entityId: "1" })), "Save translation"],
    ["a new theme listing", () => NewListingPage(), "Create listing"],
    ["a theme listing", () => ListingPage({ params: Promise.resolve({ id: "4" }) }), "Save"],
  ] as [string, () => Promise<React.ReactNode>, string][])(`${canEdit ? "can" : "cannot"} edit %s`, async (_what, page, save) => {
    await show(page());
    expect(button(save) !== null).toBe(canEdit);
    expect(blockedNote()).toBe(!canEdit);
    if (!canEdit) {
      expect(openFields()).toBe(0);
      expect(screen.queryByText("Upload")).toBeNull();
      expect(button("Delete")).toBeNull();
    }
  });

  it(`${canEdit ? "is" : "is not"} offered a new post, form or listing, and always sees the old ones`, async () => {
    await show(BlogPage(at()));
    expect([linkCount("Hello"), linkCount("New post")]).toEqual([1, canEdit ? 1 : 0]);
    cleanup();
    await show(FormsPage(at()));
    expect([linkCount("Contact"), linkCount("New form")]).toEqual([1, canEdit ? 1 : 0]);
    cleanup();
    await show(ListingsPage());
    expect([linkCount("Studio"), linkCount("New listing")]).toEqual([1, canEdit ? 1 : 0]);
  });

  it(`${canEdit ? "can" : "cannot"} install a theme`, async () => {
    await show(ThemePage(at()));
    expect(button("Install") !== null).toBe(canEdit);
    expect(screen.queryByText(/Buying and installing themes is unavailable/) !== null).toBe(!canEdit);
  });

  it("previews a saved post, except during a hold, when asking would send the browser to Billing", async () => {
    await show(BlogPostPage(at({ id: "2" })));
    expect(builder.createPreviewSession).toHaveBeenCalledTimes(state === "active" ? 1 : 0);
  });

  it(`${canEdit ? "can" : "cannot"} publish the design, and it opens either way`, async () => {
    await show(DesignPage(at()));
    expect(button("Publish")!.disabled).toBe(!canEdit);
    const held = state !== "active";
    expect(screen.queryAllByText(/You can view this design but not change it/).length).toBe(canEdit ? 0 : 1);
    expect(builder.createPreviewSession).toHaveBeenCalledTimes(held ? 0 : 1);
    expect(screen.queryByText("The preview is unavailable while account writes are on hold.") !== null).toBe(held);
    await act(async () => screen.getByRole("tab", { name: "theme" }).click());
    expect(button("Export theme") !== null).toBe(!held);
  });
});

describe.each(cases("commerce_manager", "developer"))("commerce.write: %s, %s account", (role, state, canEdit) => {
  it(`${canEdit ? "can" : "cannot"} act on submissions or the blocklist, and always sees them`, async () => {
    as(role, state);
    await show(SubmissionsPage(at()));
    expect(screen.getAllByText(/a@spam\.example/).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button").length > 0).toBe(canEdit);
    expect(blockedNote()).toBe(!canEdit);
    cleanup();
    await show(BlocklistPage(at()));
    expect(screen.getByText("@spam.example")).toBeTruthy();
    expect([button("Block") !== null, button("Unblock") !== null, blockedNote()]).toEqual([canEdit, canEdit, !canEdit]);
  });
});

it.each(cases("catalog_manager", "developer"))("catalog.write: %s, %s account translates a product: %s", async (role, state, canEdit) => {
  as(role, state);
  await show(TranslatePage(at({ kind: "product", entityId: "1" })));
  expect(button("Save translation") !== null).toBe(canEdit);
});

it("tells a store-limited developer that a listing needs every store", async () => {
  as("developer", "active", [1]);
  await show(NewListingPage());
  expect(button("Create listing")).toBeNull();
  expect(screen.getByText(ORG_WIDE_REACH_COPY)).toBeTruthy();
});

it("does not claim to be checking a payment it may not check", async () => {
  as("owner", "suspended");
  await show(ThemePage({ ...at(), searchParams: Promise.resolve({ purchase: "9" }) }));
  expect(confirmThemePurchase).not.toHaveBeenCalled();
  expect(screen.queryByText("Checking payment…")).toBeNull();
});

describe("team", () => {
  it.each([
    ["owner", "active", true, true],
    // Staff and tokens stay open through a hold, so a departing employee can always be cut off.
    ["owner", "expired", true, true],
    ["administrator", "suspended", true, true],
    ["developer", "active", false, true],
    ["viewer", "active", false, false],
    ["commerce_manager", "active", false, false],
  ])("%s on an %s account: staff %s, tokens %s", async (role, state, staff, tokens) => {
    as(role, state);
    if (!tokens) server.listTokens.mockRejectedValue(new Error("Your role cannot tokens.manage"));
    await show(TeamPage());
    expect(screen.getByText("dev@example.com")).toBeTruthy();
    expect(screen.queryByLabelText("Invite by email") !== null).toBe(staff);
    expect(button("Remove") !== null).toBe(staff);
    expect(screen.queryByText(/Only an owner or administrator can invite/) !== null).toBe(!staff);
    expect(screen.queryByLabelText("New token") !== null).toBe(tokens);
    expect(button("Retry")).toBeNull();
  });
});
