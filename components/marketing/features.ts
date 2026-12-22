import { CodeXml, CreditCard, Download, Package, PanelsTopLeft, Sparkles, Store } from "lucide-react";

// Keep the menu and the page in the same order, with the same deep links.
// Only list features merchants can use today. Anything that needs a developer to
// care about it goes in the last section, so the rest reads in plain words.
export const features = [
  {
    id: "storefront",
    title: "Store builder",
    short: "Store builder",
    icon: PanelsTopLeft,
    summary: "Click anything on the page to change it. Shoppers keep seeing the live version until you publish.",
    items: [
      ["Start from a theme", "Pick a free theme or browse the marketplace, then change the colors, fonts and layout."],
      ["Check every screen size", "See your pages on a phone, tablet and desktop as you work."],
      ["Ask AI for a draft", "Describe the store you want and edit what it makes. Optional, in beta, with monthly limits."],
      ["Go back any time", "Compare your changes before publishing, or restore an earlier design."],
      ["Use your own domain", "Connect your web address and send old links to the right pages."],
      ["Blog, forms and languages", "Schedule posts, collect inquiries and add your translations in up to six more languages."],
    ],
  },
  {
    id: "selling",
    title: "Products and inventory",
    short: "Products",
    icon: Store,
    summary: "Add products one at a time, or bring a whole catalog with you.",
    items: [
      ["Import your products", "Use a Shopify or WooCommerce address, or a CSV file. Photos come too."],
      ["Sizes, colors and stock", "Give each option its own price and stock count, in one location or several."],
      ["Collections", "Group products by hand, or set a rule and let the collection fill itself."],
      ["Extras", "Offer gift wrap or another add-on right in the cart."],
    ],
  },
  {
    id: "digital",
    title: "Downloads and memberships",
    short: "Digital sales",
    icon: Download,
    summary: "Sell files and access alongside physical goods, or on their own.",
    items: [
      ["Instant downloads", "Buyers get a private link after they pay. You set the download limit."],
      ["License keys", "Upload your keys and each buyer receives their own."],
      ["Members-only areas", "Keep products, pages or posts for members. Charge once, monthly or yearly."],
      ["Easy cancellations", "Members can stop renewing themselves and keep access until the paid time ends."],
    ],
  },
  {
    id: "checkout",
    title: "Checkout and payments",
    short: "Checkout",
    icon: CreditCard,
    summary: "Take cards through Stripe, which pays you directly.",
    items: [
      ["Your Stripe account or a new one", "Connect yours at no extra charge, or open one through Markii Payments. Stripe’s fees are separate."],
      ["Shipping rates", "Choose where you ship and what each region pays."],
      ["Tax", "Set your own rates, or connect Stripe Tax to work them out where you’re registered."],
      ["Discounts and reminders", "Create codes, offer free shipping and send one reminder for an abandoned cart."],
    ],
  },
  {
    id: "orders",
    title: "Orders and customers",
    short: "Orders",
    icon: Package,
    summary: "See what’s paid, what needs packing and who bought it.",
    items: [
      ["Ship with any carrier", "Add the tracking number and Markii emails it to your customer."],
      ["Refund an order", "Return all or part of a payment from the order page."],
      ["Know your customers", "Look up past orders and memberships in one place."],
      ["Keep your records", "Filter by date or status and download your orders as a CSV."],
      ["Bring your team", "Add as many people as you need, and choose which stores and tools each one can use."],
      ["Spot problems early", "The health page lists missing product details and checkout issues to fix."],
    ],
  },
  {
    id: "agents",
    title: "AI for you and your shoppers",
    short: "AI",
    icon: Sparkles,
    summary: "Customers can ask an AI assistant to find something in your store, then check the order and pay by card.",
    items: [
      ["Always up to date", "Assistants see the same prices and stock your shoppers do. Change them once."],
      ["Your rules", "You can ask assistants to leave payment to the customer, or turn off AI shopping guides."],
      ["Help for you, too", "Ask the setup assistant what to do next, or have the catalog assistant suggest edits. Nothing in your catalog changes until you approve it. Beta, with monthly limits."],
    ],
  },
  {
    id: "developers",
    title: "For developers",
    short: "Developers",
    icon: CodeXml,
    summary: "Extend a store, or see exactly what an AI agent reads. You can run a store without any of this.",
    items: [
      ["Structured data", "Product pages publish each variant’s price and availability. Stores can also publish llms.txt and agent.md."],
      ["API and MCP", "Connect your tools with a scoped token. Changes land in the audit log, and supported edits can be undone."],
      ["Custom code", "Add CSS, HTML or scripts, or export a Next.js storefront and host it yourself."],
      ["x402 payments (test network)", "Let an agent pay in USDC for products priced in USD. No real money moves yet."],
    ],
  },
] as const;
