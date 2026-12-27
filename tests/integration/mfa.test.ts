import { afterAll, describe, expect, it } from "vitest";
import { Client, Cleanup, enrollMfa, refused, signUpMerchant, sql, totpCode } from "./helpers";
import { BASE_URL } from "./setup";

/**
 * Mandatory merchant MFA (§16, D40).
 *
 * **The suite's other files prove MFA does not break anything — they all enrol.
 * This file proves it actually protects something**, which is the opposite
 * question and the one that matters. A control that never refuses is
 * indistinguishable from no control at all, and it would pass every other test
 * in the repository.
 *
 * Assertions go against the database or against a second, unenrolled client
 * rather than through the API that set the state.
 */

const cleanup = new Cleanup();

afterAll(async () => {
  await cleanup.run();
});

/** A merchant signed in but deliberately **not** enrolled — the state under test. */
async function signedInWithoutMfa(label: string) {
  const client = new Client();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `test-mfa-${label}-${stamp}@markii.shop`;
  const password = `Tv!${stamp}aA9`;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: key!,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      app_metadata: { user_kind: "staff" },
    }),
  });
  if (!res.ok) throw new Error(`admin create failed: ${await res.text()}`);
  cleanup.merchantEmails.push(email);

  const inn = await client.post("/api/auth/sign-in", { email, password });
  expect(inn.status, "sign-in itself must succeed — MFA is a second step").toBeLessThan(400);

  return { client, email, password };
}

describe("mandatory merchant MFA", () => {
  /**
   * **The core assertion.** A correct password alone must not reach merchant
   * data — that is the entire point of a second factor, and if this passes
   * nothing else in the file matters.
   */
  it("refuses an authenticated session that has not enrolled", async () => {
    const { client } = await signedInWithoutMfa("gate");

    const me = await client.get("/api/me");
    expect(me.status).toBe(403);
    expect(me.json.error.code).toBe("MFA_REQUIRED");
    // Enrol, not challenge — there is no factor to answer yet.
    expect(me.json.error.details.gate.status).toBe("enroll");
  }, 120_000);

  /**
   * `403` with a gate, never `401`. A 401 sends a merchant back to a sign-in
   * form that cannot fix this — they would sign in successfully and land in
   * exactly the same place, forever.
   */
  it("does not answer with a 401 a merchant could loop on", async () => {
    const { client } = await signedInWithoutMfa("noloop");
    const res = await client.get("/api/billing/usage");
    expect(res.status).toBe(403);
    expect(res.status).not.toBe(401);
  }, 120_000);

  /** The status endpoint must stay reachable, or there is no way out of the gate. */
  it("still reports what to do next while refusing everything else", async () => {
    const { client } = await signedInWithoutMfa("status");

    const status = await client.get("/api/auth/mfa");
    expect(status.status).toBe(200);
    expect(status.json.required).toBe(true);
    expect(status.json.enrolled).toBe(false);
    expect(status.json.gate.status).toBe("enroll");
  }, 120_000);

  it("lets the same session through once it enrols", async () => {
    const { client } = await signedInWithoutMfa("passes");
    expect((await client.get("/api/me")).status).toBe(403);

    await enrollMfa(client);

    const me = await client.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.json.org?.id, "an enrolled merchant should reach their org").toBeTruthy();
  }, 120_000);

  /**
   * An unverified factor protects nothing and would lock its owner out at the
   * next sign-in for an authenticator they never finished adding.
   */
  it("does not count an abandoned enrolment as enrolled", async () => {
    const { client } = await signedInWithoutMfa("abandoned");

    const start = await client.post("/api/auth/mfa/enroll", {});
    expect(start.status).toBe(200);
    expect(start.json.secret, "the secret is shown exactly once").toBeTruthy();

    // Never confirmed — so the gate must still be closed.
    const me = await client.get("/api/me");
    expect(me.status).toBe(403);
    expect(me.json.error.details.gate.status).toBe("enroll");
  }, 120_000);

  it("refuses a wrong code and stays closed", async () => {
    const { client } = await signedInWithoutMfa("wrongcode");
    const start = await client.post("/api/auth/mfa/enroll", {});

    const bad = await client.put("/api/auth/mfa/enroll", {
      factorId: start.json.factorId,
      code: "000000",
    });
    expect(refused(bad)).toBe(true);
    expect((await client.get("/api/me")).status).toBe(403);
  }, 120_000);

  it("refuses to enrol twice rather than issuing a second secret", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfadouble");
    cleanup.merchantEmails.push(m.email);

    const again = await client.post("/api/auth/mfa/enroll", {});
    expect(refused(again)).toBe(true);
  }, 120_000);
});

