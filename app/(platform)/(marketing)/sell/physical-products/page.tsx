import type { Metadata } from "next";
import { formatMinor } from "@markii/renderer/money";
import { Lamp } from "@/components/marketing/lamp";
import { SellPage } from "@/components/marketing/sell-page";
import { CandleBatchPhoto, CandlePhoto, CandleThemes, exampleCandle, exampleLamp, LampThemes } from "@/components/marketing/store-example";
import {
  candleSale, ChecklistVisual, DiscoveryVisual, FirstProductVisual, ImportVisual, lampSale, OldLinksVisual, PaymentVisual, ShippingVisual, VariantsVisual,
} from "@/components/marketing/store-visuals";
import { HeroPhoto, type Step } from "@/components/marketing/tour";

export const metadata: Metadata = {
  title: "Sell physical products with Markii",
  description: "Sell things you make, stock and ship. Open a store from scratch or move one you already run, step by step with an example shop.",
};

const [cherry, olive, ink] = exampleLamp.variants;
const price = (minor: number) => formatMinor(minor, "USD");

const firstStore: Step[] = [
  {
    title: "Add your first product",
    visual: <FirstProductVisual />,
    body: `Elm Street Candles has only sold to friends and neighbors. The owner adds one candle with a photo, a short description and a price of ${price(exampleCandle.priceMinor)}. One product is enough to open.`,
    link: "Products and inventory",
    href: "/features#selling",
  },
  {
    title: "Choose how your store looks",
    visual: <CandleThemes />,
    body: "Pick a theme, add your photos and move blocks into order. You don’t need any code, and AI can make a first draft if you’d like one. Nothing changes for shoppers until you publish.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Get set up to be paid",
    visual: <PaymentVisual {...candleSale} />,
    body: "Never taken cards before? Open a Stripe account through Markii Payments. Stripe checks your identity, takes its processing fee from each payment and sends the rest to your bank.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Work through the checklist and open",
    visual: (
      <ChecklistVisual
        caption={`Example setup checklist · ${exampleCandle.store}`}
        done={["Add products", "Set up payments", "Set up shipping", "Decide on tax"]}
        next="Put the store live"
      />
    ),
    body: "The checklist shows what’s left: where you ship, what you charge for it and how you handle tax. Your store comes with a web address, so you can open before buying a domain.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Help your first shoppers find you",
    visual: (
      <DiscoveryVisual query="Find a soy candle under $30." name={exampleCandle.name} option={exampleCandle.option} priceMinor={exampleCandle.priceMinor} photo={<CandlePhoto thumbnail />} />
    ),
    body: "A new store doesn’t come with visitors. Share the link with people who already like your work. Clear names, photos and descriptions also help search engines and AI assistants understand what you sell.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Ship your first order",
    visual: <ShippingVisual store={exampleCandle.store} priceMinor={exampleCandle.priceMinor} />,
    body: "The order appears in your dashboard and the customer gets a receipt. Pack the candle, buy a label from your carrier and add the tracking number. Markii emails it to the customer.",
    link: "Order management",
    href: "/features#orders",
  },
];

const movingStore: Step[] = [
  {
    title: "Bring your products over",
    visual: <ImportVisual />,
    body: "Paste your Shopify or WooCommerce store URL, or upload a CSV, then review the listings before saving. Photos are copied too, and your old store stays open while you work.",
    link: "Import options",
    href: "/features#selling",
  },
  {
    title: "Check prices and stock",
    visual: <VariantsVisual />,
    body: `Sizes and colors come over with their own prices: ${cherry.title} and ${olive.title} at ${price(cherry.priceMinor)}, ${ink.title} at ${price(ink.priceMinor)}. Most stores don’t publish stock counts, so Markii sets those to zero until you enter yours.`,
    link: "Catalog and inventory",
    href: "/features#selling",
  },
  {
    title: "Rebuild the storefront",
    visual: <LampThemes />,
    body: "The import covers products, not your old design. Start from a theme and arrange the pages, or describe your current look and edit the draft AI makes. Preview everything before you publish.",
    link: "Store builder features",
    href: "/features#storefront",
  },
  {
    title: "Keep your domain and old links",
    visual: <OldLinksVisual />,
    body: "Prove you own your domain, then point it at Markii when the new store is ready. List where each old link should go, one at a time or in a CSV, so saved links keep working.",
    link: "Domains and redirects",
    href: "/features#storefront",
  },
  {
    title: "Connect your payments",
    visual: <PaymentVisual {...lampSale} />,
    body: "Already have a Stripe account? Connect it at no extra charge. If not, open one through Markii Payments. Set your shipping rates and tax again before you switch.",
    link: "See the fee calculation",
    href: "/pricing#sales-fee",
  },
  {
    title: "Make sure shoppers can find you",
    visual: (
      <DiscoveryVisual query="Find a red desk lamp in stock." name={exampleLamp.name} option={cherry.title} priceMinor={cherry.priceMinor} photo={<Lamp finish={cherry.title} thumbnail />} />
    ),
    body: "Check the health page for product details that went missing in the move. Search engines and AI assistants use those details to decide what to show.",
    link: "Shopping agents and search",
    href: "/features#agents",
  },
  {
    title: "Switch over",
    visual: (
      <ChecklistVisual
        caption="Milo Studio’s moving list"
        done={["Check that every photo came across", "Download past orders and customers", "Point the domain at Markii", "Ship open orders from the old store"]}
        next="Close the old store"
      />
    ),
    body: "Point your domain at Markii, and ship anything still open from the old store. The import doesn’t include past orders, customer accounts or subscriptions, so download those first. If any photos couldn’t be copied, the import names the products. Upload those before you close the old store.",
    link: "Order management",
    href: "/features#orders",
  },
];

export default function PhysicalProductsPage() {
  return (
    <SellPage
      type="physical"
      first={{
        title: "Sell products you pack and ship.",
        intro: "Follow Elm Street Candles, an example shop with one product, from an empty dashboard to its first shipped order.",
        cta: "See the steps",
        heading: "From one candle to your first order",
        steps: firstStore,
        preview: <HeroPhoto caption="Elm Street Candles, our example store"><CandleBatchPhoto /></HeroPhoto>,
      }}
      moving={{
        title: "Move a shop that ships.",
        intro: "Already selling online? Follow Milo Studio, an example lighting shop, as it brings over its catalog, keeps its old links working and switches when it’s ready.",
        cta: "See the move",
        heading: "From your old store to your new one",
        steps: movingStore,
        preview: <HeroPhoto caption="The Milo lamp, from our example store"><Lamp finish={cherry.title} /></HeroPhoto>,
      }}
      more={{
        title: "When one product becomes twenty",
        facts: [
          ["Sizes and colors", "Give each option its own price and stock count."],
          ["Stock in more than one place", "Count your studio and your storage unit separately. Shoppers see the total."],
          ["Made to order", "Let an option keep selling at zero. Shoppers see “Available to order”."],
          ["Shipping by region", "Set what each region pays, with a choice of rates such as standard and express."],
          ["Gift wrap and extras", "Offer an add-on beside the product, with its own price and stock."],
          ["Returns", "Refund one item or the whole order. Refunded items go back into your stock count."],
        ],
      }}
      limits={{
        title: "What stays with you",
        facts: [
          ["Packing and postage", "Markii doesn’t print labels or book carriers. Buy postage wherever you like and add the tracking number."],
          ["Delivery prices", "You set what shoppers pay for delivery. Markii doesn’t look up live carrier rates."],
        ],
      }}
      closing="What’s the first thing you’d ship?"
    />
  );
}
