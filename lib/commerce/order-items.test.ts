import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {} }));

const { describeItems } = await import("./order-items");
const item = (title: string, quantity = 1, ...addOns: string[]) => ({ title, quantity, addOns: addOns.map((name) => ({ name })) });

describe("describeItems", () => {
  it("names one item alone, as the file always has", () => {
    expect(describeItems([item("Mug", 3)])).toBe("Mug");
  });

  it("names every item, how many of each, and its add-ons", () => {
    expect(describeItems([item("Mug — Blue", 2), item("Poster", 1, "Frame", "Gift wrap")])).toBe("Mug — Blue x 2; Poster + Frame + Gift wrap");
  });
});
