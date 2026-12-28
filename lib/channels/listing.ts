import { regularPriceOf } from "@markii/renderer/money";
import { publicGtin, wholeProductGtin } from "../gtin";

/**
 * A product as the items a shopping site lists (D163). Those sites sell sizes and
 * colours one by one: each is its own item with its own price, stock, barcode and
 * link, and a shared group says they are one product. Pure, so it is tested alone.
 */

export type ListedItem = {
  /** Kept for as long as the item is sold, or the site it is listed on starts it again from nothing. */
  id: string;
  /** What `?variant=` takes. Null when the product's address is enough: it comes in one option. */
  variantId: number | null;
  title: string;
  options: { name: string; value: string }[];
  /** What a shopper is charged for one, required add-ons included. */
  priceMinor: number;
  /** The same before its sale. Null when it is not on sale. */
  regularMinor: number | null;
  inStock: boolean;
  gtin: string | null;
};

export type ListedProduct = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  currency: string;
  images: string[];
  requiresTierId: number | null;
  grantsRenewalInterval: string;
  brand: string | null;
  condition: "new" | "refurbished" | "used";
  /** One, or one per variant. */
  items: ListedItem[];
};

/** The longest title these sites take. */
export const TITLE_MAX = 150;

/** "Name - Variant", losing the end of the name first: the variant is what tells two items apart. */
export function itemTitle(name: string, variant: string | null): string {
  if (!variant) return name.slice(0, TITLE_MAX);
  const end = ` - ${variant}`;
  return end.length > TITLE_MAX / 2 ? `${name}${end}`.slice(0, TITLE_MAX) : name.slice(0, TITLE_MAX - end.length) + end;
}

export const groupId = (p: Pick<ListedProduct, "id" | "items">): string | null => (p.items.length > 1 ? `markii-${p.id}` : null);

type Row = Omit<ListedProduct, "items"> & {
  priceCents: number;
  compareAtMinor: number | null;
  stock: number;
  trackStock: boolean;
  gtin: string | null;
};

export type ListedVariantRow = {
  id: number;
  title: string;
  optionValues: Record<string, string>;
  priceMinor: number;
  compareAtMinor: number | null;
  barcode: string | null;
  available: number;
};

export function listedProduct(
  p: Row,
  /** The ones on offer, in the store's order. */
  variants: ListedVariantRow[],
  /** The product's options in the merchant's order. */
  optionNames: string[],
  addOns: { minor: number; blocked: boolean },
): ListedProduct {
  const priced = (priceMinor: number, compareAtMinor: number | null) => {
    const was = regularPriceOf(priceMinor, compareAtMinor);
    return { priceMinor: priceMinor + addOns.minor, regularMinor: was === null ? null : was + addOns.minor };
  };
  /**
   * Past zero is "out of stock" here even where the store goes on selling: these
   * sites ask for a date when it will be back, which Markii does not have. One
   * whose add-on is priced in another currency cannot be bought at all (D128).
   */
  const inStock = (n: number) => !addOns.blocked && (!p.trackStock || n > 0);
  const several = variants.length > 1;
  const items: ListedItem[] =
    variants.length === 0
      ? [{
          id: `markii-${p.id}`,
          variantId: null,
          title: itemTitle(p.name, null),
          options: [],
          ...priced(p.priceCents, p.compareAtMinor),
          inStock: inStock(p.stock),
          gtin: wholeProductGtin(p.gtin, []),
        }]
      : variants.map((v) => ({
          id: `markii-${p.id}-${v.id}`,
          variantId: several ? v.id : null,
          title: itemTitle(p.name, several ? v.title : null),
          options: optionNames.flatMap((name) => (v.optionValues[name] ? [{ name, value: v.optionValues[name] }] : [])),
          ...priced(v.priceMinor, v.compareAtMinor),
          inStock: inStock(v.available),
          gtin: several ? publicGtin(v.barcode) : wholeProductGtin(p.gtin, [v]),
        }));
  const { id, name, slug, description, currency, images, requiresTierId, grantsRenewalInterval, brand, condition } = p;
  return { id, name, slug, description, currency, images, requiresTierId, grantsRenewalInterval, brand, condition, items };
}

export type Trait = "color" | "size" | "material" | "pattern";

/** Option names merchants use for the four things these sites have a field for, in the languages a store can be in. */
const TRAITS: Record<Trait, string[]> = {
  color: ["color", "colour", "couleur", "farbe", "colore", "cor", "カラー", "色"],
  size: ["size", "talla", "tamano", "taille", "große", "groesse", "taglia", "misura", "tamanho", "サイズ"],
  material: ["material", "matiere", "materiau", "materiale", "素材"],
  pattern: ["pattern", "estampado", "motif", "muster", "fantasia", "motivo", "estampa", "柄"],
};
/** The shortest of the limits these sites put on a value. */
const TRAIT_MAX = 100;

/** The accents go and the letters stay: "Größe" is "große", but カラー keeps its own marks. */
const plain = (name: string) => name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");

/** An item's options, split into the ones with a field of their own and the rest. */
export function traitsOf(options: ListedItem["options"]): { known: Partial<Record<Trait, string>>; others: ListedItem["options"] } {
  const known: Partial<Record<Trait, string>> = {};
  const others: ListedItem["options"] = [];
  for (const o of options) {
    const trait = (Object.keys(TRAITS) as Trait[]).find((t) => TRAITS[t].includes(plain(o.name)));
    if (trait && !known[trait] && o.value.length <= TRAIT_MAX) known[trait] = o.value;
    else others.push(o);
  }
  return { known, others };
}
