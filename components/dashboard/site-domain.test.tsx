import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import { SiteDomainCard } from "./site-domain";

afterEach(cleanup);

const show = (inUseElsewhere: boolean) =>
  render(
    <SiteDomainCard
      site={{ id: 1, customDomain: "shop.example.com" } as never}
      state={{
        siteId: 1, domain: "shop.example.com", status: "pending", verifiedAt: null, checkedAt: null, problem: null,
        lookupProblem: null, records: [], pointsToMarkii: false, platform: null, inUseElsewhere, expectedTarget: "x",
      } as never}
      canEdit
    />,
  );

describe("a domain another store answers on (D140)", () => {
  it("is said before the merchant proves it is theirs", () => {
    show(true);
    expect(screen.getByText(/Another Markii store uses this domain today/)).toBeTruthy();
  });
  it("is not mentioned otherwise", () => {
    show(false);
    expect(screen.queryByText(/Another Markii store/)).toBeNull();
  });
});
