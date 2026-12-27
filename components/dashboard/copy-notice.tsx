import type { NotCopied } from "@/lib/api/products";

const LEFT_OUT: Record<NotCopied, string> = {
  licence_keys: "Licence keys are not copied, so add its own before you sell it.",
  files: "Files kept for the other store were not copied.",
  membership: "Membership settings were not copied, because tiers belong to one store.",
  related_products: "Suggested products and add-ons were not copied, because they belong to the other store.",
};

/** The dashboard address of a copy, carrying what its notice says. */
export const copyQuery = (notCopied: NotCopied[]) => `copied=${["1", ...notCopied].join(",")}`;

/** On a new copy's page until it is turned on (D145): that shoppers cannot see it yet, and what it was made without. */
export function CopyNotice({ copied, enabled, what }: { copied: string | undefined; enabled: boolean; what: "product" | "category" }) {
  if (!copied || enabled) return null;
  const left = copied.split(",").flatMap((k) => (Object.hasOwn(LEFT_OUT, k) ? [LEFT_OUT[k as NotCopied]] : []));
  return (
    <p role="status" className="mb-4 rounded-[var(--radius-control)] bg-info-bg px-3 py-2 text-sm text-info-text">
      {what === "product"
        ? "This is a copy. Shoppers cannot see it until you turn it on below."
        : "This is a copy. Shoppers cannot see it until you turn it on below, and each product in it is turned on by itself."}
      {left.map((l) => ` ${l}`).join("")}
    </p>
  );
}
