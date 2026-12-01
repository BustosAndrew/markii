import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WhoCanReadSelect } from "./who-can-read-select";

/**
 * The access picker on blog posts and builder pages (§18.9). Being wrong here
 * publishes paid content: a members-only post whose tier is missing from the
 * list (the tiers failed to load) must not show — or save — as "Everyone".
 */

afterEach(cleanup);

const tiers = [{ id: 7, name: "Tea Club" }];

describe("who can read this", () => {
  it("shows the tier a post is gated on, and Everyone for a public one", () => {
    render(<WhoCanReadSelect id="a" value={7} tiers={tiers} onChange={vi.fn()} />);
    expect((screen.getByLabelText("Who can read this") as HTMLSelectElement).value).toBe("7");
    cleanup();
    render(<WhoCanReadSelect id="a" value={null} tiers={tiers} onChange={vi.fn()} />);
    expect((screen.getByLabelText("Who can read this") as HTMLSelectElement).value).toBe("");
  });

  it("keeps a gate whose tier did not load, instead of showing it as public", () => {
    render(<WhoCanReadSelect id="a" value={9} tiers={[]} onChange={vi.fn()} />);
    const select = screen.getByLabelText("Who can read this") as HTMLSelectElement;
    expect(select.value).toBe("9");
    expect(select.selectedOptions[0].textContent).toBe("Members only (tier not loaded)");
  });

  it("sends null for Everyone and the tier id otherwise", () => {
    const onChange = vi.fn();
    render(<WhoCanReadSelect id="a" value={null} tiers={tiers} onChange={onChange} />);
    const select = screen.getByLabelText("Who can read this");
    fireEvent.change(select, { target: { value: "7" } });
    expect(onChange).toHaveBeenLastCalledWith(7);
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
