import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BillingTabs } from "./billing-tabs";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", window.location.pathname);
});

const show = () =>
  render(
    <BillingTabs
      tabs={[
        {
          id: "plans",
          label: "Plans",
          content: (
            <>
              <input aria-label="Draft" defaultValue="" />
              <a href="#billing-address">Add billing address</a>
            </>
          ),
        },
        { id: "details", label: "Billing details", content: <section id="billing-address">Address</section> },
        { id: "invoices", label: "Invoices", content: <p>Invoice list</p> },
      ]}
    />,
  );

const selected = () => screen.getByRole("tab", { selected: true }).textContent;

it("switches sections with clicks and arrow keys while keeping unsaved input", () => {
  show();
  expect(selected()).toBe("Plans");
  expect(screen.queryByText("Invoice list")?.closest("[hidden]")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "unsaved" } });
  fireEvent.click(screen.getByRole("tab", { name: "Invoices" }));
  expect(selected()).toBe("Invoices");
  expect(window.location.hash).toBe("#billing-invoices");

  fireEvent.keyDown(screen.getByRole("tab", { name: "Invoices" }), { key: "ArrowRight" });
  expect(selected()).toBe("Plans");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Plans" }));
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("unsaved");
});

it("opens billing details from a direct link and from another section", async () => {
  window.history.replaceState(null, "", "#billing-email");
  show();
  expect(selected()).toBe("Billing details");

  fireEvent.click(screen.getByRole("tab", { name: "Plans" }));
  expect(selected()).toBe("Plans");
  fireEvent.click(screen.getByRole("link", { name: "Add billing address" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(selected()).toBe("Billing details");
});
