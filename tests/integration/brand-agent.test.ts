import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { zip } from "@/lib/zip";
import { Cleanup, Client, createTestStore, signUpMerchant, sql } from "./helpers";

/**
 * The brand agent end to end (D51, M3) — it edits the draft for real, holds
 * the editor while it works, and is told about every edit made by hand.
 *
 * Driven by the scripted mock model, so the tools, the registry, the lease and
 * the live context are all real. `{{instructions}}` in a script's text makes
 * the mock reply with the system prompt, which is how this file reads what
 * the agent was *told* — the context never otherwise leaves the server.
 *
 * ```bash
 * MARKII_AGENT_MOCK_MODEL=1 DEMO_SKIP_PAYMENT_VERIFICATION=1 ROOT_DOMAIN=localhost pnpm dev
 * pnpm exec cross-env MARKII_ALLOW_INTEGRATION_TESTS=1 vitest run --project integration brand-agent
 * ```
 */

const mock = (script: { toolCalls?: { toolName: string; input: unknown }[]; text?: string }) =>
  `MOCK:${JSON.stringify(script)}`;

const userMessage = (text: string) => ({
  id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  role: "user",
  parts: [{ type: "text", text }],
});

/** The text deltas of a UI message stream, joined — what the merchant would read. */
function streamedText(body: string): string {
  return body
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => {
      try {
        const e = JSON.parse(l.slice(6));
        return e.type === "text-delta" ? e.delta : "";
      } catch {
        return "";
      }
    })
    .join("");
}

