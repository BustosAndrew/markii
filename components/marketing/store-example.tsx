import { productStructuredData } from "@markii/renderer/structured-data";
import { formatMinor } from "@markii/renderer/money";
import { SalesExample } from "./sales-example";
import { ProductPreview, ThemePreview } from "./store-preview";

// Keep the example out of the page's own structured metadata. The agent view
// displays an excerpt from the same serializer that runs on a real store.
export const exampleLamp = {
  name: "Milo table lamp",
  slug: "milo",
  currency: "USD",
  images: [],
  stock: 3,
  priceCents: 8900,
  variants: [
    { id: 1, title: "Cherry" as const, color: "#a41e21", priceMinor: 8900, available: 1, continueSelling: false },
    { id: 2, title: "Olive" as const, color: "#6a703c", priceMinor: 8900, available: 1, continueSelling: false },
    { id: 3, title: "Ink" as const, color: "#252d41", priceMinor: 9500, available: 1, continueSelling: false },
  ],
};

export function LampSales({ initialQuantity }: { initialQuantity: number }) {
  const { title, priceMinor } = exampleLamp.variants[0];
  return (
    <SalesExample
      name={exampleLamp.name}
      finish={title}
      priceMinor={priceMinor}
      currency={exampleLamp.currency}
      initialQuantity={initialQuantity}
    />
  );
}

export function StoreExample({ themes = false }: { themes?: boolean }) {
  const product = exampleLamp;
  const { offers } = productStructuredData(product, "Milo", "https://milo.example");
  if (!("offers" in offers) || !offers.offers) return null;
  const variants = offers.offers.map(({ name, identifier, price, priceCurrency, availability }, i) => ({
    finish: product.variants[i].title,
    color: product.variants[i].color,
    displayPrice: formatMinor(product.variants[i].priceMinor, priceCurrency),
    excerpt: JSON.stringify({ name, identifier, price, priceCurrency, availability }, null, 2),
  }));
  return themes
    ? <ThemePreview name={product.name} variant={variants[0]} />
    : <ProductPreview name={product.name} variants={variants} />;
}
