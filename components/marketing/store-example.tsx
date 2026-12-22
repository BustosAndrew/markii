import Image from "next/image";
import { productStructuredData } from "@markii/renderer/structured-data";
import { formatMinor } from "@markii/renderer/money";
// Local crops under the Unsplash License: images.unsplash.com/photo-1643122966676-29e8597257f7,
// and in builder-example.tsx photo-1624479163091-3c000402218d and photo-1554057009-6798cb3d4a04.
import candle from "./candle.webp";
import ceramics from "./ceramics.webp";
import coffee from "./coffee.webp";
import { Lamp } from "./lamp";
import landscape from "./landscape.webp";
import { SaleStory } from "./sale-story";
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

export const exampleCoffee = {
  name: "Ridge house coffee",
  slug: "ridge-house-coffee",
  currency: "USD",
  images: [],
  stock: 15,
  priceCents: 1800,
  variants: [
    { id: 1, title: "12 oz", priceMinor: 1800, available: 8, continueSelling: false },
    { id: 2, title: "2 lb", priceMinor: 4200, available: 5, continueSelling: false },
    { id: 3, title: "5 lb", priceMinor: 8900, available: 2, continueSelling: false },
  ],
};

export const exampleBowls = {
  store: "Field Clay",
  name: "Stoneware bowls",
  option: "Set of four",
  currency: "USD",
  priceMinor: 6400,
};

export const exampleCandle = {
  store: "Elm Street Candles",
  name: "Amber soy candle",
  option: "8 oz jar",
  currency: "USD",
  priceMinor: 2400,
  stock: 12,
};

export function CandlePhoto({ thumbnail = false }: { thumbnail?: boolean }) {
  return (
    <Image
      src={candle}
      width={1080}
      height={720}
      unoptimized
      loading={thumbnail ? "lazy" : "eager"}
      alt={thumbnail ? "" : "Lit candles in amber glass jars with plain white labels"}
      className="block h-full w-full object-cover"
    />
  );
}

export function BowlsPhoto() {
  return (
    <Image
      src={ceramics}
      width={1080}
      height={720}
      unoptimized
      alt="Stoneware bowls and cups in neutral glazes"
      className="block h-full w-full object-cover"
    />
  );
}

export function CoffeePhoto() {
  return (
    <Image
      src={coffee}
      width={1080}
      height={720}
      unoptimized
      alt="Three kraft coffee bags on a walnut counter with roasted beans"
      className="block h-full w-full object-cover"
    />
  );
}

function PrintPhoto() {
  return (
    <Image
      src={landscape}
      width={1080}
      height={720}
      unoptimized
      alt=""
      className="block aspect-[3/2] h-full w-full object-cover"
    />
  );
}

function listingVariants(product: {
  name: string;
  slug: string;
  currency: string;
  images: string[];
  stock: number;
  priceCents: number;
  variants: { id: number; title: string; color?: string; priceMinor: number; available: number; continueSelling: boolean }[];
}, storeName: string, storeUrl: string) {
  const { offers } = productStructuredData(product, storeName, storeUrl);
  if (!("offers" in offers) || !offers.offers) return null;
  return offers.offers.map(({ name, identifier, price, priceCurrency, availability }, i) => ({
    option: product.variants[i].title,
    color: product.variants[i].color,
    displayPrice: formatMinor(product.variants[i].priceMinor, priceCurrency),
    excerpt: JSON.stringify({ name, identifier, price, priceCurrency, availability }, null, 2),
  }));
}

export function LampStory() {
  const cherry = exampleLamp.variants.find((variant) => variant.title === "Cherry")!;
  const olive = exampleLamp.variants.find((variant) => variant.title === "Olive")!;
  return <SaleStory name={exampleLamp.name} currency={exampleLamp.currency} finishes={[cherry, olive]} />;
}

export function PrintSales({ initialQuantity }: { initialQuantity: number }) {
  return (
    <SalesExample
      name="Harbor lake print"
      option="Physical print · 12 × 18 in"
      priceMinor={8900}
      currency="USD"
      initialQuantity={initialQuantity}
      photo={<PrintPhoto />}
      quantityLabel="Prints sold this month"
    />
  );
}

export function LampExample() {
  const variants = listingVariants(exampleLamp, "Milo", "https://milo.example");
  if (!variants) return null;
  return <ProductPreview name={exampleLamp.name} variants={variants} />;
}

export function LampThemes() {
  const { title, priceMinor } = exampleLamp.variants[0];
  return (
    <ThemePreview
      store="Milo"
      name={exampleLamp.name}
      price={formatMinor(priceMinor, exampleLamp.currency)}
      option={title}
      photo={<Lamp finish={title} />}
    />
  );
}

export function CandleThemes() {
  const { store, name, option, priceMinor, currency } = exampleCandle;
  return <ThemePreview store={store} name={name} price={formatMinor(priceMinor, currency)} option={option} photo={<CandlePhoto />} />;
}

export function BowlThemes() {
  const { store, name, option, priceMinor, currency } = exampleBowls;
  return <ThemePreview store={store} name={name} price={formatMinor(priceMinor, currency)} option={option} photo={<BowlsPhoto />} />;
}

export function CoffeeExample() {
  const variants = listingVariants(exampleCoffee, "Ridge Roasters", "https://ridgeroasters.example");
  if (!variants) return null;
  return (
    <ProductPreview
      name={exampleCoffee.name}
      variants={variants}
      photo={<CoffeePhoto />}
      optionGroup="Choose a bag size"
    />
  );
}
