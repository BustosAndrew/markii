/** Low stock emails to the merchant (D81). Pure, so the settings screen states the limits the server holds. */

/** "Running low" is this many or fewer, until the merchant says otherwise. */
export const DEFAULT_LOW_STOCK = 5;
export const MAX_LOW_STOCK = 10_000;

export const STOCK_LEVELS = ["ok", "low", "out"] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];