describe("recovery codes", () => {
  it("issues codes exactly once, and only after a code is confirmed", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfacodes");
    cleanup.merchantEmails.push(m.email);

    expect(m.recoveryCodes.length).toBe(10);
    // Formatted for someone typing them off paper.
    expect(m.recoveryCodes[0]).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);

    const [user] = await sql`select id from auth.users where email = ${m.email}`;
    const stored = await sql`select code_hash, used_at from mfa_recovery_codes
      where user_id = ${user.id}`;
    expect(stored).toHaveLength(10);
    // Plaintext must never be recoverable from the database.
    for (const row of stored) {
      expect(m.recoveryCodes).not.toContain(row.code_hash);
      expect(row.used_at).toBeNull();
    }

    const status = await client.get("/api/auth/mfa");
    expect(status.json.recoveryCodesRemaining).toBe(10);
  }, 120_000);

  /**
   * The whole reason recovery codes exist: a merchant whose phone is gone gets
   * back in. Without this, mandatory MFA is a way to destroy a business.
   */
  it("removes the factor and forces re-enrolment", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfarecover");
    cleanup.merchantEmails.push(m.email);

    const res = await client.post("/api/auth/mfa/recover", { code: m.recoveryCodes[0] });
    expect(res.status).toBe(200);
    expect(res.json.recovered).toBe(true);
    // Recovery does not grant access — it grants the ability to enrol again.
    expect(res.json.mustEnroll).toBe(true);
    expect(res.json.recoveryCodesRemaining).toBe(9);

    /**
     * **The security property, which is what this pins**: after recovery the
     * merchant has no access until a new factor exists.
     *
     * Both answers satisfy it and both are safe, so the assertion admits either
     * rather than pinning one. `403` is Markii's own enrol gate; `401` is
     * Supabase invalidating the session when its last factor is removed —
     * observed in practice, and arguably the better of the two, since it forces
     * a full re-authentication. Which one arrives is Supabase's implementation
     * detail, and a test that demanded `403` would fail the day they change it
     * without anything having got less safe.
     */
    const me = await client.get("/api/me");
    expect([401, 403]).toContain(me.status);
    if (me.status === 403) {
      expect(me.json.error.details.gate.status).toBe("enroll");
    }
  }, 180_000);

  /**
   * **The case the codes are for** (D129): the phone is gone, so the session has
   * only a password behind it. The tests around this one recover from a session
   * that has just enrolled, which Supabase lets drop its own factor; a real
   * locked-out merchant was refused, and lost a code each time.
   */
  it("lets someone with only their password back in", async () => {
    const enrolled = new Client();
    const m = await signUpMerchant(enrolled, "mfalocked");
    cleanup.merchantEmails.push(m.email);

    const locked = new Client();
    await locked.post("/api/auth/sign-in", { email: m.email, password: m.password });
    expect((await locked.get("/api/me")).json.error.details.gate.status).toBe("challenge");

    const res = await locked.post("/api/auth/mfa/recover", { code: m.recoveryCodes[0] });
    expect(res.status, JSON.stringify(res.json)).toBe(200);

    // The same session goes on to set up the new authenticator.
    await enrollMfa(locked);
    expect((await locked.get("/api/me")).status).toBe(200);
    // And whoever holds the old phone is signed out.
    expect((await enrolled.get("/api/me")).status).toBe(401);
  }, 180_000);

  it("changes a password only after the authenticator, and says so", async () => {
    const enrolled = new Client();
    const m = await signUpMerchant(enrolled, "mfareset");
    cleanup.merchantEmails.push(m.email);
    // What the emailed link leaves someone with: signed in, without the authenticator.
    const linked = new Client();
    await linked.post("/api/auth/sign-in", { email: m.email, password: m.password });

    const next = `${m.password}2`;
    const early = await linked.post("/api/auth/update-password", { password: next });
    expect(early.status).toBe(403);
    expect(early.json.error.code).toBe("MFA_REQUIRED");
    expect(early.json.error.details.gate.status).toBe("challenge");

    const form = await fetch(`${BASE_URL}/reset-password`, { redirect: "manual", headers: { cookie: (linked as any).cookie } });
    expect(form.headers.get("location")).toContain("/mfa/challenge?next=/reset-password");

    expect((await linked.post("/api/auth/mfa/challenge", { code: totpCode(m.totpSecret) })).status).toBe(200);
    const done = await linked.post("/api/auth/update-password", { password: next });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await new Client().post("/api/auth/sign-in", { email: m.email, password: next })).status).toBeLessThan(300);
  }, 180_000);

  it("burns a code so it cannot be used twice", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfaburn");
    cleanup.merchantEmails.push(m.email);

    const code = m.recoveryCodes[0];
    expect((await client.post("/api/auth/mfa/recover", { code })).status).toBe(200);

    /**
     * Signing in again before re-enrolling, because removing the last factor
     * invalidates the session — which is what a merchant actually does after
     * recovering on a new phone, and what makes this test independent of how
     * Supabase chooses to handle that session.
     */
    await client.post("/api/auth/sign-in", { email: m.email, password: m.password });
    await enrollMfa(client);

    const reuse = await client.post("/api/auth/mfa/recover", { code });
    expect(refused(reuse), "a spent code must never work again").toBe(true);

    const [user] = await sql`select id from auth.users where email = ${m.email}`;
    const used = await sql`select count(*)::int c from mfa_recovery_codes
      where user_id = ${user.id} and used_at is not null`;
    // Re-enrolment reissues the set, so the spent one is gone rather than kept.
    expect(used[0].c).toBe(0);
  }, 180_000);

  it("refuses a code from another account", async () => {
    const a = new Client();
    const ma = await signUpMerchant(a, "mfaowner");
    cleanup.merchantEmails.push(ma.email);

    const b = new Client();
    const mb = await signUpMerchant(b, "mfaother");
    cleanup.merchantEmails.push(mb.email);

    const res = await b.post("/api/auth/mfa/recover", { code: ma.recoveryCodes[0] });
    expect(refused(res)).toBe(true);

    // And the real owner's code is still unspent.
    const [user] = await sql`select id from auth.users where email = ${ma.email}`;
    const [unused] = await sql`select count(*)::int c from mfa_recovery_codes
      where user_id = ${user.id} and used_at is null`;
    expect(unused.c).toBe(10);
  }, 180_000);
});