describe("brand agent", () => {
  const merchant = new Client();
  const shopper = new Client();
  const cleanup = new Cleanup();

  let orgId: string;
  let userId: string;
  let siteId: number;
  let slug: string;
  let homeId: number;
  let headingId: string;
  let sessionId: string;

  const act = (id: string, input: unknown) => merchant.post(`/api/actions/${id}`, input);
  const homeTree = async () => (await merchant.get(`/api/builder/sites/${siteId}/pages/${homeId}`)).json.tree;
  const turn = (text: string, opts: { session?: string; context?: Record<string, unknown> } = {}) =>
    merchant.postRaw("/api/agents/brand/chat", {
      ...(opts.session ? { sessionId: opts.session } : {}),
      context: { siteId, pageId: homeId, ...(opts.context ?? {}) },
      message: userMessage(text),
    });
  const lease = async () => (await sql`select agent_lock_session_id from site_designs where site_id = ${siteId}`)[0].agent_lock_session_id;
  /** The lease goes back as the stream closes; give the release a moment to land. */
  async function leaseReleased() {
    for (let i = 0; i < 20 && (await lease()) !== null; i++) await new Promise((r) => setTimeout(r, 150));
    return (await lease()) === null;
  }

  beforeAll(async () => {
    const { email } = await signUpMerchant(merchant, "brand");
    cleanup.merchantEmails.push(email);
    const me = (await merchant.get("/api/me")).json;
    orgId = me.org.id;
    userId = me.user.id;
    const store = await createTestStore(cleanup, "brand", { orgId });
    siteId = store.site.id;
    slug = store.slug;

    const directory = await merchant.get("/api/agents");
    if (!directory.json.configured) {
      throw new Error("Start the dev server with MARKII_AGENT_MOCK_MODEL=1 — this suite must not spend real tokens.");
    }

    expect((await act("builder.startDesign", { siteId })).status).toBe(200);
    const summary = (await merchant.get(`/api/builder/sites/${siteId}`)).json;
    homeId = summary.pages[0].id;
    headingId = (await homeTree()).children[0].children[0].id;
  }, 180_000);

  afterAll(async () => cleanup.run(), 120_000);

  it("is listed as an agent that lives in the site editor", async () => {
    const res = await merchant.get("/api/agents");
    const brand = res.json.agents.find((a: any) => a.id === "brand");
    expect(brand).toMatchObject({ surface: "editor", beta: true });
  });

  it("refuses a turn that names no site, and a site outside the org", async () => {
    const none = await merchant.postRaw("/api/agents/brand/chat", { message: userMessage("hi") });
    expect(none.status).toBe(400);
    const foreign = await merchant.postRaw("/api/agents/brand/chat", { context: { siteId: 999_999_999 }, message: userMessage("hi") });
    expect(foreign.status).toBe(404);
  });

  it("edits the draft for real — as the merchant's agent — and the storefront does not change", async () => {
    const res = await turn(
      mock({
        toolCalls: [{ toolName: "builder_setProps", input: { pageId: homeId, nodeId: headingId, props: { text: "Agent headline" } } }],
        text: "I changed the headline in your draft.",
      }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    sessionId = res.headers.get("x-agent-session-id")!;
    expect(sessionId).toMatch(/^as_/);
    expect(res.text).toContain('"status":"applied"');

    expect((await homeTree()).children[0].children[0].props.text).toBe("Agent headline");

    const [audit] = await sql`select actor_type, actor_id, ok from action_invocations
                              where org_id = ${orgId} and action_id = 'builder.setProps' order by occurred_at desc limit 1`;
    // An agent, named through the person it acted for — never an unattributable id.
    expect(audit).toMatchObject({ actor_type: "agent", actor_id: userId, ok: true });

    const live = await shopper.getRaw(`/_sites/${slug}`);
    expect(live.text).not.toContain("Agent headline");

    expect(await leaseReleased(), "the turn kept the editor locked after it ended").toBe(true);

    const [session] = await sql`select site_id from agent_sessions where id = ${sessionId}`;
    expect(session.site_id).toBe(siteId);
    const listed = await merchant.get(`/api/agents/sessions?agent=brand&siteId=${siteId}`);
    expect(listed.json.items.map((s: any) => s.id)).toContain(sessionId);
  });

  it("lets the merchant undo the agent's edit like their own", async () => {
    const [row] = await sql`select id from action_invocations where org_id = ${orgId} and action_id = 'builder.setProps'
                            and actor_type = 'agent' order by occurred_at desc limit 1`;
    const undone = await act("builder.setProps/undo", { invocationId: row.id });
    expect(undone.status, JSON.stringify(undone.json)).toBe(200);
    expect((await homeTree()).children[0].children[0].props.text).not.toBe("Agent headline");
  });

  /** The feature the owner asked for in so many words: the agent sees every edit made by hand. */
  it("tells the agent about edits the merchant made since it last spoke, and what is selected", async () => {
    const edited = await act("builder.setProps", { siteId, pageId: homeId, nodeId: headingId, props: { text: "Merchant headline" } });
    expect(edited.status).toBe(200);

    const res = await turn(mock({ text: "{{instructions}}" }), { session: sessionId, context: { selectedNodeId: headingId, breakpoint: "sm" } });
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    const told = streamedText(res.text);

    // The draft as it is now, read from the database — not from the transcript.
    expect(told).toContain("## The draft right now");
    expect(told).toContain('"text":"Merchant headline"');
    expect(told).toMatch(new RegExp(`${headingId} heading .*← SELECTED`));
    expect(told).toContain(`Selected block: ${headingId} (heading)`);
    expect(told).toContain("Previewing at: the sm breakpoint");

    // And the change itself, attributed — the merchant's edit and their undo, not the agent's own edit.
    const changes = told.slice(told.indexOf("## Changed since your last reply"));
    expect(changes).toContain("the merchant (the person you are talking to): setProps");
    expect(changes).toContain('"Merchant headline"');
    expect(changes).toContain("(an undo)");
    expect(changes.match(/setProps/g)?.length).toBe(2);
    expect(await leaseReleased()).toBe(true);
  });

  it("is told the message is about the element clicked, and the property it was asked from", async () => {
    const res = await turn(mock({ text: "{{instructions}}" }), {
      session: sessionId,
      context: { selectedNodeId: headingId, breakpoint: "md", about: "Heading \u00b7 Merchant headline", property: "Text size" },
    });
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    const told = streamedText(res.text);
    expect(told).toContain("so the message is about this block and what is inside it");
    expect(told).toContain('They asked from its "Text size" property in the inspector.');
    expect(told).toContain("at the md breakpoint when it is a style");

    // Kept on the message, so the chat still says what it was about when it is opened again.
    const { messages } = (await merchant.get(`/api/agents/sessions/${sessionId}`)).json;
    const asked = messages.filter((m: any) => m.role === "user").at(-1);
    expect(asked.metadata).toMatchObject({ about: "Heading \u00b7 Merchant headline", property: "Text size" });
    expect(await leaseReleased()).toBe(true);
  });

  it("holds the editor while a turn runs: a person's edit is refused, and Stop hands it back", async () => {
    // A turn mid-flight, as acquireAgentLease leaves it.
    await sql`update site_designs set agent_lock_session_id = ${sessionId}, agent_lock_expires_at = ${new Date(Date.now() + 60_000)}
              where site_id = ${siteId}`;
    const session = await merchant.get("/api/me");
    expect(session.status, "the session must be live for a refusal to mean anything").toBe(200);

    const refused = await act("builder.setProps", { siteId, pageId: homeId, nodeId: headingId, props: { text: "Mine" } });
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe("AGENT_EDITING");

    // A second turn cannot start against the same draft either.
    const second = await turn(mock({ text: "hi" }), { session: sessionId });
    expect(second.status).toBe(409);
    expect(JSON.parse(second.text).error.details.reason).toBe("turn_in_progress");

    const stopped = await act("builder.stopAgent", { siteId });
    expect(stopped.status, JSON.stringify(stopped.json)).toBe(200);
    expect(stopped.json.result).toEqual({ stopped: true, sessionId });
    expect(await lease()).toBeNull();

    const mine = await act("builder.setProps", { siteId, pageId: homeId, nodeId: headingId, props: { text: "Mine" } });
    expect(mine.status).toBe(200);

    const again = await act("builder.stopAgent", { siteId });
    expect(again.json.result).toEqual({ stopped: false, sessionId: null });
  });

  it("tells the next turn it was stopped, and which of its edits landed first", async () => {
    const res = await turn(mock({ text: "{{instructions}}" }), { session: sessionId });
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    const told = streamedText(res.text);
    expect(told).toContain("## Your last turn was stopped");
    // The previous turn (the echo above) made no edits before the stop.
    expect(told).toContain("after 0 of your edit(s) had been applied");
    expect(told).toContain('"Mine"');
    expect(await leaseReleased()).toBe(true);
  });

  it("refuses a turn while another conversation holds the editor", async () => {
    await sql`update site_designs set agent_lock_session_id = 'as_otherturn0000000000', agent_lock_expires_at = ${new Date(Date.now() + 60_000)}
              where site_id = ${siteId}`;
    const res = await turn(mock({ text: "hi" }), { session: sessionId });
    expect(res.status).toBe(409);
    expect(JSON.parse(res.text).error.details.reason).toBe("agent_holds_lease");
    await sql`update site_designs set agent_lock_session_id = null, agent_lock_expires_at = null where site_id = ${siteId}`;
  });

  it("cannot publish by itself: the tool does not exist, and the registry refuses an agent anyway", async () => {
    const res = await turn(
      mock({ toolCalls: [{ toolName: "builder_publish", input: { note: "ship it" } }], text: "Done." }),
      { session: sessionId },
    );
    expect(res.status).toBe(200);
    const published = await sql`select id from action_invocations where org_id = ${orgId} and action_id = 'builder.publish' and ok`;
    expect(published).toHaveLength(0);
    expect(await leaseReleased()).toBe(true);
  });

  /**
   * M4: templates, bindings and visibility are draft edits the agent makes itself, with the same audit.
   * Last in the file: the stop tests above plant a lease by hand, with no turn behind it, so edits
   * from another conversation in between would count as the stopped turn's.
   */
  it("customises the product template, binds and hides blocks there, and sees the result next turn", async () => {
    const started = await turn(
      mock({ toolCalls: [{ toolName: "builder_customizeTemplate", input: { template: "product" } }], text: "Started your product template." }),
    );
    expect(started.status, started.text.slice(0, 300)).toBe(200);
    expect(started.text).toContain('"status":"applied"');
    expect(await leaseReleased()).toBe(true);
    const session = started.headers.get("x-agent-session-id")!;

    const [tpl] = await sql`select id, draft_tree from site_documents where site_id = ${siteId} and kind = 'template' and handle = 'product'`;
    expect(tpl, "the agent's customise did not create the template").toBeTruthy();
    const all = (n: any): any[] => [n, ...(n.children ?? []).flatMap(all)];
    const buy = all(tpl.draft_tree).find((n) => n.type === "productBuy");
    const sku = all(tpl.draft_tree).find((n) => n.type === "text" && n.bindings?.markdown === "product.stockStatus");

    const edited = await turn(
      mock({
        toolCalls: [
          { toolName: "builder_setBinding", input: { pageId: tpl.id, nodeId: sku.id, bindings: { markdown: "product.sku" } } },
          { toolName: "builder_setVisibility", input: { pageId: tpl.id, nodeId: buy.id, when: { path: "product.inStock", op: "eq", value: true } } },
        ],
        text: "Done.",
      }),
      { session, context: { pageId: tpl.id } },
    );
    expect(edited.status, edited.text.slice(0, 300)).toBe(200);
    expect(edited.text.match(/"status":"applied"/g)?.length).toBe(2);
    expect(await leaseReleased()).toBe(true);

    const audit = await sql`select action_id, actor_type, actor_id from action_invocations
                            where org_id = ${orgId} and action_id in ('builder.customizeTemplate', 'builder.setBinding', 'builder.setVisibility')
                            order by occurred_at`;
    // The two edits of the second turn run as one step, so either may land first.
    expect(audit.map((r: any) => [r.action_id, r.actor_type, r.actor_id]).sort()).toEqual([
      ["builder.customizeTemplate", "agent", userId],
      ["builder.setBinding", "agent", userId],
      ["builder.setVisibility", "agent", userId],
    ]);

    const told = streamedText((await turn(mock({ text: "{{instructions}}" }), { session, context: { pageId: tpl.id } })).text);
    expect(told).toContain(`Template #${tpl.id} tree (draft)`);
    expect(told).toContain(`#${tpl.id} Product page (product) — not yet published`);
    expect(told).toContain('bind={"markdown":"product.sku"}');
    expect(told).toContain('showIf="product.inStock = true"');
    expect(told).toContain("Header (header) — not customised");
    expect(await leaseReleased()).toBe(true);

    // Shoppers still see the fixed product page: the agent cannot publish.
    expect((await shopper.getRaw(`/_sites/${slug}/p/test-product-one`)).text).not.toContain('class="mk-page"');
  });

  /** M6: the agent may style with the merchant's classes, but custom HTML is a person's to write. */
  it("sets a custom class, and is refused custom HTML through its generic add-block tool", async () => {
    const section = (await homeTree()).children[0];
    const res = await turn(
      mock({
        toolCalls: [
          { toolName: "builder_setCustomClass", input: { pageId: homeId, nodeId: headingId, customClass: "shout" } },
          { toolName: "builder_addBlock", input: { pageId: homeId, parentId: section.id, type: "html", props: { html: "<p>agent code</p>" } } },
        ],
        text: "Done.",
      }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(await leaseReleased()).toBe(true);
    expect((await homeTree()).children[0].children[0].customClass).toBe("shout");
    expect(JSON.stringify(await homeTree())).not.toContain("agent code");
    expect(res.text).toContain("HUMAN_APPROVAL_REQUIRED");
    // And there is no custom-CSS tool to call at all.
    expect(res.text).not.toContain("builder_setCustomCss");
  });

  /** D170: the camera opens the real draft address with a real key, which nothing smaller can check. */
  it("looks at its own draft, and keeps no picture in the conversation", async () => {
    const res = await turn(
      mock({
        toolCalls: [
          { toolName: "view_page", input: { path: "/", device: "phone" } },
          { toolName: "view_page", input: { path: "/pages/not-a-page", device: "desktop" } },
        ],
        text: "I looked.",
      }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    // CI has a browser. A computer without one says so instead of claiming to have looked.
    expect(res.text).toMatch(process.env.CI ? /"status":"shown"/ : /"status":"(shown|unavailable)"/);
    if (res.text.includes('"status":"shown"')) expect(res.text).toContain("The draft has no page at /pages/not-a-page");
    expect(await leaseReleased()).toBe(true);
    const [row] = await sql`select messages::text as messages from agent_sessions where id = ${res.headers.get("x-agent-session-id")}`;
    expect(row.messages).toContain("view_page");
    expect(row.messages).not.toContain("base64");
    expect(row.messages).not.toContain("/preview/t/");
  }, 90_000);

  /** D171 */
  it("is refused a picture from another site, in an edit and in a message", async () => {
    const section = (await homeTree()).children[0];
    const outside = "https://images.example.com/not-ours.jpg";
    const res = await turn(
      mock({ toolCalls: [{ toolName: "builder_addBlock", input: { pageId: homeId, parentId: section.id, type: "image", props: { src: outside, alt: "A" } } }], text: "Done." }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.text).toContain("That picture is not this store's");
    expect(await leaseReleased()).toBe(true);
    expect(JSON.stringify(await homeTree())).not.toContain(outside);

    const attached = await merchant.postRaw("/api/agents/brand/chat", {
      context: { siteId, pageId: homeId },
      message: { ...userMessage("Use this"), parts: [{ type: "file", mediaType: "image/jpeg", url: outside }] },
    });
    expect(attached.status).toBe(400);
    expect(JSON.parse(attached.text).error.details).toMatchObject({ reason: "outside_picture" });
    expect(await leaseReleased()).toBe(true);
  });

  /** D176: the browser's own three steps, against real storage rules. */
  it("reads a document the merchant attached, which no one else can open, and keeps none of its words", async () => {
    const words = "Fig candle, 24.00, secret supplier Hartwell";
    const add = async (name: string, body: string | Buffer<ArrayBuffer>) => {
      const slot = await merchant.post("/api/agents/documents", { name, sizeBytes: Buffer.byteLength(body) });
      expect(slot.status, JSON.stringify(slot.json)).toBe(201);
      expect((await fetch(slot.json.uploadUrl, { method: "PUT", headers: slot.json.headers, body })).ok).toBe(true);
      return { id: slot.json.id as string, read: await merchant.post(`/api/agents/documents/${slot.json.id}`, { name }) };
    };
    const { id, read } = await add("prices.csv", words);
    expect(read.status, JSON.stringify(read.json)).toBe(200);
    expect(read.json).toMatchObject({ mediaType: "text/csv", name: "prices.csv", label: "CSV", hasText: true });
    // Asked again, as after a lost answer, it says the same.
    expect((await merchant.post(`/api/agents/documents/${id}`, { name: "prices.csv" })).json).toEqual(read.json);

    const res = await merchant.postRaw("/api/agents/brand/chat", {
      context: { siteId, pageId: homeId },
      message: {
        ...userMessage(""),
        parts: [
          { type: "text", text: mock({ toolCalls: [{ toolName: "read_document", input: { document: id } }, { toolName: "see_document_pages", input: { document: id, page: 1 } }], text: "Read it." }) },
          { type: "file", mediaType: read.json.mediaType, url: read.json.url, filename: "prices.csv" },
        ],
      },
    });
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.text).toContain('"status":"shown"');
    expect(res.text).toContain("Only a PDF's pages can be seen");
    expect(await leaseReleased()).toBe(true);
    const [row] = await sql`select messages::text as messages from agent_sessions where id = ${res.headers.get("x-agent-session-id")}`;
    expect(row.messages).toContain(read.json.url);
    expect(row.messages).not.toContain("Hartwell");

    // D177: a picture in a Word file reaches the store's own pictures, and its address stays out of the conversation.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const word = Buffer.from(
      zip([
        { path: "word/document.xml", data: '<w:p><w:r><w:t>Fig</w:t></w:r><pic:blipFill><a:blip r:embed="a"/></pic:blipFill></w:p>' },
        { path: "word/_rels/document.xml.rels", data: '<Relationships><Relationship Id="a" Target="media/a.png"/></Relationships>' },
        { path: "word/media/a.png", data: png },
      ]),
    );
    const lookbook = await add("lookbook.docx", word);
    expect(lookbook.read.json).toMatchObject({ label: "Word document", size: "1 picture" });
    const used = await merchant.postRaw("/api/agents/brand/chat", {
      context: { siteId, pageId: homeId },
      message: {
        ...userMessage(""),
        parts: [
          { type: "text", text: mock({ toolCalls: ["see_document_pictures", "use_document_pictures"].map((toolName) => ({ toolName, input: { document: lookbook.id, pictures: [1] } })), text: "Copied it." }) },
          { type: "file", mediaType: lookbook.read.json.mediaType, url: lookbook.read.json.url, filename: "lookbook.docx" },
        ],
      },
    });
    expect(used.status, used.text.slice(0, 300)).toBe(200);
    expect(used.text.match(/"status":"shown"/g)).toHaveLength(2);
    expect(used.text).not.toContain("product-photos");
    expect(await leaseReleased()).toBe(true);

    const bad = await add("broken.docx", "not a Word file");
    expect(bad.read.status).toBe(400);
    expect(bad.read.json.error.details).toMatchObject({ reason: "document_unreadable" });
    expect((await merchant.post("/api/agents/documents", { name: "old.doc", sizeBytes: 5 })).json.error.message).toContain(".docx");
    // Someone of another organization who learned the id finds nothing there.
    const stranger = new Client();
    cleanup.merchantEmails.push((await signUpMerchant(stranger, "branddocs")).email);
    const taken = await stranger.post(`/api/agents/documents/${id}`, { name: "prices.csv" });
    expect(taken.status).toBe(409);
    expect(JSON.stringify(taken.json)).not.toContain("Hartwell");
  }, 60_000);

  /**
   * D172, D173. A proposed create was refused as stale every time, because the
   * approval's own dry run draws another id. Only a real sequence shows that.
   */
  it("proposes what a store needs, and is told what became of each", async () => {
    const res = await turn(
      mock({
        toolCalls: [
          {
            toolName: "propose_catalog_createProduct",
            input: {
              summary: "Add the tee",
              input: {
                name: "Agent tee",
                priceCents: 2000,
                requiresShipping: true,
                options: [{ name: "Size", values: ["S", "M"] }],
                initialValues: [{ optionValues: { Size: "S" }, stock: 3 }, { optionValues: { Size: "M" }, stock: 4, priceMinor: 2200 }],
              },
            },
          },
          {
            toolName: "propose_shipping_createZone",
            input: { summary: "Deliver at home", input: { name: "Agent zone", countries: ["US"], rates: [{ name: "Standard", type: "flat", priceMinor: 599 }] } },
          },
          { toolName: "propose_catalog_createCollection", input: { summary: "Group them", input: { title: "Agent picks", published: true } } },
          { toolName: "propose_catalog_createProduct", input: { summary: "Borrowed photo", input: { name: "Photo", priceCents: 100, images: ["https://images.example.com/x.jpg"] } } },
        ],
        text: "Three cards are waiting.",
      }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.text).toContain("That picture is not this store's");
    expect(await leaseReleased()).toBe(true);
    const session = res.headers.get("x-agent-session-id")!;
    const cards = async () => (await merchant.get(`/api/agents/sessions/${session}`)).json.proposals as any[];
    const waiting = await cards();
    expect(waiting.map((p) => p.actionId).sort()).toEqual(["catalog.createCollection", "catalog.createProduct", "shipping.createZone"]);
    // Nothing exists until a person says so.
    expect(await sql`select id from products where site_id = ${siteId} and name = 'Agent tee'`).toHaveLength(0);

    for (const p of waiting) {
      const approved = await merchant.post(`/api/agents/proposals/${p.id}/approve`);
      expect(approved.status, `${p.actionId}: ${JSON.stringify(approved.json)}`).toBe(200);
      expect(approved.json.proposal).toMatchObject({ status: "executed", currency: "USD" });
    }
    const [tee] = await sql`select id from products where site_id = ${siteId} and name = 'Agent tee'`;
    const made = (await cards()).find((p) => p.actionId === "catalog.createProduct");
    expect(made).toMatchObject({ undoable: false, created: [{ entity: "product", id: String(tee.id) }] });
    const sizes = await sql`select price_minor from variants where product_id = ${tee.id} order by price_minor`;
    expect(sizes.map((v) => v.price_minor)).toEqual([2000, 2200]);
    const rates = await sql`select r.price_minor from shipping_rates r join shipping_zones z on z.id = r.zone_id where z.site_id = ${siteId} and z.name = 'Agent zone'`;
    expect(rates.map((r) => r.price_minor)).toEqual([599]);

    const next = await turn(mock({ text: "{{instructions}}" }), { session });
    const told = streamedText(next.text);
    expect(told).toContain(`"Add the tee": approved and applied (product #${tee.id})`);
    expect(await leaseReleased()).toBe(true);
  }, 90_000);

  /** D174: it prepares both, and only the merchant's press does either. */
  it("publishes and opens the store only when the merchant approves, and only the draft they saw", async () => {
    const live = async () => (await sql`select s.status, d.published_version from sites s join site_designs d on d.site_id = s.id where s.id = ${siteId}`)[0];
    await sql`update sites set status = 'draft' where id = ${siteId}`;
    const before = await live();
    const propose = async (tool: string) => {
      const res = await turn(mock({ toolCalls: [{ toolName: tool, input: { summary: tool, input: {} } }], text: "Ready when you are." }));
      expect(res.text, res.text.slice(0, 600)).toContain('"status":"proposed"');
      expect(await leaseReleased()).toBe(true);
      const [p] = (await merchant.get(`/api/agents/sessions/${res.headers.get("x-agent-session-id")}`)).json.proposals;
      return p.id as string;
    };

    const early = await propose("propose_builder_publish");
    expect(await live()).toEqual(before);
    // An edit after the card was made: approving must not publish what nobody was shown.
    expect((await act("builder.setProps", { siteId, pageId: homeId, nodeId: headingId, props: { text: "Edited since" } })).status).toBe(200);
    const stale = await merchant.post(`/api/agents/proposals/${early}/approve`);
    expect(stale.status).toBe(409);
    expect(stale.json.error.details.status).toBe("stale");
    expect(await live()).toEqual(before);

    const publish = await merchant.post(`/api/agents/proposals/${await propose("propose_builder_publish")}/approve`);
    expect(publish.status, JSON.stringify(publish.json)).toBe(200);
    expect(await live()).toEqual({ status: "draft", published_version: before.published_version + 1 });

    const open = await merchant.post(`/api/agents/proposals/${await propose("propose_sites_publish")}/approve`);
    expect(open.status, JSON.stringify(open.json)).toBe(200);
    expect(open.json.opened.url).toContain(slug);
    expect((await live()).status).toBe("live");
    expect((await shopper.getRaw(`/_sites/${slug}`)).text).toContain("Edited since");

    const [audit] = await sql`select actor_type, actor_id from action_invocations where org_id = ${orgId} and action_id = 'builder.publish' and ok order by occurred_at desc limit 1`;
    expect(audit).toEqual({ actor_type: "user", actor_id: userId });
  }, 90_000);

  it("cannot propose a change to another store's product", async () => {
    const other = await createTestStore(cleanup, "brandother", { orgId });
    const res = await turn(
      mock({ toolCalls: [{ toolName: "propose_catalog_updateProduct", input: { summary: "x", input: { productId: other.products[0].id, name: "Taken" } } }], text: "Done." }),
    );
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.text).toContain('"status":"refused"');
    expect(await sql`select id from agent_proposals where org_id = ${orgId} and action_id = 'catalog.updateProduct'`).toHaveLength(0);
    expect(await leaseReleased()).toBe(true);
  });
});
