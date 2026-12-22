import { CreditCard, Download, Package, PanelsTopLeft, Store, Workflow } from "lucide-react";

// Keep the menu and directory in the same order, with the same deep links.
// Only list features merchants can use today.
export const features = [
  {
    id: "storefront",
    title: "Store builder",
    icon: PanelsTopLeft,
    items: [
      ["Design without code", "Start with a theme or browse the theme marketplace. Add blocks, drag them into order in the layers list and preview phone, tablet and desktop layouts. Save a block to reuse it or make a template for all your product pages."],
      ["Optional AI builder (beta)", "Ask Markii’s brand agent to customize a template or build from scratch. It uses your catalog and photos to draft pages. Ask for changes in chat or edit by hand. You decide when to publish. Monthly usage limits apply."],
      ["Publish on your terms", "Edit a draft while customers shop the live version. Compare changes before publishing, restore an earlier design or copy a design to another store."],
      ["Your domain and content", "Connect a custom domain, redirect old links, schedule blog posts and collect inquiries through forms. Add your own translations in up to six more languages."],
      ["Custom storefronts", "Add CSS, HTML or scripts to your design. Developers can export a Next.js storefront, host it themselves and keep using Markii for the catalog and hosted checkout."],
    ],
  },
  {
    id: "selling",
    title: "Products and inventory",
    icon: Store,
    items: [
      ["Move an existing catalog", "Review a CSV or import listings from a Shopify or WooCommerce URL. Check prices and stock before saving. You can also add products one at a time."],
      ["Variants and stock", "Set a price for each size, color or finish. Track stock by location and decide whether customers can keep ordering a variant after it sells out."],
      ["Collections and extras", "Curate a collection by hand or use rules to keep it current. Offer optional extras like gift wrap or include a required add-on in the cart."],
    ],
  },
  {
    id: "digital",
    title: "Downloads and memberships",
    icon: Download,
    items: [
      ["Digital delivery", "Deliver files through private links after payment. Set download limits or assign license keys from your own supply."],
      ["Members-only access", "Restrict products, pages or posts to a membership tier. Sell access once or offer monthly or yearly subscriptions through Stripe."],
      ["Renewals and cancellations", "Members can cancel renewals from their account and keep access through the paid period. A recurring membership needs its own checkout, separate from one-time purchases."],
    ],
  },
  {
    id: "checkout",
    title: "Checkout and payments",
    icon: CreditCard,
    items: [
      ["Card payments", "Use your own Stripe account without a Markii surcharge, or open one through Markii Payments. Stripe handles processing and payouts. Its fees are separate from your Markii invoice."],
      ["Shipping and tax", "Set your own shipping rates by zone. Use manual tax rates for one-time sales or connect Stripe Tax to calculate tax based on your registrations."],
      ["Discounts and cart reminders", "Offer a percentage off, a fixed discount or free shipping. Turn on one reminder email per abandoned cart for the stores where you want it."],
      ["USDC payments (test network)", "Try x402 checkout, where an AI agent pays on its own, for products priced in USD. It runs on a test network and doesn’t move real money yet."],
    ],
  },
  {
    id: "orders",
    title: "Orders and sales",
    icon: Package,
    items: [
      ["Shipping and refunds", "Check payment and shipping status separately. Arrange shipping outside Markii, then add tracking details, send updates or manage refunds in the dashboard."],
      ["Sales records", "Review paid orders, gross sales, refunds and net sales by currency. Filter orders and download a CSV."],
      ["Customers", "Look up a customer’s order history and membership access. Grant a tier manually or revoke access and stop its subscription."],
    ],
  },
  {
    id: "agents",
    title: "AI and developer tools",
    icon: Workflow,
    items: [
      ["AI shopping agents", "Product pages include structured data for each variant’s price and availability. Turn on agent discovery to publish guides (llms.txt and agent.md) that point shopping tools to your catalog and search."],
      ["Agent checkout", "With card payments on, an AI agent can fill a cart, then send the customer a link to pay or check out for them with their permission. Prefer that customers pay themselves? You can ask agents to leave payment to the customer."],
      ["Store readiness", "Find missing product details and checkout issues in your readiness report. Fixing them helps agents understand your store, but doesn’t guarantee a recommendation."],
      ["Your AI assistants (beta)", "Ask the setup assistant what to do next. Review and approve edits from the catalog agent, or have the brand agent change your design draft while you watch. You decide when to publish. Usage limits apply."],
      ["Staff, API and MCP access", "Give a teammate access to just one store, or connect a developer’s tools with a scoped API token. Review changes in the audit log and undo supported edits."],
    ],
  },
] as const;
