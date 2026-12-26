import { isNull } from "drizzle-orm";
import { variants } from "../db/schema";

/**
 * The variants a product is sold as (D105). One whose option was removed is kept,
 * because orders, refunds and stock history name it, but it is not for sale.
 *
 * **Every query that lists, counts or sells a product's variants needs this**, and
 * so does one asking whether a product has any: with all of them removed it is
 * sold as itself. Looking one up by its own id for an order that already named it
 * does not. `offered.test.ts` holds both.
 */
export const offered = isNull(variants.archivedAt);
