import { formatMinor } from "@markii/renderer/money";
import Link from "next/link";
import type { AgentProposal } from "@/lib/api/agents";
import { countryName } from "@/lib/address";
import { Thumbnail } from "@/components/dashboard/chat-pictures";

/**
 * What a proposal would make or set, in the merchant's words (D172).
 *
 * A new item has nothing to compare with, so its field-by-field diff said
 * little and named it by a number it would never have. This draws the input
 * approval sends, **all of it**: a field nobody wrote words for is still listed
 * under its own name, because what is approved must be what was shown.
 */

type Input = Record<string, unknown>;
type Row = { label: string; value: string };
type Shown = { title: string | null; rows: Row[]; text: string | null; pictures: string[]; list: string[]; note: string | null; link: { label: string; href: string } | null };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const list = (v: unknown): Input[] => (Array.isArray(v) ? v.filter((x): x is Input => !!x && typeof x === "object") : []);

const LABELS: Record<string, string> = {
  priceCents: "Price",
  priceMinor: "Price",
  compareAtMinor: "Regular price",
  defaultPriceMinor: "Price of new combinations",
  sku: "SKU",
  gtin: "Barcode",
  slug: "Address",
  handle: "Address",
  categoryId: "Category number",
  parentId: "Inside category number",
  productIds: "Products",
  taxable: "Taxed",
  trackStock: "Stock is counted",
  showStock: "Shoppers see how many are left",
  requiresShipping: "Delivered",
  weightGrams: "Weight in grams",
  published: "Shown in the store",
  publishedAt: "Shown in the store since",
  enabled: "On sale",
  images: "Photos",
  imageUrl: "Picture",
  coverImage: "Cover picture",
  coverAlt: "Cover picture description",
  seo: "Search settings",
  notifyEmail: "Messages go to",
  successMessage: "Thank-you message",
  submitLabel: "Button",
  requiresTierId: "Members only, tier number",
  available: "Stock",
};

/** `minWeightGrams` → "Min weight grams". */
export const fieldLabel = (key: string) =>
  LABELS[key] ?? key.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const isMoney = (key: string) => key === "priceCents" || key.endsWith("Minor");

export function fieldValue(key: string, value: unknown, currency: string | null): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number" && currency && isMoney(key)) return formatMinor(value, currency);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v !== "object")) return value.length ? value.join(", ") : "None";
  return JSON.stringify(value);
}

const isEmpty = (v: unknown): boolean =>
  v === null || v === undefined || v === "" || (typeof v === "object" && Object.keys(v as object).length === 0);

/** Every field not already said, so none is approved unseen. */
const rest = (input: Input, said: string[], currency: string | null): Row[] =>
  Object.entries(input)
    .filter(([key, value]) => key !== "siteId" && !said.includes(key) && !isEmpty(value))
    .map(([key, value]) => ({ label: fieldLabel(key), value: fieldValue(key, value, currency) }));

const optionRows = (input: Input): Row[] =>
  list(input.options).map((o) => ({ label: String(o.name), value: fieldValue("values", o.values, null) }));

/** One line for each combination that has something of its own. */
function combinations(input: Input, currency: string | null): string[] {
  return list(input.initialValues).map(({ optionValues, stock, ...own }) => {
    const name = Object.values((optionValues ?? {}) as Input).join(" / ");
    const parts = Object.entries(own)
      .filter(([, v]) => !isEmpty(v))
      .map(([k, v]) => (k === "priceMinor" ? fieldValue(k, v, currency) : `${fieldLabel(k).toLowerCase()} ${fieldValue(k, v, currency)}`));
    return [name, ...parts, `${stock ?? 0} in stock`].join(", ");
  });
}

const RATE_FIELDS = ["minSubtotalMinor", "maxSubtotalMinor", "minWeightGrams", "maxWeightGrams"];
const RATE_WORDS: Record<string, string> = {
  minSubtotalMinor: "orders from",
  maxSubtotalMinor: "orders up to",
  minWeightGrams: "from",
  maxWeightGrams: "up to",
};

