import { describe, expect, it } from "vitest";
import { takeFrom } from "./locations";

/** 1 is the store's default location throughout (D108). */
const from = (free: Record<number, number>, quantity: number) =>
  takeFrom(Object.entries(free).map(([id, n]) => ({ locationId: Number(id), free: n })), quantity, 1);

describe("where a sale takes its stock from", () => {
  it("uses the default while it has enough, however much is elsewhere", () => {
    expect(from({ 1: 2, 2: 50 }, 2)).toEqual([{ locationId: 1, quantity: 2 }]);
  });
  it("uses another that has them all before splitting an order", () => {
    expect(from({ 1: 2, 2: 3, 3: 9 }, 3)).toEqual([{ locationId: 3, quantity: 3 }]);
    expect(from({ 2: 5 }, 1), "nothing was ever put at the default").toEqual([{ locationId: 2, quantity: 1 }]);
  });
  it("splits when none has enough, the default first", () => {
    expect(from({ 1: 1, 2: 2, 3: 3 }, 5)).toEqual([
      { locationId: 1, quantity: 1 },
      { locationId: 3, quantity: 3 },
      { locationId: 2, quantity: 1 },
    ]);
  });
  it("leaves what nobody has to the default, and never takes from an empty one", () => {
    expect(from({}, 2)).toEqual([{ locationId: 1, quantity: 2 }]);
    expect(from({ 1: -3, 2: 2 }, 5)).toEqual([
      { locationId: 2, quantity: 2 },
      { locationId: 1, quantity: 3 },
    ]);
  });
});
