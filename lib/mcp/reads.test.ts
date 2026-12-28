import { describe, expect, it } from "vitest";
import "../actions/index";
import { allActions, describeAction } from "../actions/registry";
import { PROMPTS } from "./prompts";
import { callReadTool, findReadTool, READ_TOOLS, readToolNames } from "./reads";

/**
 * **Every id a write tool takes is readable, or has a written reason not to be.**
 *
 * The rules this server gives an agent say "every write tool takes ids that
 * only a read produces; do not guess an id". That was untrue for the site
 * builder, blog, discounts, shipping and more: the tools were listed and there
 * was no way to learn what to pass them. An action added with a new kind of id
 * fails here until someone decides which it is.
 */
const READ_BY: Record<string, string> = {
  siteId: "read_sites",
  storeIds: "read_sites",
  fromSiteId: "read_sites",
  sourceSiteId: "read_sites",
  productId: "read_products",
  productIds: "read_products",
  suggestedProductIds: "read_products",
  variantId: "read_product",
  attachmentId: "read_product",
  categoryId: "read_categories",
  collectionId: "read_collections",
  customerId: "read_customers",
  addressId: "read_customer",
  eligibleCustomerIds: "read_customers",
  orderId: "read_orders",
  disputeId: "read_disputes",
  grantId: "read_order",
  licenceKeyId: "read_order",
  fulfillmentId: "read_order",
  licenceKeyIds: "read_order",
  locationId: "read_locations",
  fromLocationId: "read_locations",
  toLocationId: "read_locations",
  moveStockToLocationId: "read_locations",
  assetId: "read_digital_assets",
  newAssetId: "read_digital_assets",
  discountId: "read_discounts",
  /** Products or collections, by the discount's own `appliesTo`. */
  appliesToIds: "read_products",
  zoneId: "read_shipping_zones",
  rateId: "read_shipping_zones",
  tierId: "read_membership_tiers",
  requiresTierId: "read_membership_tiers",
  grantsTierId: "read_membership_tiers",
  pageId: "read_design",
  nodeId: "read_page",
  nodeIds: "read_page",
  /** A block here; for `catalog.createCategory` and `updateCategory`, a category from `read_categories`. */
  parentId: "read_page",
  savedBlockId: "read_saved_blocks",
  postId: "read_posts",
  formId: "read_forms",
  redirectId: "read_redirects",
  scenarioId: "read_test_scenarios",
  entityId: "read_translations",
  /** `readiness.updateIssues`. */
  ids: "read_readiness_issues",
};

const NOT_READ: Record<string, string> = {
  themeId: "a fixed list, spelled out in the tool's own schema",
  planId: "a fixed list, spelled out in the tool's own schema",
  paymentMethodId: "Markii's own billing: comes from Stripe's card form in the dashboard",
  assessmentIds: "Markii's own billing: raised by the monthly job",
  identityId: "a sending domain is set up beside its DNS records, in the dashboard",
  listingId: "the theme marketplace is a dashboard flow: terms to accept, a purchase to confirm",
  purchaseId: "the theme marketplace is a dashboard flow: terms to accept, a purchase to confirm",
  keyId: "credentials are managed by a person",
  tokenId: "credentials are managed by a person",
  memberId: "who is on the team is managed by a person, on the team screen",
  alertStaffIds: "who is on the team is managed by a person; the store's own page lists who can be chosen",
  submissionId: "messages are written by strangers and are personal data; a person reads them",
  entryId: "the blocklist sits beside those messages",
};

const merchantActions = () => allActions().filter((a) => !a.id.startsWith("platform."));
const inputKeys = (a: ReturnType<typeof allActions>[number]) =>
  Object.keys((describeAction(a).input as { properties?: Record<string, unknown> }).properties ?? {});
const isId = (key: string) => /(^id|Id)s?$/.test(key);

describe("every id a write tool takes can be read", () => {
  it("maps each id to a read tool, or gives the reason there is none", () => {
    const unexplained = merchantActions().flatMap((a) =>
      inputKeys(a)
        .filter((k) => isId(k) && !(k in READ_BY) && !(k in NOT_READ))
        .map((k) => `${a.id}: ${k}`),
    );
    expect(unexplained).toEqual([]);
  });

  it("names only read tools that exist and ids an action still takes", () => {
    for (const tool of Object.values(READ_BY)) expect(readToolNames()).toContain(tool);

    const taken = new Set(merchantActions().flatMap(inputKeys));
    const stale = [...Object.keys(READ_BY), ...Object.keys(NOT_READ)].filter((k) => !taken.has(k));
    expect(stale).toEqual([]);
  });
});

describe("the read table", () => {
  it("declares every argument it forwards or requires", () => {
    for (const t of READ_TOOLS) {
      for (const key of [...t.query, ...(t.required ?? [])]) {
        expect(Object.keys(t.properties), `${t.name}.${key}`).toContain(key);
      }
    }
  });

  /** An argument that is offered and goes nowhere is answered as if it had been honoured. */
  it("forwards every argument it declares, in the query or the path", () => {
    for (const t of READ_TOOLS) {
      const keys = Object.keys(t.properties);
      const probe = Object.fromEntries(keys.map((k) => [k, `probe-${k}`]));
      const inPath = Object.values(t.params?.(probe) ?? {});
      for (const key of keys) {
        expect(t.query.includes(key) || inPath.includes(`probe-${key}`), `${t.name}.${key}`).toBe(true);
      }
    }
  });

  it("asks for a missing required argument by name, without calling the route", async () => {
    const res = await callReadTool(findReadTool("read_page")!, { siteId: 1 }, "Bearer none");
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: { code: "VALIDATION_ERROR", details: { missing: ["pageId"] } },
    });
  });

  it("is what the prompts name: no prompt sends an agent to a tool that is not there", () => {
    for (const prompt of PROMPTS) {
      const text = prompt.build({ siteId: "1", request: "x", focus: "y" });
      for (const [name] of text.matchAll(/\bread_[a-z_]+/g)) {
        expect(readToolNames(), `${prompt.name} names ${name}`).toContain(name);
      }
    }
  });
});

describe("trimming only removes", () => {
  it("drops the editor's field layout from the blocks and keeps the rest", () => {
    const body = { blocks: [{ type: "hero", props: {}, editorPanel: [1] }], presets: [] };
    const out = JSON.parse(JSON.stringify(findReadTool("read_blocks")!.trim!(body)));
    expect(out).toEqual({ blocks: [{ type: "hero", props: {} }], presets: [] });
  });

  it("drops the live tree from a page and keeps where it is live", () => {
    const trim = findReadTool("read_page")!.trim!;
    const out = JSON.parse(JSON.stringify(trim({ id: 1, tree: { a: 1 }, published: { handle: "x", tree: {} } })));
    expect(out).toEqual({ id: 1, tree: { a: 1 }, published: { handle: "x" } });
    expect(trim({ id: 1, published: null })).toEqual({ id: 1, published: null });
  });
});
