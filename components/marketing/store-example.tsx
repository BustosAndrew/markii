import { productStructuredData } from "@markii/renderer/structured-data";
import { formatMinor } from "@markii/renderer/money";
import { ProductPreview, ThemePreview } from "./store-preview";

// Keep the example out of the page's own structured metadata. The agent view
// displays an excerpt from the same serializer that runs on a real store.
const product = {
  name: "Milo table lamp",
  slug: "milo",
  currency: "USD",
  images: [],
  stock: 3,
  priceCents: 8900,
  variants: [
    { id: 1, title: "Cherry", color: "#c9184a", priceMinor: 8900, available: 1, continueSelling: false },
    { id: 2, title: "Olive", color: "#747743", priceMinor: 8900, available: 1, continueSelling: false },
    { id: 3, title: "Ink", color: "#303246", priceMinor: 9500, available: 1, continueSelling: false },
  ],
};

export function StoreExample({ themes = false }: { themes?: boolean }) {
  const { offers } = productStructuredData(product, "Milo", "https://milo.example");
  if (!("offers" in offers) || !offers.offers) return null;
  const variants = offers.offers.map(({ name, identifier, price, priceCurrency, availability }, i) => ({
    finish: name,
    color: product.variants[i].color,
    displayPrice: formatMinor(product.variants[i].priceMinor, priceCurrency),
    excerpt: JSON.stringify({ name, identifier, price, priceCurrency, availability }, null, 2),
  }));
  return themes
    ? <ThemePreview name={product.name} variant={variants[0]} />
    : <ProductPreview name={product.name} variants={variants} />;
}