function rateLine(rate: Input, storeCurrency: string | null): string {
  const currency = text(rate.currency)?.toUpperCase() ?? storeCurrency;
  const limits = RATE_FIELDS.filter((k) => !isEmpty(rate[k])).map(
    (k) => `${RATE_WORDS[k]} ${k.endsWith("Grams") ? `${rate[k]} g` : fieldValue(k, rate[k], currency)}`,
  );
  return [
    `${rate.name}: ${rate.priceMinor === 0 ? "free" : fieldValue("priceMinor", rate.priceMinor, currency)}`,
    ...limits,
    ...(text(rate.description) ? [String(rate.description)] : []),
    ...(rate.enabled === false ? ["switched off"] : []),
  ].join(", ");
}

const place = (country: unknown, province?: unknown) =>
  [typeof province === "string" ? province : null, countryName(String(country).toUpperCase(), "en")].filter(Boolean).join(", ");

/** The proposal in words, or null for a change whose before and after say it better. */
export function describeItem(proposal: Pick<AgentProposal, "actionId" | "input" | "currency" | "products">): Shown | null {
  const input = (proposal.input ?? {}) as Input;
  const { currency } = proposal;
  const shown = (part: Partial<Shown>, said: string[]): Shown => ({
    title: null,
    text: null,
    pictures: [],
    list: [],
    note: null,
    link: null,
    ...part,
    rows: [...(part.rows ?? []), ...rest(input, said, currency)],
  });

  switch (proposal.actionId) {
    case "catalog.createProduct": {
      const options = optionRows(input);
      const stock = input.trackStock === false ? "Not counted, so it never sells out" : `${input.stock ?? 0}`;
      const delivery = input.requiresShipping === true ? "Yes" : input.requiresShipping === false ? "No" : "Not said, so no delivery is charged";
      return shown(
        {
          title: text(input.name),
          text: text(input.description),
          pictures: Array.isArray(input.images) ? input.images.map(String) : [],
          rows: [
            { label: "Price", value: fieldValue("priceCents", input.priceCents, currency) },
            ...options,
            ...(options.length && input.trackStock !== false ? [] : [{ label: "Stock", value: stock }]),
            { label: "Delivered", value: delivery },
            { label: "On sale", value: input.enabled === false ? "No, kept off sale" : "Yes, once approved" },
          ],
          list: combinations(input, currency),
          note: options.length && input.trackStock !== false ? "A combination not listed here has the price above and none in stock." : null,
        },
        ["name", "description", "images", "priceCents", "currency", "options", "initialValues", "stock", "trackStock", "requiresShipping", "enabled"],
      );
    }
    case "catalog.setProductOptions":
      return shown(
        { rows: optionRows(input), list: combinations(input, currency), note: "Combinations no longer listed come off sale." },
        ["productId", "options", "initialValues"],
      );
    case "catalog.createCategory":
      return shown({ title: text(input.name), text: text(input.description), pictures: text(input.imageUrl) ? [String(input.imageUrl)] : [] }, ["name", "description", "imageUrl"]);
    case "catalog.createCollection": {
      const automated = input.type === "automated";
      return shown(
        {
          title: text(input.title),
          text: text(input.description),
          pictures: text(input.imageUrl) ? [String(input.imageUrl)] : [],
          rows: [
            { label: "Shown in the store", value: input.published === true ? "Yes, once approved" : "No, hidden until you show it" },
            { label: "Products", value: automated ? `Chosen by rules (${input.rulesMatch === "any" ? "any" : "all"} must match)` : "Chosen by hand" },
          ],
          list: automated ? list(input.rules).map((r) => `${r.field} ${String(r.op).replace("_", " ")} ${r.value}`) : [],
        },
        ["title", "description", "imageUrl", "published", "type", "rules", "rulesMatch"],
      );
    }
    case "catalog.setCollectionProducts": {
      const ids = Array.isArray(input.productIds) ? (input.productIds as number[]) : [];
      return shown(
        {
          list: ids.map((id) => proposal.products.find((p) => p.id === id)?.name ?? `Product ${id}, which is no longer there`),
          note: ids.length ? "These replace what is in the collection now, in this order." : "The collection is left empty.",
        },
        ["collectionId", "productIds"],
      );
    }
    case "blog.createPost":
      return shown(
        {
          title: text(input.title),
          text: [text(input.excerpt), text(input.body)].filter(Boolean).join("\n\n") || null,
          pictures: text(input.coverImage) ? [String(input.coverImage)] : [],
          note: "Saved as a draft. You publish it from the store's Blog tab.",
        },
        ["title", "excerpt", "body", "coverImage"],
      );
    case "forms.createForm":
      return shown(
        {
          title: text(input.name),
          rows: input.notifyEmail ? [] : [{ label: "Messages go to", value: "Nobody by email. They are kept under Forms" }],
          list: list(input.fields).map((f) => `${f.label ?? f.name}${f.required ? " (required)" : ""}${Array.isArray(f.options) && f.options.length ? `: ${f.options.join(", ")}` : ""}`),
          note: "It takes messages at its own address as soon as you approve it.",
        },
        ["name", "fields"],
      );
    case "shipping.createZone": {
      const countries = Array.isArray(input.countries) ? input.countries : [];
      const rates = list(input.rates);
      return shown(
        {
          title: text(input.name),
          rows: [{ label: "Delivers to", value: countries.length ? countries.map((c) => place(c)).join(", ") : "Everywhere no other zone covers" }],
          list: rates.map((r) => rateLine(r, currency)),
          note: rates.length ? null : "It has no rates yet, so orders to these places are refused until one is added.",
        },
        ["name", "countries", "rates"],
      );
    }
    case "shipping.createRate":
      return shown({ list: [rateLine(input, currency)] }, ["zoneId", "name", "description", "type", "currency", "priceMinor", "enabled", "position", ...RATE_FIELDS]);
    case "builder.publish":
      return shown({ text: "Puts everything in your draft design in front of shoppers: every page, the header and footer, colours and fonts. Every published version is kept in History." }, []);
    case "sites.publish":
      return shown(
        {
          text: "Opens this store to everyone at its own address.",
          note: "Check your tax settings first. Markii cannot tell you what you owe, and charges no tax until you choose how.",
          link: { label: "Tax settings", href: "/dashboard/settings/tax" },
        },
        [],
      );
    default:
      return null;
  }
}

