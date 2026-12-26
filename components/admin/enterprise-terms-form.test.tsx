import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PlatformOrgView } from "@/lib/api/admin";
import { EnterpriseTermsForm } from "./enterprise-terms-form";

const save = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/admin", () => ({ setPlatformEnterpriseTerms: save }));

afterEach(cleanup);

/** An operator types dollars and percents; the wrong unit here is the wrong price for a merchant. */
it("turns typed dollars and percents into the terms it saves", async () => {
  save.mockResolvedValue({ ok: true });
  render(
    <EnterpriseTermsForm
      org={{ id: "org_1", name: "Harbor", planId: "scale", enterpriseTerms: null } as PlatformOrgView}
    />,
  );
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type(/Monthly price/, "499");
  type("Yearly sales threshold (USD)", "500000");
  type(/physical/, "0.25");
  type(/digital/, "0.5");
  type("Stores", "40");
  type(/Storage/, "1000");
  type(/Monthly delivery/, "5000");
  type(/abandoned carts/, "730");
  const offer = screen.getByRole("button", { name: "Offer Enterprise" }) as HTMLButtonElement;
  expect(offer.disabled).toBe(true);
  type("Note", "Agreed by email on 12 January.");
  expect(offer.disabled).toBe(false);
  type(/digital/, "0.505");
  expect(offer.disabled).toBe(true);
  type(/digital/, "0.5");

  fireEvent.click(offer);
  expect(screen.getByText(/\$499\.00 a month.*0\.25% physical.*0\.5% digital/)).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "Offer Enterprise" }).at(-1)!);
  await vi.waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      "org_1",
      {
        monthlyPriceMinor: 49_900,
        gmvThresholdMinor: 50_000_000,
        overageRateBps: { physical: 25, digital: 50 },
        storeLimit: 40,
        media: { storageGb: 1000, monthlyEgressGb: 5000 },
        abandonedCartMaxDays: 730,
      },
      "Agreed by email on 12 January.",
    ),
  );
});
