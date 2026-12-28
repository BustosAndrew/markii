import { describe, expect, it } from "vitest";
import { recordedStock, returnsTo, takeFrom, unitsBetween } from "./locations";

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

describe("putting units back where they came from (D155)", () => {
  const parts = [{ locationId: 2, quantity: 3 }, { locationId: 1, quantity: 2 }];

  it("goes on from the units that came back before, and returns each once", () => {
    const line = recordedStock(parts);
    expect(line).toEqual({ locationId: 2, stockFrom: parts });
    expect(returnsTo(line, 0, 2)).toEqual([{ locationId: 2, quantity: 2 }]);
    expect(returnsTo(line, 2, 2)).toEqual([{ locationId: 2, quantity: 1 }, { locationId: 1, quantity: 1 }]);
    expect(returnsTo(line, 4, 1)).toEqual([{ locationId: 1, quantity: 1 }]);
    expect(returnsTo(line, 0, 5)).toEqual(parts);
  });
  it("shares one hold out between the lines that sold the same variant", () => {
    expect(unitsBetween(parts, 0, 4)).toEqual([{ locationId: 2, quantity: 3 }, { locationId: 1, quantity: 1 }]);
    expect(unitsBetween(parts, 4, 1)).toEqual([{ locationId: 1, quantity: 1 }]);
  });
  it("records one place as one place, and sends an older line's units all to it", () => {
    expect(recordedStock([{ locationId: 7, quantity: 4 }])).toEqual({ locationId: 7, stockFrom: null });
    expect(recordedStock([])).toEqual({ locationId: null, stockFrom: null });
    expect(returnsTo({ locationId: 7, stockFrom: null }, 1, 2)).toEqual([{ locationId: 7, quantity: 2 }]);
    expect(returnsTo({ locationId: 7 }, 0, 1)).toEqual([{ locationId: 7, quantity: 1 }]);
  });
});
