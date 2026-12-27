import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CopyNotice, copyQuery } from "./copy-notice";

afterEach(cleanup);
const from = (query: string) => new URLSearchParams(query).get("copied") ?? undefined;

describe("the notice on a new copy (D145)", () => {
  it("says it is off sale, and what it was made without", () => {
    render(<CopyNotice copied={from(copyQuery(["licence_keys"]))} enabled={false} what="product" />);
    expect(screen.getByRole("status").textContent).toBe(
      "This is a copy. Shoppers cannot see it until you turn it on below. Licence keys are not copied, so add its own before you sell it.",
    );
  });

  it("goes once it is on sale, and ignores anything else in the address", () => {
    const { rerender } = render(<CopyNotice copied={from(copyQuery([]))} enabled what="product" />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<CopyNotice copied="1,constructor,<b>" enabled={false} what="category" />);
    expect(screen.getByRole("status").textContent).toMatch(/turned on by itself\.$/);
  });
});
