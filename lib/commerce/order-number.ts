import { z } from "zod";

/**
 * An order as an action takes it. Two stores can both have an order 1001 (D167), so
 * nothing that changes one goes by its number, and whoever was told "refund order
 * #1001" is told here that the number is not it.
 */
export const orderIdInput = z
  .number()
  .int()
  .positive()
  .describe("The order's `id`, never the `number` people see on it. read_orders finds the id for a number.");