describe("what MFA does not apply to", () => {
  /**
   * A scoped API token is its own credential, minted by a session that had
   * already satisfied MFA. Refusing it would break every server-to-server
   * integration without protecting anything its holder could not already reach.
   */
  /**
   * **This test asserted nothing until 2026-09-07.** It posted to `/api/tokens`
   * — the real route is `/api/org/tokens` — and then `if (refused(created))
   * return`, so every run took the early exit and passed without exercising a
   * token at all. Two rules this suite exists to hold were unverified behind a
   * green check.
   *
   * It also probed `/api/me`, which would have failed had it ever run: that
   * route is **cookie-only by design** (see below). The probe is `/api/org`,
   * which goes through `orgHandler` and accepts either credential.
   */
  it("lets an API token through without a factor", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfatoken");
    cleanup.merchantEmails.push(m.email);

    const created = await client.post("/api/org/tokens", {
      label: "mfa-test",
      role: "administrator",
    });
    expect(created.status, JSON.stringify(created.json)).toBeLessThan(300);
    const token: string = created.json.token;
    expect(token).toMatch(/^mk_live_/);

    /**
     * A bare `fetch` carrying **only** the bearer header — no cookie jar, so no
     * session and no factor stands behind it. That is the whole claim: a scoped
     * token is its own credential, and refusing it would break every
     * server-to-server integration while protecting nothing its holder could
     * not already reach.
     */
    const res = await fetch(`${BASE_URL}/api/org`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect((await res.json()).id).toBeTruthy();
  }, 120_000);

  /**
   * **`/api/me` is cookie-only, and that is deliberate rather than an oversight.**
   *
   * It calls `requireSession()` instead of `requireAuthContext`, so it answers
   * `401` to every API token. The shape is the reason: `/api/me` returns a
   * `user`, the list of `organizations` they may switch between, and the active
   * role — a dashboard bootstrap. A token has no user and no switcher; the
   * token-facing equivalent is `GET /api/org`.
   *
   * Pinned here because this has now been rediscovered three times — by the
   * audit log's permission probe, by the MCP `read_store` tool, and by the test
   * above. An asserted property is cheaper than a fourth rediscovery.
   */
  it("does not accept an API token on /api/me, which is the dashboard bootstrap", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "mfatokenme");
    cleanup.merchantEmails.push(m.email);

    const created = await client.post("/api/org/tokens", {
      label: "me-probe",
      role: "administrator",
    });
    expect(created.status).toBeLessThan(300);
    const token: string = created.json.token;

    // Live on the route that does take a token, so the 401 below is about
    // `/api/me` and not about a dead credential.
    const org = await fetch(`${BASE_URL}/api/org`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(org.status).toBe(200);

    const me = await fetch(`${BASE_URL}/api/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(401);
  }, 120_000);

  /** Shoppers are never subject to MFA — guest checkout would bypass it anyway. */
  it("reports MFA as not required for a storefront shopper", async () => {
    const anon = new Client();
    const res = await anon.get("/api/auth/mfa");
    // Unauthenticated is a 401 here; the point is it is not a merchant gate.
    expect([401, 200]).toContain(res.status);
    if (res.status === 200) expect(res.json.required).toBe(false);
  }, 60_000);
});

/**
 * The x402 wallet address is the **payout destination** — changing it redirects
 * a merchant's revenue, which makes it the highest-value write in the product.
 *
 * Until it was moved into the registry it ran under `orgHandler` with **no
 * permission option at all**, so any authenticated staff member could change it,
 * `viewer` and `analyst` included. These pin both halves of the fix.
 */
describe("payout destination is privileged", () => {
  const WALLET = "0x1111111111111111111111111111111111111111";

  it("lets an owner change it, and records who did", async () => {
    const client = new Client();
    const m = await signUpMerchant(client, "walletowner");
    cleanup.merchantEmails.push(m.email);
    const orgId = (await client.get("/api/me")).json.org.id;

    const res = await client.put("/api/integrations/x402", { walletAddress: WALLET });
    expect(res.status).toBeLessThan(400);

    const [row] = await sql`select config from integrations
      where org_id = ${orgId} and provider = 'x402'`;
    expect(row.config.walletAddress).toBe(WALLET);

    /**
     * The audit row is the point of moving this into the registry — before, a
     * redirected payout left no record of who redirected it.
     */
    const [audit] = await sql`select actor_id, action_id, diff from action_invocations
      where org_id = ${orgId} and action_id = 'payments.connectRail'
      order by occurred_at desc limit 1`;
    expect(audit, "changing the payout address must be audited").toBeTruthy();
    expect(JSON.stringify(audit.diff)).toContain(WALLET);
  }, 120_000);

  /**
   * **The privilege hole.** A `viewer` is read-only by definition; before the
   * conversion they could redirect the merchant's money.
   */
  it("refuses a read-only role", async () => {
    const ownerClient = new Client();
    const owner = await signUpMerchant(ownerClient, "walletboss");
    cleanup.merchantEmails.push(owner.email);
    const orgId = (await ownerClient.get("/api/me")).json.org.id;

    const viewerClient = new Client();
    const viewer = await signUpMerchant(viewerClient, "walletviewer");
    cleanup.merchantEmails.push(viewer.email);
    const [viewerUser] = await sql`select id from auth.users where email = ${viewer.email}`;

    // Put the viewer into the owner's org, read-only.
    await sql`insert into staff (id, org_id, user_id, email, role, status)
      values (${`stf_test_${Date.now()}`}, ${orgId}, ${viewerUser.id}, ${viewer.email},
              'viewer', 'active')`;
    await viewerClient.post("/api/org/switch", { orgId });

    const res = await viewerClient.put("/api/integrations/x402", {
      walletAddress: "0x2222222222222222222222222222222222222222",
    });
    expect(refused(res), "a viewer must not be able to redirect revenue").toBe(true);

    const [row] = await sql`select config from integrations
      where org_id = ${orgId} and provider = 'x402'`;
    // Unchanged — asserted against the database, not the response.
    expect(row?.config?.walletAddress).not.toBe(
      "0x2222222222222222222222222222222222222222",
    );
  }, 180_000);

  /**
   * **The same hole, reopened through a second route and closed 2026-08-11.**
   *
   * `PUT /api/integrations/x402` was converted to an action so it would demand
   * `billing.write` and a fresh factor. Nobody looked at `PATCH /api/sites/:id`,
   * which wrote the very same payout field through `{ ...input }` and carried
   * **no permission option at all** — so `orgHandler` skipped the role check
   * entirely and every role, `viewer` included, could redirect a store's crypto
   * revenue. `sites.walletAddress` is `payTo` at checkout, so this was the live
   * destination, not a copy of it.
   *
   * Two things had to change: the field is refused by name on the site routes,
   * and those routes now require `cms.write` like every other site mutation.
   */
  it("cannot be set through the site routes at all, whatever the role", async () => {
    const ownerClient = new Client();
    const owner = await signUpMerchant(ownerClient, "walletsite");
    cleanup.merchantEmails.push(owner.email);

    const site = await ownerClient.post("/api/sites", {
      name: `Wallet Site ${Date.now()}`,
      slug: `wallet-site-${Date.now()}`,
    });
    const siteId = site.json.id ?? site.json.site?.id;

    // Refused for the OWNER too — this is not about role, it is about the field
    // only ever moving through the action that demands a fresh factor.
    const patched = await ownerClient.patch(`/api/sites/${siteId}`, {
      walletAddress: "0x3333333333333333333333333333333333333333",
    });
    expect(refused(patched), "the payout address must not be a site field").toBe(true);

    const [row] = await sql`select wallet_address from sites where id = ${siteId}`;
    expect(row?.wallet_address).not.toBe("0x3333333333333333333333333333333333333333");
  }, 180_000);

  /**
   * The broader half of the same bug: every §1–8 REST write route predates roles
   * and carried no permission, so a read-only member could edit the catalog and
   * delete storefronts. Spot-checked across the three shapes — site, product,
   * category — rather than every route, since they share one mechanism.
   */
  it("read-only roles cannot write through the v1 REST routes", async () => {
    const ownerClient = new Client();
    const owner = await signUpMerchant(ownerClient, "v1owner");
    cleanup.merchantEmails.push(owner.email);
    const orgId = (await ownerClient.get("/api/me")).json.org.id;

    const site = await ownerClient.post("/api/sites", {
      name: `V1 Guard ${Date.now()}`,
      slug: `v1-guard-${Date.now()}`,
    });
    const siteId = site.json.id ?? site.json.site?.id;

    const viewerClient = new Client();
    const viewer = await signUpMerchant(viewerClient, "v1viewer");
    cleanup.merchantEmails.push(viewer.email);
    const [viewerUser] = await sql`select id from auth.users where email = ${viewer.email}`;
    await sql`insert into staff (id, org_id, user_id, email, role, status)
      values (${`stf_v1_${Date.now()}`}, ${orgId}, ${viewerUser.id}, ${viewer.email},
              'viewer', 'active')`;
    const switched = await viewerClient.post("/api/org/switch", { orgId });
    expect(switched.status, "org switch must succeed").toBe(200);

    /**
     * **Preconditions, asserted before the refusals mean anything.** Without
     * these the test greens on a broken session: an unauthenticated client is
     * refused everything, and `refused()` cannot tell that apart from a role
     * check doing its job.
     */
    const me = await viewerClient.get("/api/me");
    expect(me.status, "viewer session must be live").toBe(200);
    expect(me.json.org.id, "viewer must be scoped to the owner's org").toBe(orgId);
    expect(me.json.role ?? me.json.org?.role, "viewer must hold the viewer role").toBe("viewer");

    const attempts = [
      ["edit a storefront", await viewerClient.patch(`/api/sites/${siteId}`, { name: "seized" })],
      [
        "create a product",
        await viewerClient.post("/api/products", {
          siteId,
          name: "Viewer product",
          priceCents: 100,
        }),
      ],
      [
        "create a category",
        await viewerClient.post("/api/categories", { siteId, name: "Viewer category" }),
      ],
      ["delete a storefront", await viewerClient.del(`/api/sites/${siteId}`)],
    ] as const;

    /**
     * **403 specifically, not merely "refused".** A `refused()` check passes on
     * a 404 too, and a 404 is what a *failed org switch* produces — so the
     * looser assertion would go green with the hole wide open. Pinning the role
     * refusal is what makes this test mean anything.
     */
    for (const [what, res] of attempts) {
      expect(res.status, `a viewer must be forbidden from: ${what}`).toBe(403);
    }

    // Asserted against the database: the store is still there, still named.
    const [after] = await sql`select name from sites where id = ${siteId}`;
    expect(after?.name).not.toBe("seized");
  }, 180_000);
});

describe("totpCode", () => {
  /** RFC 6238 test vector — proves the helper, which the whole suite now leans on. */
  it("matches the RFC 6238 SHA-1 vector", () => {
    // Secret "12345678901234567890" in base32.
    const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    expect(totpCode(secret, new Date(59_000))).toBe("287082");
    expect(totpCode(secret, new Date(1_111_111_109_000))).toBe("081804");
  });
});
