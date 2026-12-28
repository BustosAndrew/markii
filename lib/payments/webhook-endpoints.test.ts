import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { endpointProblems, type EndpointRow } from "./webhook-endpoints";
import { REQUIRED_CONNECT_EVENTS, REQUIRED_PLATFORM_EVENTS } from "./webhook-events";

const row = (over: Partial<EndpointRow>): EndpointRow => ({
  id: "we_1", url: "https://markii.example/api/webhooks/stripe", status: "enabled", enabled_events: [], application: null,
  api_version: null, livemode: true, description: null, ...over,
});
const connect = (over: Partial<EndpointRow> = {}) =>
  row({ id: "we_c", application: "ca_1", enabled_events: REQUIRED_CONNECT_EVENTS.map((e) => e.type), ...over });
const platform = (over: Partial<EndpointRow> = {}) => row({ id: "we_p", enabled_events: REQUIRED_PLATFORM_EVENTS.map((e) => e.type), ...over });

beforeEach(() => vi.stubEnv("ROOT_DOMAIN", "markii.example"));
afterEach(() => vi.unstubAllEnvs());

it("says nothing when everything is sent", () => {
  expect(endpointProblems([connect(), platform()])).toEqual([]);
  expect(endpointProblems([connect({ enabled_events: ["*"] }), platform({ enabled_events: ["*"] })])).toEqual([]);
});

it("names an event taken off, and what stops because of it", () => {
  const without = REQUIRED_CONNECT_EVENTS.map((e) => e.type).filter((t) => t !== "invoice.paid");
  const [line, ...rest] = endpointProblems([connect({ enabled_events: without }), platform()]);
  expect(line).toMatch(/^Stripe is not sending invoice\.paid from merchants' accounts\. Recurring memberships stop renewing/);
  expect(rest).toEqual([]);
  // Two endpoints that cover it between them are fine.
  expect(endpointProblems([connect({ enabled_events: without }), connect({ id: "we_c2", enabled_events: ["invoice.paid"] }), platform()])).toEqual([]);
});

it("tells one that is switched off from one that is not there", () => {
  const lines = endpointProblems([connect({ status: "disabled" })]);
  expect(lines[0]).toMatch(/switched off the webhook for merchants' accounts \(we_c\)/);
  expect(lines[1]).toMatch(/no webhook to Markii for Markii's own account/);
});

it("does not count one that sends to another address", () => {
  expect(endpointProblems([connect({ url: "https://old.example/api/webhooks/stripe" }), platform()])).toHaveLength(1);
});
