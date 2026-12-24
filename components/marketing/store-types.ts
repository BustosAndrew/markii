import { FileDown, LockKeyhole, Package } from "lucide-react";

// The three kinds of store, in the order they appear on home, in the header menu,
// on the overview and in the footer. Each has its own page.
export const storeTypes = [
  {
    id: "physical",
    href: "/sell/physical-products",
    title: "Physical products",
    icon: Package,
    pitch: "Clothing, ceramics or coffee. Set a price and stock count for each size or color.",
    afterPayment: "You pack the order, send it with any carrier and add the tracking number. Markii emails it to the customer and updates your stock.",
  },
  {
    id: "downloads",
    href: "/sell/digital-downloads",
    title: "Digital downloads",
    icon: FileDown,
    pitch: "Art, templates or music. Buyers get a private download link by email after they pay.",
    afterPayment: "Markii emails the buyer a private link to the file. There’s nothing to pack, and you can sell the same file again and again.",
  },
  {
    id: "memberships",
    href: "/sell/memberships",
    title: "Paid memberships",
    icon: LockKeyhole,
    pitch: "Lessons, programs or a private blog. Charge once, monthly or yearly.",
    afterPayment: "The member signs in and your members-only posts and pages open up. If the membership renews, Stripe charges the next payment for you.",
  },
] as const;

export type StoreTypeId = (typeof storeTypes)[number]["id"];

/** The address of the "moving" half of a page, or the page itself. `TourSwitch` reads it back. */
export const storeTypeHref = (href: string, moving: boolean) => (moving ? `${href}?store=moving` : href);
