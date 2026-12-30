import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeviceSwitcher, fitFrame, PreviewFrame } from "./preview-frame";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the preview at each size", () => {
  /** A page given less than the device's width answers with another device's layout. */
  it("gives the page its device's full width and draws it smaller to fit", () => {
    expect(fitFrame("base", 540)).toEqual({ width: 390, scale: 1 });
    expect(fitFrame("md", 540)).toEqual({ width: 768, scale: 540 / 768 });
    expect(fitFrame("lg", 512)).toEqual({ width: 1024, scale: 0.5 });
    // A computer's window fills the room it has.
    expect(fitFrame("lg", 1300)).toEqual({ width: 1300, scale: 1 });
    // Not measured yet.
    expect(fitFrame("md", 0)).toEqual({ width: 768, scale: 1 });
  });

  it("changes size without loading the page again, and says how small it is drawn", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(514);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    const frame = (breakpoint: "base" | "lg") => <PreviewFrame ref={null} src="about:blank" title="Preview" breakpoint={breakpoint} onLoad={() => {}} />;
    const { rerender } = render(frame("base"));
    const phone = screen.getByTitle("Preview");
    expect(phone.style.width).toBe("390px");
    expect(screen.getByText("Phone, 390 px wide")).toBeTruthy();
    rerender(frame("lg"));
    expect(screen.getByTitle("Preview")).toBe(phone);
    expect(phone.style.width).toBe("1024px");
    expect(phone.style.height).toBe("1198px");
    // The border is outside the page, or a tablet's page is two pixels short of being one.
    expect(phone.className).toContain("box-content");
    expect(screen.getByText("Desktop, 1024 px wide, shown at 50%")).toBeTruthy();
  });

  it("names the sizes in words", () => {
    const onChange = vi.fn();
    render(<DeviceSwitcher value="base" onChange={onChange} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Phone", "Large phone", "Tablet", "Desktop"]);
    expect(screen.getByRole("button", { name: "Phone" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Tablet" }));
    expect(onChange).toHaveBeenCalledWith("md");
  });
});