export function ProposedItem({ item }: { item: Shown }) {
  return (
    <div className="mt-3 space-y-3 rounded-[var(--radius-control)] border border-border bg-surface-elevated px-3 py-3 text-sm">
      {item.title ? <p className="break-words font-medium text-foreground">{item.title}</p> : null}
      {item.pictures.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Pictures">
          {item.pictures.map((url, i) => (
            <li key={url}>
              <Thumbnail url={url} name={`Picture ${i + 1}`} />
            </li>
          ))}
        </ul>
      ) : null}
      {item.text ? <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words leading-6 text-foreground">{item.text}</p> : null}
      {item.rows.length > 0 ? (
        <dl className="space-y-1">
          {item.rows.map((row) => (
            <div key={row.label} className="flex flex-wrap gap-x-2">
              <dt className="text-muted">{row.label}</dt>
              <dd className="min-w-0 break-words text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {item.list.length > 0 ? (
        <ul className="list-disc space-y-1 pl-4 text-foreground">
          {item.list.map((line, i) => (
            <li key={`${i}-${line}`} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {item.note || item.link ? (
        <p className="leading-6 text-muted">
          {item.note}{" "}
          {item.link ? (
            <Link href={item.link.href} target="_blank" className="font-medium text-foreground underline underline-offset-2">
              {item.link.label}
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
