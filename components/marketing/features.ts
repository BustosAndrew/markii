import { CreditCard, Download, Package, PanelsTopLeft, Store, Workflow } from "lucide-react";

// Keep the menu and directory in the same order, with the same deep links.
// Only list features merchants can use today.
export const features = [
  {
    id: "storefront",
    title: "Store builder",
    icon: PanelsTopLeft,
    items: [
      ["Design and preview", "Choose a theme, arrange blocks and preview your store on different screens. Publish your draft or restore an earlier design."],
      ["Pages and languages", "Connect your domain, publish blog posts and collect form submissions. Add your own translations in up to six more languages."],
      ["Themes and code", "Browse the theme marketplace, add custom CSS or export a Next.js storefront to host yourself."],
    ],
  },
  {
    id: "selling",
    title: "Products and inventory",
    icon: Store,
    items: [
      ["Product listings", "Add products by hand or import from CSV, Shopify or WooCommerce. Group related items into collections."],
      ["Variants and extras", "Set a price and stock level for each size or finish. Offer optional extras like gift wrap or include a required add-on in the cart."],
    ],
  },
  {
    id: "digital",
    title: "Downloads and memberships",
    icon: Download,
    items: [
      ["Digital delivery", "Deliver files through private links after payment. Set download limits or assign license keys from your own supply."],
      ["Members-only access", "Restrict products, pages or posts to a membership tier. Sell access once or offer monthly or yearly subscriptions through Stripe."],
    ],
  },
  {
    id: "checkout",
    title: "Checkout and payments",
    icon: CreditCard,
    items: [
      ["Card payments", "Connect your own Stripe account or open one through Markii Payments. Stripe processes payments and pays you directly."],
      ["Cart and checkout", "Set shipping rates by zone, configure taxes and create discount codes. You can also enable USDC payments through x402 for eligible USD purchases."],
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
      ["Shopping agents", "Product pages include machine-readable prices and availability. Check the readiness report for missing details. These tools don’t guarantee a recommendation."],
      ["Merchant assistants (beta)", "Ask setup questions, approve suggested catalog edits or let the brand agent edit a draft. You decide when to publish. Usage limits apply."],
      ["API and MCP", "Connect tools to your store with scoped tokens. Limit staff access by role and store, and review changes in the audit log."],
    ],
  },
];
