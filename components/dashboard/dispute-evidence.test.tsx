import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ saveEvidence: vi.fn(), submitEvidence: vi.fn(), uploadEvidenceFile: vi.fn() }));
vi.mock("@/lib/api/disputes", () => api);
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import type { DisputeEvidence } from "@/lib/api/disputes";
import { EVIDENCE_FIELDS } from "@/lib/payments/dispute-evidence";
import { DisputeEvidenceForm } from "./dispute-evidence";

/**
 * The bank takes one reply and no corrections, so what is on the screen must be what
 * is sent, and nothing may be sent by accident (D165).
 */
const base: DisputeEvidence = {
  problem: null, block: null, pastDue: false, drafted: false,
  saved: { product_description: "Stripe's own words" },
  files: {},
  suggested: { product_description: "2 x Mug", customer_name: "Ada" },
  recommended: ["product_description", "customer_name", "shipping_documentation", "uncategorized_text"],
  whatToShow: "Show that it was delivered.",
};
const show = (over: Partial<DisputeEvidence> = {}, mayReply = true) =>
  render(<DisputeEvidenceForm disputeId="dp_1" evidence={{ ...base, ...over }} mayReply={mayReply} />);
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send to the bank…" }));
const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Send reply" }));

describe("DisputeEvidenceForm", () => {
  beforeEach(() => {
    for (const f of Object.values(api)) f.mockReset().mockResolvedValue({ ok: true });
    router.refresh.mockReset();
  });
  afterEach(cleanup);

  it("starts from the store's records, and sends nothing until it is confirmed", async () => {
    show();
    expect(value("What was bought")).toBe("2 x Mug");
    send();
    expect(api.submitEvidence).not.toHaveBeenCalled();
    expect(screen.getByText(/You can only do this once/)).toBeTruthy();
    expect(screen.getByText("Included: What was bought, Customer's name.")).toBeTruthy();
    expect(screen.getByText(/Left blank, though it can help: Proof of delivery/)).toBeTruthy();
    confirm();
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    const [id, sent] = api.submitEvidence.mock.calls[0];
    expect(id).toBe("dp_1");
    // Every field, so that one cleared on the screen is cleared in the draft too.
    expect(Object.keys(sent)).toEqual(EVIDENCE_FIELDS);
    expect(sent).toMatchObject({ product_description: "2 x Mug", customer_name: "Ada", receipt: "" });
  });

  it("starts from a saved draft, and offers the store's record instead of forcing it", () => {
    show({ drafted: true, saved: { customer_name: "Ada L." } });
    expect(value("Customer's name")).toBe("Ada L.");
    expect(value("What was bought")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Use what your store recorded" }));
    expect(value("What was bought")).toBe("2 x Mug");
  });

  it("saves a draft without sending it", async () => {
    show();
    fireEvent.change(screen.getByLabelText("Customer's name"), { target: { value: "Grace" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText(/Nothing has been sent to the bank yet/)).toBeTruthy();
    expect(api.saveEvidence.mock.calls[0][1].customer_name).toBe("Grace");
    expect(api.submitEvidence).not.toHaveBeenCalled();
  });

  it("keeps what was typed when sending fails, and says so", async () => {
    api.submitEvidence.mockRejectedValue(new Error("down"));
    show();
    send();
    confirm();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(value("What was bought")).toBe("2 x Mug");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("adds a file, and refuses more than the bank takes together", async () => {
    api.uploadEvidenceFile.mockResolvedValue({ id: "file_1", name: "slip.pdf", sizeBytes: 3 * 1024 * 1024 });
    show();
    const pick = (label: string, bytes: number) => {
      const file = new File(["x"], "slip.pdf", { type: "application/pdf" });
      Object.defineProperty(file, "size", { value: bytes });
      fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
    };
    pick("Proof of delivery", 3 * 1024 * 1024);
    expect(await screen.findByText("slip.pdf")).toBeTruthy();
    pick("Receipt or invoice", 2 * 1024 * 1024);
    expect(await screen.findByText(/Files can be 4 MB together at most/)).toBeTruthy();
    expect(api.uploadEvidenceFile).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Partial<DisputeEvidence>, boolean, RegExp]>([
    ["an appeal", { block: "appeal" }, true, /Appeals are made in Stripe/],
    ["Stripe not answering", { problem: "stripe_unavailable" }, true, /Stripe is not answering/],
    ["a suspended account", {}, false, /This account is suspended/],
  ])("offers no way to send for %s, and still shows the records", (_name, over, mayReply, words) => {
    show(over, mayReply);
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText("2 x Mug")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows what was sent, and says when nothing was", () => {
    show({ block: "waiting", drafted: true, saved: { customer_name: "Ada", receipt: "file_1" }, files: { receipt: { id: "file_1", name: "r.pdf", sizeBytes: 1 } } });
    expect(screen.getByText("r.pdf")).toBeTruthy();
    expect(screen.queryByText("2 x Mug")).toBeNull();
    cleanup();
    show({ block: "over" });
    expect(screen.getByText("No reply was sent.")).toBeTruthy();
    expect(screen.queryByText("Stripe's own words")).toBeNull();
  });
});
