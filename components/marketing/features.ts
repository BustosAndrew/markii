import { Boxes, ChartNoAxesCombined, FlaskConical, PanelsTopLeft, Store, Workflow } from "lucide-react";

// Keep the menu and directory in the same order, with the same deep links.
// `comingSoon` labels an area in both places. Remove it when the area ships.
export const features = [
  {
    id: "storefront",
    title: "Store builder",
    icon: PanelsTopLeft,
    items: [
      ["Design and preview", "Start with a theme, arrange blocks and preview your changes at different screen sizes. Publish when you’re ready or restore a previous version."],
      ["Content and languages", "Publish blog posts, add forms and connect a custom domain. Write translations for up to six additional languages. Markii translates the standard storefront labels."],
      ["Themes and code", "Browse the theme marketplace, add custom CSS or export a Next.js storefront to host yourself."],
    ],
  },
  {
    id: "selling",
    title: "Products and checkout",
    icon: Store,
    items: [
      ["Catalog and inventory", "Import from CSV, Shopify or WooCommerce. Set prices and stock by variant, group products into collections and offer required or optional add-ons."],
      ["Downloads and memberships", "Deliver files through private download links, assign license keys from your own supply and sell one-time or recurring access to members-only content."],
      ["Payments and orders", "Take cards through your own Stripe account, or through Markii Payments if you don’t have one. Set discounts, taxes and shipping rates, then manage orders, tracking and refunds in the dashboard."],
    ],
  },
  {
    id: "channels",
    title: "Channel management",
    icon: Boxes,
    comingSoon: true,
    items: [
      ["Product listings", "We plan to bring channel listings and connection status together so you can see where each product appears and which connections need attention."],
    ],
  },
  {
    id: "agents",
    title: "AI and developer tools",
    icon: Workflow,
    items: [
      ["Shopping agents", "Product pages include structured prices and availability. Agent discovery is on by default and publishes guides to your store. You can also accept USDC through x402 for eligible USD purchases."],
      ["Merchant assistants (beta)", "Ask setup questions, review catalog edits before they’re applied or have the brand agent edit a draft. You decide when to publish. Usage limits apply."],
      ["API and MCP", "Connect developer tools using scoped tokens. Set staff permissions by role and store, and review action history in the audit log."],
    ],
  },
  {
    id: "test-lab",
    title: "Agent Test Lab",
    icon: FlaskConical,
    comingSoon: true,
    items: [
      ["Shopping simulations", "We plan to let you test how an AI shopping agent finds a product, understands its options and gets to checkout."],
    ],
  },
  {
    id: "funnel",
    title: "Conversion analytics",
    icon: ChartNoAxesCombined,
    comingSoon: true,
    items: [
      ["Purchase journey", "We plan to show the steps between discovery and purchase so you can see where shoppers and agents drop off."],
    ],
  },
];
