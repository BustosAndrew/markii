import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SiteHeader } from "./site-header";

afterEach(cleanup);

it("shows the account and cart as icons that still say what they are", () => {
  render(<SiteHeader siteName="Milo" homeHref="/" nav={[]} cartHref="/cart" accountHref="/account" />);
  for (const [name, href] of [["Account", "/account"], ["Cart", "/cart"]]) {
    const link = screen.getByRole("link", { name });
    expect(link.getAttribute("href")).toBe(href);
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  }
});
