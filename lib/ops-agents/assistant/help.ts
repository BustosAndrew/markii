/**
 * What the assistant knows about Markii itself (§27) — a curated set of help
 * topics, not a model's recollection.
 *
 * **Every sentence here is a factual claim made to a merchant**, so each one
 * is taken from this repository's own decisions and code, never from memory.
 * The assistant is told to answer product questions from these topics and to
 * say so when a question is not covered, rather than fill the gap.
 *
 * Plan prices and fee rates are deliberately **absent**: they live in
 * `lib/plans.ts` alone and reach the assistant through its `get_plans` tool,
 * so a price change cannot leave a stale number in here. Competitor pricing is
 * absent for the same reason the docs give — it changes, and it is only
 * sayable when verified (`docs/COMPETITORS.md`).
 *
 * Pure, so a unit test can check every link names a real dashboard page.
 */

import { MAX_CHAT_DOCUMENTS, MAX_CHAT_DOCUMENT_BYTES, MAX_CHAT_PICTURES, MAX_CSV_BYTES, MAX_FILE_BYTES, MAX_PHOTO_BYTES, MAX_THEME_FILE_BYTES, limitLabel } from "../../upload-limits";

export type HelpTopic = {
  id: string;
  title: string;
  /** One line, listed in the assistant's instructions so it knows which topic to open. */
  summary: string;
  body: string;
  /** Dashboard pages the topic refers to. Each must exist (unit-tested). */
  links: { label: string; href: string }[];
};

export function helpTopics(context: { rootDomain: string }): HelpTopic[] {
  const storeAddress = `{your-store}.${context.rootDomain}`;

  return [
    {
      id: "getting_started",
      title: "Getting started",
      summary: "The order to set up a new store in, and what each step is for.",
      body: `A store can take its first order once it has products, a way to be paid, shipping (only if something ships), a tax decision, and is put live. The setup checklist tracks each of these from your store's real state — nothing is ticked off by hand.

1. Create a store — by describing it to the brand agent, from scratch, or by importing an existing catalog (Shopify, WooCommerce, or a sitemap).
2. Add products.
3. Set up payments — card is on for new stores, and starts working once you connect your own Stripe account or set up Markii Payments.
4. Shipping zones and rates, if you sell anything that ships.
5. Decide on tax — none, your own rates, or Stripe Tax.
6. Put the store live.

Build a store with AI (Websites → Build with AI) does this as one conversation. Name the store and describe the business; it designs a draft you watch take shape, asks about products, pages and delivery, and prepares each for you to approve. When you are happy it prepares publishing the design and opening the store too, and each happens only when you press its button. Choosing how to be paid is done on the Payments page. Tax is yours to set: the agent reminds you when something you are doing makes it matter, and points you to Tax settings.

Recommended after that: fill catalog gaps (the Catalog agent can propose fixes), send email from your own domain, and connect a custom domain. Every account starts with one free month; choose a plan before it ends to keep the storefront running.`,
      links: [
        { label: "Create a store", href: "/dashboard/websites/new" },
        { label: "Add a product", href: "/dashboard/products/new" },
        { label: "Payments", href: "/dashboard/payments" },
      ],
    },
    {
      id: "payments",
      title: "Payments",
      summary: "Card via your own Stripe account or Markii Payments, what Markii takes, and what is not available yet.",
      body: `Stores take card payments, through either kind of Stripe account.

- Card, with your own Stripe account. You connect it; charges are made on it, payouts go straight to you, and your rates and dashboard are Stripe's.
- Card, with Markii Payments, if you have no Stripe account or do not want to use it. Markii opens a Stripe account for you: you verify your details and manage payouts, disputes and tax registrations on the Payments page. Stripe charges its standard fee. You can move to your own account later; earlier orders are still refunded on the account they were paid on.
- Either way, payments settle to your own Stripe account and Markii never holds your funds. Markii's own fee is the same for both: it starts only above your plan's sales threshold and comes out of each card payment, so you receive the rest. Shoppers pay your normal price. Stripe's processing fee is Stripe's. Stripe may ask for verification documents before it enables charges — until it does, card payments are not offered at checkout.
- Other ways to pay, such as Klarna, Cash App, Amazon Pay or Bancontact, appear at checkout beside cards when they are switched on in your Stripe account and suit the currency and amount. Some take the shopper to another page to pay and bring them back to your store.
- x402 (USDC) and PayPal are not available yet. x402 is on hold and cannot be switched on; there is no date for it.

If Stripe turns off your card payments, Markii emails your billing address with what Stripe still needs, and again when they are back on.

If you disconnect Stripe while members have memberships that renew, Markii says how many and asks whether to keep them renewing or end them. Kept, Stripe goes on charging them on your account. Ended, nobody is charged again and each member keeps access until the date they have paid for. If you remove Markii inside Stripe instead, Markii can no longer stop those renewals, so cancel them in Stripe or connect the same account again.

Stripe refuses very small card payments, about 50 US cents or less in most currencies, and the product form warns you about them. A product that costs less can only be bought along with something else.

Markii charges no extra fee for using your own Stripe account, on any plan.

Connecting or changing a payment method moves where money goes, so it needs the owner or an administrator (billing permission) and a fresh MFA code from the last 15 minutes.`,
      links: [{ label: "Payments", href: "/dashboard/payments" }],
    },
    {
      id: "pricing_and_fees",
      title: "Plans and Markii's fee",
      summary: "How plans and the sales-threshold fee work. Exact prices come from get_plans.",
      body: `Every account starts with one free month, with no card taken.

Plans differ by price, number of storefronts, media storage, how much AI use they include, and the sales threshold. Staff seats are unlimited on every plan, and the full commerce feature set, API and MCP access are on every plan. So are the AI agents. Use get_plans for exact prices and numbers — never quote them from memory.

Markii's own fee applies only to sales above your plan's threshold:
- Counted per calendar year: it starts from zero every January 1 (UTC).
- Everything sold counts toward the one threshold: physical goods, downloads and memberships together, across all the account's stores.
- Above it, physical goods and digital goods (downloads and memberships) have different rates. When a month or an order is only partly above the threshold, that part is split between the two by how much of each was sold.
- Charged only on the slice above the threshold, not on everything.
- Taken out of each card payment, so your payout arrives with it already off. The shopper pays your normal price. The order's timeline shows the fee and how it was worked out, and refunding an order, or losing a customer's dispute, returns the same share of the fee.
- The threshold is in US dollars for everyone. A sale in another currency is converted to dollars at the European Central Bank's latest daily rate, once, and any fee comes out in the currency the shopper paid. Changing the account's currency (Settings → Account, owners and administrators) changes nothing about it: it is what new products are priced in, and products already there keep their currency and price.
- A few currencies have no published rate there, such as the UAE dirham. Sales in those are not counted and carry no fee, and the Billing page says how many there were.

Enterprise is a plan by agreement: price, threshold, rates and number of stores are set for one merchant, and it is billed monthly. Enterprise merchants can choose to pay the sales fee on their monthly Markii invoice instead of from each sale. There is no published price — contact Markii to arrange it. Once terms are agreed it appears on the Billing page to confirm.

Markii can give an account a plan at no charge. The Billing page then says "No charge", nothing can be bought or cancelled there, and no sales fee is taken. To change it, contact Markii.

The Billing page has a Receipts tab with a receipt for each payment for your plan; on Enterprise it is an Invoices tab. If a plan payment fails, the page shows a Pay now link, which is also where you approve the payment if your bank asks you to.

The fee is the same whether you use your own Stripe account or Markii Payments, and nothing is added for bringing your own. Processor fees (Stripe's) are separate and never marked up.`,
      links: [{ label: "Billing", href: "/dashboard/billing" }],
    },
    {
      id: "trial_and_billing",
      title: "The free month, billing, and failed payments",
      summary: "What happens when the free month ends, and what a failing card holds.",
      body: `When the free month ends without a plan, the storefront stops — shoppers are told it is unavailable, never why — and changes are on hold. Reading your data is never blocked, and billing stays open so you can choose a plan. You can still revoke an API token or a storefront key. Everything returns the moment you subscribe. Reminder emails go out in the last three days.

If a renewal payment fails, nothing stops at once. Creating storefronts and API tokens is held from day 7, changes from day 14, and the storefront from day 30. Updating your card lets Stripe retry, and everything is reinstated as soon as it is paid.

With Markii Payments, the account screens for payouts, disputes and bank details stay open during either hold. You can also still export a store.

A store that is halted also stops membership renewals (paused, never cancelled) and digital downloads.

Payments to Markii are not refunded, except when someone was charged by mistake, charged twice or the wrong amount, or the law says they are owed it. To ask, email support@markii.shop. Markii's Terms of Service, Privacy Policy and Refund Policy are linked at the bottom of markii.shop, at /terms, /privacy and /refunds.`,
      links: [{ label: "Billing", href: "/dashboard/billing" }],
    },
    {
      id: "closing_account",
      title: "Closing your account",
      summary: "What closing does, how long it can be undone, and what is deleted.",
      body: `The account's owner can close it at the bottom of Settings → Account, with a fresh two-factor code. Nobody else can, and support does not need to be asked.

Closing takes every store offline at once and pauses the memberships customers pay for. The Markii plan stops renewing and ends with the period already paid for, which is not refunded. For 30 days nothing is deleted: everything can still be read and exported, and the owner can reopen the account from the same place. The stores then come back as they were, but the plan still ends unless it is kept on the Billing page.

After 30 days everything is deleted for good: stores, products, orders, customers, files and sign-ins. Customers' memberships are cancelled. Markii keeps only its own records of sales amounts and fees, and themes other merchants bought from you. Your own Stripe account is not affected. With Markii Payments, make sure your balance is paid out before the 30 days end.

To take one store offline and keep everything, pause it on the Websites page instead.`,
      links: [{ label: "Account settings", href: "/dashboard/settings/account" }],
    },
    {
      id: "shipping",
      title: "Shipping",
      summary: "Zones, rates, and why an empty zone refuses checkout.",
      body: `Shipping is a set of zones, each with one or more rates the shopper chooses from.

- A zone lists countries, optionally narrowed to provinces or states. A zone with no countries is the catch-all for everywhere else. The most specific matching zone wins.
- A zone with no rates refuses checkout to its destinations — it looks configured but quotes nothing.
- Each rate is in one currency, and only orders in that currency are offered it. If a store sells in more than one currency, add a rate for each: without one, those orders cannot be paid for.
- If you sell goods that ship and have no zones, checkout is refused rather than quoting zero postage, which would leave you paying for it.
- Each product says whether it is shipped to the customer or there is nothing to ship, under Delivery on its page, with its weight. With variants, each one has its own Shipped box and weight.
- For anything shipped, the shopper gives a name and address and picks a rate, and cannot pay without them. A product where nobody has chosen sells with no delivery charge, and the Health page lists it.
- States can be written as a code or a name: CA and California are the same.

Markii does not buy labels or handle fulfillment logistics; you mark orders fulfilled yourself.`,
      links: [{ label: "Shipping settings", href: "/dashboard/settings/shipping" }],
    },
    {
      id: "tax",
      title: "Tax",
      summary: "None, manual rates, or Stripe Tax — and the zero-registrations trap.",
      body: `You are the seller of record, so what tax you owe depends on where you are registered. Markii cannot give tax advice — an accountant can.

Three options per store:
- None. No tax is charged.
- Manual rates. One rate per country or province; the most specific match wins. The same rate applies to everything you tax. A rate can have up to four decimals, such as 8.875%.
- Stripe Tax. Calculated on your own connected Stripe account, which Stripe bills per calculation. It only collects where you have added registrations in Stripe — with none, it calculates zero everywhere and the store looks configured while collecting nothing. Each sale and refund is added to your Stripe Tax report. If one does not get there, Markii keeps trying for 90 days, and emails your billing address after a day.

To sell something untaxed, untick Charge tax on this product on its page. If the product has options, untick Taxable on each variant instead. That works with both manual rates and Stripe Tax. With manual rates, delivery is taxed in proportion to how much of the order is taxable, so an order with nothing taxable in it has no tax at all.

Prices can be entered tax-inclusive or tax-exclusive. A recurring membership cannot be sold on a store using manual rates, unless it is marked as not taxed.`,
      links: [{ label: "Tax settings", href: "/dashboard/settings/tax" }],
    },
    {
      id: "domains",
      title: "Your store's address and custom domains",
      summary: "The built-in address, connecting your own domain, and DNS verification.",
      body: `Every live store has its own address at ${storeAddress}. It can be up to 63 letters, numbers and dashes. Names that read as Markii's own, such as support or billing, cannot be used.

To use your own domain:
1. Add it in domain settings.
2. Publish the TXT record shown, at _markii-verify.{your-domain}. This proves you own it.
3. Point the domain at Markii with the CNAME or A record shown.

Verification is what makes Markii serve the domain; pointing is reported separately and can take time to propagate. Once verified, a later DNS hiccup does not take the store offline. Markii checks every day that the domain still opens the store, and emails you if it has not for two days.

If another Markii store already uses the domain, you can still add it. Once your TXT record is found, the domain moves to your store, and the other store is disconnected from it and its owner emailed.`,
      links: [{ label: "Domains", href: "/dashboard/settings/domains" }],
    },
    {
      id: "google_shopping",
      title: "Listing products on Google, Microsoft, Facebook, Instagram and ChatGPT",
      summary: "Google Merchant Center, the product files for other shopping sites, and what is sent.",
      body: `The Channels page shows every place your products can be found or bought, and whether each one works now for each store.

Google: on the Integrations page you can connect your own Google Merchant Center account and send it the products from all your live stores. It needs your Merchant ID, a service account key from Google Cloud, the country you sell in, and the email of a Google account for Google's one-time registration.

Press Sync products once to send them. After that Markii sends them again every day, so a price or stock change reaches Google within about a day; press it again to send a change sooner. If the daily sync stops, the Integrations page says why. A product you delete or switch off leaves Google within 14 days. Google reviews products before showing them, and their status is in Merchant Center.

Each store's products go in that store's own language and currency. A product that comes in options, such as sizes and colors, is listed once per option, each with its own price, stock and barcode and the product's photos. Products with no photo or no price, members-only products and renewing memberships are left out, and the page says how many.

Microsoft, Facebook and Instagram, and ChatGPT: turn the site on for a store on the Channels page, copy the address it gives you, and paste it into that site's own account (Microsoft Merchant Center, Meta Commerce Manager, or OpenAI's merchant portal). The site then downloads your products from that address on the schedule you pick there. Channels shows when it was last downloaded. Turn it off and the address stops working. The same products are left out as for Google.

ChatGPT's file is only for stores OpenAI has accepted; apply at chatgpt.com/merchants. OpenAI decides, and for now its shopping is for people in the US. It also needs a brand on every product. ChatGPT can still find a store by searching the web without any of this.

Shopping sites match products by brand and barcode, so fill in Brand, Barcode number and Condition on each product, and a barcode on each variant. The price sent includes any required add-on, as shoppers pay it. While something is on sale, both its regular price and its sale price are sent.`,
      links: [
        { label: "Channels", href: "/dashboard/channels" },
        { label: "Integrations", href: "/dashboard/integrations" },
      ],
    },
    {
      id: "email",
      title: "Customer email",
      summary: "Order emails, low stock emails, sending from your own domain, customer replies, sending limits, abandoned carts.",
      body: `Order confirmations, shipping and refund notices, and digital deliveries are sent automatically.

If a receipt or download email cannot be sent, Markii tries again for three days, and emails your billing address if it is still not sent after four hours.

If a customer's mail server sends an order email back, usually because the address was typed wrong, the order's timeline says so and Markii emails your billing address within about an hour, once for each order and address. Correct the address on the order, then send the emails again from there.

Until you verify a domain of your own, they go from your store's own address (accounts@${storeAddress}), under your store's name. Verifying your domain — publishing the DNS records shown in email settings — makes them come from you. If those records later go missing, emails go from your store's own address again until they are back, and we email you.

When a customer replies to an order email, the reply goes to the address under Email for customer replies on the store's Websites page, and customers see that address. If it is empty, replies go to your organization's billing email, which customers can then see. Once you send from your own domain, they go to the reply address set for that domain, or to the address the email came from.

New accounts have a daily sending limit while they build a track record: 100 a day during the free month, 1,000 a day for a paying account's first 30 days.

You get an email for each new order. It goes to your organization's billing email unless you choose people from your team under Who gets these emails on the store's Websites page: up to 5, for each store separately. They must have accepted their invitation and be able to open that store. They get the emails about new orders, low stock, bank payments and order emails that did not reach a customer. Emails about disputes, refunds, failed renewals and your Markii plan always go to the billing email, which an owner or administrator can change on the Billing page. Each store has a New order emails switch on its Websites page.

The same people get a low stock email when something runs low or sells out. Markii checks once an hour and tells you once per drop, and again only after you restock. Low means 5 or fewer left unless you change it under Low stock emails on the store's Websites page, where you can also turn it off; 0 means only when something sells out. The number is per store, not per product. Products whose stock you do not count are left out.

Abandoned-cart reminders are off by default and switched on per store — one reminder per cart, sent once the cart has been left for an hour. Nobody gets one if they bought from the store in the last day, are paying for the cart, or were already reminded that day. Each reminder has a link that stops them for that shopper at that store; receipts and other order emails still arrive. A shopper can come back to a cart for 14 days. After that Markii deletes it, with any email and address in it, once the days chosen under Delete abandoned carts on the store's Websites page have passed: 30 unless changed, 7 at the least, and at the most what the plan allows. Moving to a plan that allows less deletes older carts that night. Carts that became orders are not affected. Marketing campaigns and newsletters are not offered; use a dedicated email marketing service for those.`,
      links: [
        { label: "Email settings", href: "/dashboard/settings/email" },
        { label: "Billing", href: "/dashboard/billing" },
      ],
    },
    {
      id: "products_and_catalog",
      title: "Products, variants, collections and importing",
      summary: "Adding products, variants and stock, collections, categories, and imports.",
      body: `Products can have options and variants (size, colour), each with its own price, SKU, barcode and stock. Stock is tracked per location as a ledger, so every change has a reason and can be reversed. Once a product has variants, its stock is the variants' added together — change it in each variant's Adjust stock, not on the product. Every store opens with one stock location called Main, which is its default: stock goes there unless another is picked. Stock locations, on the store's Websites page, adds more, renames them, makes another the default, or removes one; a location that still has stock asks where to move it first, and the default cannot be removed. With more than one, Move stock on the product moves units of a variant between them. An order takes its stock from the default if it has enough, or else from another location that does, or from several if none has all of it. A refund or cancellation that restocks puts each unit back where it came from, or in the default if that location has been removed. Removing an option value takes its variants off sale; past orders keep them, and putting the value back brings back their price, SKU and stock. Adding a new option puts the existing variants at its first value. If every option is removed, the product is sold as one item again, at the lowest price its variants had and with their stock added together, so check both. A variant set to keep selling at zero stays buyable and shows as "Available to order" in the store; automated collections with a stock rule, the catalog list and its In stock filter all use the same numbers the store shows.

Counting stock is a choice, made on the product with Keep count of stock. Untick it and the product never sells out and says nothing about stock; its variants, if it has any, never run out either. While it is counted, Show shoppers how many are left decides whether the store displays the number. With that off, shoppers see only when it is sold out, or how many are left if they ask for more than you have. In an automated collection's stock rule, a product that is not counted is treated as having plenty.

A product can sell other products from the same store as add-ons, set on the product itself. An add-on has to be priced in the same currency as the product, because the two are paid for together, a payment is in one currency, and Markii does not convert prices. Otherwise the product cannot be saved, or sold with a required add-on. A required add-on is charged with every unit and shown on the product page beside Add to cart; an optional one is a checkbox there, charged only when the shopper ticks it, and the shopper can tick or untick it again in the cart until they open payment, which fixes the total (Change cart goes back). A members-only product is never offered as an optional add-on; as a required one, it stops shoppers without that membership from checking out. What an add-on delivers (a download, a licence key, a membership) arrives with the order and is withdrawn when the item it was bought with is refunded. An add-on has its own stock: a sold-out optional one is not offered, and a sold-out required one stops the item from being bought. A membership that renews automatically is never sold as an add-on. When an add-on comes in options such as sizes, the shopper picks one on the product page or in the cart, and pays that option's price; its own stock is counted. Checkout waits until one is picked.

Duplicating a product copies its photos, options, variants, stock, attached files and membership settings. The copy is off sale until you switch it on. SKUs, barcodes, licence keys, translations and hand-picked collections are not copied, and a copy in another store also leaves out what belongs to the first store. Duplicating a category copies its products too: the new category is hidden and every product in it is off sale, so switch each on when it is ready.

Brand, Barcode number and Condition on a product are what shopping sites match it by. All are optional, and Condition is New unless you change it. If you make the product yourself, your store's name is the brand. A barcode number has 8, 12, 13 or 14 digits and is checked when you save.

To show a sale, lower the price and put the old one in Regular price, on the product or on each variant. Shoppers see it crossed out beside the new price. It is ignored unless it is higher than the price. Sales have no start or end date, so change the price back when one is over.

Categories organise a store's catalog; collections are curated (manual) or rule-based groups that appear on the storefront once published. Show products by, on the collection, sets their order: the order you picked them in, best selling, newest, or price. Best selling counts units sold in all, less refunds; memberships that renew are not counted.

Product photos can be PNG, JPG or WebP, up to ${limitLabel(MAX_PHOTO_BYTES)} each. They do not count against the plan's storage allowance.

You can import a catalog from a CSV file (up to ${limitLabel(MAX_CSV_BYTES)}), a Shopify or WooCommerce store, or a site's product pages — when creating a store or from the Catalog page. What an import brings across:
- Shopify products keep all their variants (sizes, colours) with their own prices and SKUs. Option combinations the original store never sold are created too, with no stock.
- WooCommerce products keep their variations too, up to 500 variations per import. A product whose variations cannot all be read — or that uses WooCommerce's "any" option value — comes in as the base product, and the import names it.
- Stock counts usually are not published by the source store, so those products come in at 0 and cannot be bought until you set the real quantity or attach the file they deliver. The import tells you which ones.
- Brand, barcode, condition and regular price come too when the source has them. A Shopify store's vendor becomes the brand. A barcode that is not a real barcode number is left out, and the import names the product. Barcodes are read for up to 500 Shopify products per import.
- Product photos are copied to Markii, so they keep working after the old store closes. A photo that cannot be copied (over ${limitLabel(MAX_PHOTO_BYTES)}, or not a PNG, JPG or WebP) keeps loading from the old store, and the import names the product so you can upload it yourself.
- Prices keep the source store's currency, including currencies without decimal places such as yen. A price more precise than its currency allows, or one that could be read two ways (50.000 could be fifty or fifty thousand), is not guessed; that product is listed as not imported.
- Up to 1,000 products per store import; for more, use a CSV export.
- Running the same store import again skips products it already brought in, even if they were renamed at the source.
- Each imported product records where it came from: the platform, its page there, and when it was imported.

The Catalog agent can add products (with sizes, colours and pictures you give it, or from a document such as a price list), collections and categories, and can review your catalog and propose fixes — descriptions, prices, stock. You approve each one before it is saved.`,
      links: [
        { label: "Catalog", href: "/dashboard/catalog" },
        { label: "Add a product", href: "/dashboard/products/new" },
        { label: "Collections", href: "/dashboard/collections/new" },
      ],
    },
    {
      id: "digital_products",
      title: "Digital products",
      summary: "Selling downloads and licence keys.",
      body: `Attach files or licence keys to a product and it becomes digital: buyers get a download link by email after paying, and nothing ships. The link opens a page on your store with a Download button. Only pressing the button counts toward a download limit.

A download does not need a stock count. When you attach a file to a product whose stock was never set and that has never sold, Markii stops counting its stock, so it can be bought straight away. To sell a limited number, tick Keep count of stock on the product and enter it. A product that already has a stock number, or licence keys, keeps its count when you attach a file.

Each file can be up to ${limitLabel(MAX_FILE_BYTES)}. All your files together count against your plan's storage allowance, shown on the Digital delivery page; an upload that would go over it is refused, and files already stored keep working. Larger files take a while to send, so keep the page open until the upload finishes. Markii does not stream video: host it on YouTube, Vimeo or similar and add it to a page.

Files are stored privately and each download link is signed, limited, and throttled, so download limits mean something. You can reissue or revoke a buyer's access from the order. A refund revokes access too.

To send out a newer version of a file, use Replace beside it on the Digital delivery page. Everyone who already bought it gets the new version from the link they have; Markii does not email them, and their download limits stay as they were. The new file is uploaded before the old one goes, so your storage needs room for both for a moment. Deleting a file instead ends those buyers' access for good, though each order keeps the record of what was bought and downloaded.

Shoppers with an account on your store can also find their downloads and licence keys there, on the order's page, after typing their password. The same account page lists their orders with tracking, and lets them reset a forgotten password. An order bought as a guest shows up once they sign up with the same email and confirm it.

Licence keys are loaded on the product's page, under Licence keys, one per line. They are keys your own system issued — Markii never generates them. Each unit sold takes one. Keys cannot be removed once added.

If a product runs out of keys it still sells. The customer's receipt says their key will follow, and the order shows what it is owed. Add more keys and Markii gives them to waiting orders first, oldest first, and emails those customers. If you send a key yourself, open the order and choose I sent them myself, so Markii does not send another.

A refund takes back one key for each unit refunded. When the customer keeps some, the refund form lets you tick which to take back; otherwise Markii takes the last ones given out. A key taken back is not sold again, because the customer has seen it, and Markii cannot switch it off: do that in your own software. Then choose Sell again on the order if you want to put it back on sale. A download is taken away only once every copy of it is refunded.`,
      links: [{ label: "Digital delivery", href: "/dashboard/delivery" }],
    },
    {
      id: "memberships",
      title: "Memberships",
      summary: "Gating products, blog posts and pages behind tiers, and recurring memberships.",
      body: `Membership tiers gate products, blog posts and website pages. Buying a product that grants a tier gives the shopper that membership, for as many periods as they buy; a refund takes back the unused time that order added, and ends the membership if nothing else is left. A shopper who buys one without signing in gets it too: it waits for the email address they paid with, and works once they sign in to your store with that address or create an account with it. Its time runs from the purchase, and the receipt explains this. Revoking a membership, or deleting its tier, customer or store, also cancels a recurring one so the shopper is not charged again; payments already made are not refunded automatically.

A members-only post or page shows everyone else its title, cover and your excerpt, with links to the products that grant the tier — never its content. Give a members-only post an excerpt, because it is all non-members see. A page's access is set under Who can read this on the Pages tab of the design editor and goes live when you publish; a post's is set on the post under Who can read this and is live when saved. A tier that still gates a post or page cannot be deleted.

A new membership product has no stock count unless you give it one: tick Keep count of stock on the product to sell a limited number of places.

A membership product can renew monthly or yearly. Renewals are a subscription on your Stripe account, so the shopper pays you directly; shoppers must sign in to buy one, and can cancel their own renewal (access runs to the end of what they paid for). Recurring memberships require Stripe Tax on the store. Changing the price or how often it renews applies to new members only: those who already renew keep what they joined at. A discount applies to a renewing membership only if you allow it, under On memberships that renew on the discount: the first payment only, or every payment. Members keep the discount they joined with, even after it ends or is deleted. A discount on every payment cannot cover the whole price.

New members of a renewing membership are emailed what they paid, what the next payment is and when, and how to cancel. If they paid less for the first payment, they are emailed again a week before the full price is charged, and that first full charge says TRIAL OVER after your store's name on their card statement. The name is the one set in your Stripe account. If your business is in Japan, cards from Japan are sent the words in Japanese too, as long as your Japanese name is set in Stripe. If either email cannot be sent, you are told at your billing email.

To offer a free first month (or year), create a discount of 100% set to First payment only. With a code, only people who type it get it; without one, every new member does. The shopper's card is saved when they join, nothing is charged, and the full price is charged from the second period on unless they cancel first. Each person can start free once with the same discount. A week before that first charge they are emailed the amount, the date and a link to cancel.

If a renewal payment fails, the member is emailed a link to pay with the same card or another one, and you are emailed too, at your billing email. The customer's page shows that the payment is still owed. They keep access for the tier's grace period after what they last paid for: 3 days unless you change it, from 0 to 30, under Edit on the tier in Memberships. It ends sooner if they cancel or Stripe gives up on the payment. Access comes back when they pay. How often Stripe tries the card again, and when it gives up, is set in your own Stripe account.`,
      links: [{ label: "Memberships", href: "/dashboard/memberships" }],
    },
    {
      id: "orders_and_refunds",
      title: "Orders, fulfillment and refunds",
      summary: "Order numbers, bank payments, fulfilling, cancelling and refunding orders, per payment method, and exporting orders and customers.",
      body: `Orders are where you fulfil, cancel, add notes, resend the confirmation, and refund.

Only what ships needs fulfilling. An order of downloads, licence keys or memberships reads No shipping, and so does one refunded before anything was sent.

Each shipment on an order can be corrected with Edit: tracking number, carrier, tracking link, note, or marking it delivered. You choose whether to email the customer the new details. If a shipment was entered by mistake or never went out, use Cancel shipment: its items go back to waiting to be shipped, and the customer is not emailed. To change which items went out, cancel it and record it again.

If a customer typed their email or delivery address wrong, correct it on the order with Change email or Change address. With a new email you can send the receipt, download links and licence keys again, and a guest's membership moves to it; if it cannot, the order's timeline says why. The delivery address can be changed while something is still to be sent. The tax and delivery already charged stay the same, and the customer is not emailed about it. Download links sent to the old address keep working unless you revoke them on the order.

An order shows the delivery address and the delivery option the shopper chose. Both are in the new-order email and the orders export too. The option is not known for orders placed before this was added.

Each store numbers its own orders, starting at 1001. Orders placed before that began on December 28, 2026 keep the number they had, and the store carries on from its highest one. Two of your stores can have an order with the same number.

Some customers pay from a bank account, and the money can take a few days to arrive. Until then there is no order: the payment is listed under Payments on their way at the top of the Orders page, and the items are kept for that customer. Do not send anything yet. When the money arrives the order is made and everyone gets the usual emails. If the bank does not pay, the items go back on sale and Markii emails you and the customer, who can open their cart and pay again.

An order with nothing to pay, because a code covered the whole price or the items are free, is placed without a card, and works before card payments are set up. The customer has to give an email address. There is nothing to refund on one; cancel it instead, which takes back any downloads, licence keys and membership it gave and returns items not yet sent to stock.

A fixed amount off, or a minimum order, is in one currency, and the discount works only on orders in that currency. A percentage or free delivery with no minimum works in any.

A discount can have a total usage limit and a limit on uses per customer. A checkout someone has open counts toward the total limit for 15 minutes, so when only the last uses are left, the next customer is asked to try again in a few minutes. A customer is recognised by their account or their email address, guests included, so someone using a different address counts as someone new. If their address shows they have used it already, checkout tells them and shows the new total before they pay.

Refunding an item returns what was paid for it, with its own discount and tax: a code for one product comes off that product only.

Card refunds are made by Stripe, out of your own Stripe balance. If you tick the box to email the customer, the email says whether the money went back to their card or came from you directly. Old x402 (USDC) orders cannot be refunded through Markii.

If a customer disputes a card payment with their bank, it appears on the order and under Orders, Disputes (/dashboard/orders/disputes), with the reason and the date to reply by, and Markii emails your billing address. Disputed membership payments are listed there too. Not replying in time loses the money. You cannot refund an order while a chargeback on it is open.

To reply, open the dispute. Markii says what the bank looks for with that reason and fills in what your store recorded: what was bought, the address, tracking numbers, downloads and the emails sent. Check it, add your own words and files (PDF, JPG or PNG, up to 4 MB together), and save a draft or send it. You can only send once, and nothing can be changed afterwards. Sending asks for a fresh MFA code. Stripe may charge a fee for replying, which it gives back if you win. Appeals, and a few disputes the card network charges a large fee to answer, can only be answered in Stripe. Nobody can say who will win.

Chargeback Assist is a paid add-on: Markii emails your billing address 3 days and 1 day before a deadline if you have not replied, and Orders, Disputes shows how your disputes from the last 12 months ended, by reason and with or without a reply. Scale and Enterprise include it. On other plans you add it on the Billing page, which shows the price. Your card is charged at once for the days left until your plan renews, and after that it is billed with your plan. Removing it stops it at once, and the unused days come off your next plan payment. Seeing disputes and replying to them is free on every plan.

If you refund a card payment in Stripe instead of here, Markii emails your billing address and notes it on the order. Record it on the order as a manual refund, which sends no more money: until then your sales totals, stock and the customer's downloads stay as they were. Markii also emails you if a refund does not reach the customer.

Refunds and other actions that move money ask for a fresh MFA code.

Sales totals are shown per currency, after refunds. Old x402 orders are left out, because they were paid on a test network and no real money arrived. Membership renewals are not orders, so they are not in them either.

Orders and customers can each be exported as a CSV from their pages, with the filters on screen, up to 10,000 at a time. The customer list can be exported by owners and administrators only and asks for a fresh MFA code. It has no private notes or addresses.

Everyone who orders is under Customers, whether or not they signed in. For someone who bought without signing in, the record has only their email address, and their orders are found by it.

A customer's saved addresses can be added, edited or removed on their page under Customers. Past orders keep the address they were sent to; to change where an order goes, open the order.

To erase someone who asks for it, open them under Customers and choose Delete customer. If they never signed in, you can also open one of their orders and choose Erase this customer's details. Both remove their email, name, phone and address from your store: their record, past orders, carts, checkouts, downloads and the email log. Memberships end, and recurring ones are cancelled. It cannot be undone. The orders stay with their items, amounts, dates, country and state, and can still be refunded, but the customer gets no email about it. Tick the box to keep the details on past orders if your country requires them on sales records. The details have to stay on the orders while something is still to be sent, licence keys are owed or a dispute is open. Not removed: what you typed in notes yourself, apart from their email address; contact form messages, which you delete on the form's own page; their sign-in, which other stores may use; and what your Stripe account holds.`,
      links: [
        { label: "Orders", href: "/dashboard/orders" },
        { label: "Customers", href: "/dashboard/customers" },
      ],
    },
    {
      id: "agent_discovery",
      title: "How AI shopping agents see your store",
      summary: "llms.txt, agent.md, structured data, search, the readiness score, and trying it in the Test Lab.",
      body: `Every storefront is built to be read by AI shopping agents as well as people: plain HTML with structured product data (JSON-LD), a sitemap, a search endpoint, and two documents written for agents — llms.txt and agent.md. Agent discovery can be switched off per store.

With card payments on, agent.md also tells agents how to buy: fill a cart through the store's API, then use its checkout page, where payment is by card in the product's own currency. An agent can send the customer the link to pay, or complete the page itself if the customer authorised it. To ask agents to leave payment to the customer, turn off "AI agents can pay by card" on the store's page under Websites. That is a request agents are expected to follow, not a block: an agent using a browser cannot always be told from a person.

The readiness score on the Health page checks your store and catalog against fixed rules — missing descriptions, brands, images, prices, shipping and payment setup — and tells you what each finding affects. It describes rules a store passes or fails; it does not predict search ranking, recommendations or sales.

The Test Lab lets you try it. Type what a shopper might ask, choose who is shopping and a Claude model, and it shops in your store as an AI assistant would, seeing only what your store publishes. It says what it would recommend and why, what it passed over, and what your store does not say, with links to the product or page where you can fix it. It works on a store that is not live yet. The answer is one model's on that day and can differ next time; it does not predict what ChatGPT or Google will say. Save a question to ask it again after a change, up to 50 per store. Results are kept for 13 months.`,
      links: [
        { label: "Health", href: "/dashboard/health" },
        { label: "Test Lab", href: "/dashboard/test-lab" },
        { label: "Channels", href: "/dashboard/channels" },
      ],
    },
    {
      id: "analytics",
      title: "Analytics: visits, sales and searches",
      summary: "What the Analytics page counts, where shoppers come from, and why some of it is not known.",
      body: `The Analytics page shows, for all your stores or one, how many product pages people opened, how many carts were started, how many reached checkout and how many became orders. Below that: where shoppers came from, your most viewed products, and what people typed into your store's search, including searches that found nothing. Sources and searches can be downloaded as a file. Page views, further down, also lists visits from AI assistants and search engines Markii recognises.

Markii uses no tracking cookies on your store and does not follow a shopper from page to page. So where a shopper came from is known only if they start their cart on the page they arrived at; the other orders are listed as "Not known". Adding ?utm_source=newsletter to the links in your emails helps.

Sales are after refunds and shown separately for each currency. Carts, checkouts and searches are counted from the day Markii added this, so earlier days are not there. Everything on the page is kept for 13 months. Search counts hold only the words, never who searched, and leave out anything that looks like an email address or a phone number.

Markii cannot tell you how often an AI assistant showed or recommended your product, because assistants do not report it.`,
      links: [{ label: "Analytics", href: "/dashboard/analytics" }],
    },
    {
      id: "site_design",
      title: "Designing your storefront",
      summary: "The design editor, live preview, publishing and version history.",
      body: `Each store has a design editor: Websites → choose a store → Edit design. On the left are the page's layers, the blocks you can add, your pages and the theme; in the middle is a live preview of your actual storefront; on the right you edit whatever you select. Click anything in the preview to select it.

- You can work on the page itself in the preview. Click an element to select it and its properties open on the right. Drag it to move it: a line shows where it will land, and it only goes where that kind of block fits, so it cannot be placed freely anywhere. Double-click a heading or button to change its words. Drag a block from the Add tab onto the page to add it there. The small toolbar on the selected element also selects what it is inside, duplicates it or deletes it. While Edit is on, links do not open; choose Browse above the preview to use the page as a shopper does.
- To have the agent change one element, click it: its name appears over the message box in the Agent tab, and your message is about that element. The ✕ beside it goes back to the whole page. To ask about one property, point at it on the right and choose the Ask AI star, then type what you want and press Enter.

- Pages are built from blocks — sections, headings, text, images, buttons, FAQs, testimonials, video, and product grids that always show your current prices and stock. Ready-made sections (a hero, image with text, an FAQ) add several at once.
- The theme panel sets the base theme, colours, fonts, corner radius and content width. It warns when text would be hard to read against its background.
- Everything you change is a draft. Shoppers see nothing until you press Publish, which publishes every page and the theme together. Problems that would break the page — an image with no picture chosen, a product that no longer exists — stop publishing until fixed; accessibility issues such as missing alt text are shown as warnings.
- Every change can be undone. History lists each published version, and any of them can be copied back into your draft.
- New pages live at /pages/your-page once published. Until a store's home page is first published from the editor, it keeps its original layout.
- The editor's Agent tab is the brand agent: describe the look or change you want and it edits your draft while you watch the preview. While it works you can't edit — press Stop to take over. It sees any changes you make between messages, its edits can be undone like yours, and nothing is published until you say so. It looks at the page on a computer and a phone to check its work. Add up to ${MAX_CHAT_PICTURES} pictures to a message (PNG, JPG or WebP, up to ${limitLabel(MAX_PHOTO_BYTES)} each) and it can use them in the design; it can also find pictures the store already has. It cannot make or edit pictures. You can add documents too, such as a brand guide, a menu or a price list. It can also prepare products, collections, blog posts, forms and delivery zones, and publishing or opening the store: each appears as a card, and nothing happens until you approve it. If the draft changes after a publish card was made, that card is cancelled and you can ask for a new one.
- The Pages tab also lists templates and the parts on every page. Customize the product page or collection page template to change how every product or collection looks; customize the header, footer or an announcement bar to change them on every page at once. A menu that runs down, as in a footer, shows its name as a title above its links; its settings can hide the title. Blocks in a template can show each product's own name, price, images and description (the Data section of a selected block), and any block can be set to show only when, say, a product is in stock. Reset puts the built-in layout back at the next publish.
- Each page has search settings in the Pages tab: a title and description for search results (the description is also how AI agents see the page summarised in llms.txt), a share image for link previews, and "Hide from search engines and AI agents", which keeps the page out of search results, the sitemap and the documents agents read. Published pages appear in llms.txt and their full text in llms-full.txt, so agents can answer questions about your shipping or returns from your own words.
- For things the blocks cannot do, the Theme tab has Custom CSS for the whole store, any block can be given your own class names (Custom classes in the inspector), and the Add tab's Advanced section has a Custom HTML block. HTML is cleaned when saved — scripts, iframes, forms and similar are removed. Only a person can write custom CSS or HTML; the brand agent can use your classes but cannot write code. Custom code is never shown on the cart or account pages. Custom scripts — analytics tags, ad pixels, site-verification tags — go in the Theme tab's Custom scripts field: only an owner, administrator or developer can save them, saving asks for their authenticator code, and they run on every storefront page once published, except the cart and account. They never run in the design preview. A script cannot go inside a Custom HTML block.
- The size buttons at the top of the editor (Phone, Large phone, Tablet, Desktop) show your draft as each device would, drawn smaller when it does not fit. Larger preview hides the tools either side to give it more room. The size chosen is also the one your style changes apply to: changes made at Phone apply to every screen, and each larger size can override them; the inspector shows what an unset style inherits.
- In the Layers tab you can select several blocks (Shift or Ctrl/Cmd), move them together (drag, or Alt + arrow keys), and copy, cut, paste or duplicate with the usual shortcuts — including pasting onto another page. To reuse a block, select it and use "Save as a reusable block" in the inspector; it then appears under Add → Saved blocks for every page of that store.
- The Theme tab can copy another of your stores' design into this draft, export or import a theme file (up to ${limitLabel(MAX_THEME_FILE_BYTES)}), and download the storefront as a Next.js app you host yourself. Copies and imports replace the draft only — shoppers see nothing until you publish — and custom scripts never travel with them. An exported app reads your live catalogue and design from Markii, in each of the store's languages at the same addresses (/fr/…), and checks out here. Changes to the app itself come only with a new download. Members-only products need a storefront key from that website's settings (Exported storefront).
- Each website has Blog, Forms, Redirects and Languages tabs beside Design. Blog posts are Markdown and publish on their own (a live post updates as soon as you save). Forms are live at /forms/{handle} as soon as they exist; submissions and the sender blocklist are under Forms. Redirects send an old link to its new place and take effect as soon as you save — they never hide a live page. Changing a product or category slug, or a collection handle, can leave a redirect from the old address. Languages is where you offer the store in other languages and translate products, collections, posts and published pages.
- Owners and administrators can export the whole store (customers, orders, catalogue and design) from website settings under Move this store, to import into a self-hosted Markii. That file holds customers' personal data.

Editing a design needs the owner, administrator or developer role; other roles can view it.`,
      links: [{ label: "Websites", href: "/dashboard/websites" }],
    },
    {
      id: "theme_marketplace",
      title: "Theme marketplace",
      summary: "Browse, buy, install and sell storefront themes.",
      body: `The marketplace is Marketplace in the dashboard.

Browse themes other stores have listed. A free theme, one of your own listings, or a paid theme on a store your licence covers installs into that store's unpublished draft — shoppers see nothing until you publish. Buying, installing and selling each ask you to agree to the marketplace terms first.

A paid theme is licensed by number of stores: the designer offers the options (for example one store, a few, or all of your stores) and sets each price. Each store you install it on takes one place in your licence; when the licence is full, buy another to add more stores. Deleting a store frees its place. You may customise the theme freely on your licensed stores but may not resell or share it. The designer keeps ownership — Markii does not own marketplace themes and does not train AI on them. You pay the designer through their own Stripe account and Markii takes nothing; purchases are final unless the designer refunds, and a refund ends the licence. After Stripe checkout, the theme page checks the payment with Stripe; landing back on the page is not itself proof of purchase.

To sell: open the Sell tab, pick a store whose published design you want to list, choose free or set up to four paid licence options, and submit it for review. Preview images must be your own uploads. A price needs card payments set up (Payments): your own Stripe account or Markii Payments. Markii reviews a listing before buyers see it. Changing prices affects new purchases only. Withdrawing takes it off the marketplace; organizations that already bought it can still reinstall what they paid for.`,
      links: [
        { label: "Marketplace", href: "/dashboard/marketplace" },
        { label: "Payments", href: "/dashboard/payments" },
      ],
    },
    {
      id: "languages",
      title: "Selling in more than one language",
      summary: "Offering a store in other languages and translating products, posts and pages.",
      body: `Each store has its own language — the one its products and pages are written in, shown at the store's usual address — and can be offered in up to six more: English, Spanish, French, German, Italian, Portuguese and Japanese. Each extra language has its own address with the language code in front, such as /fr/ for French, and shoppers get a language switcher in the store header. Search engines and AI agents are told about every language version.

Markii translates the store's fixed wording itself — Add to cart, the cart and checkout, account pages. Your own text — product names and descriptions, product option names and values (such as Color: Navy), collections, blog posts, forms, and the text of your published pages, header and footer — you translate yourself. Shoppers then see their cart and search results in their language too. Anything you have not translated shows in the store's own language, so a partly translated store still works. Translations change words only: prices, images, links and page layout stay the same in every language, and web addresses are not translated. A translation is live as soon as it is saved. If you later change the original, its translation is marked as out of date until you update it.

Order emails — the receipt, shipping, refund and cancellation notices, download links and the abandoned-cart reminder — go out in the language the shopper checked out in, using your translated product names. Every order now gets its receipt automatically when payment completes. Prices are shown the way each language writes them (19,99 € in French), always in your store's currency — nothing is converted. A shopper who creates an account in French gets their account emails in French. Messages a shopper sees when something cannot go ahead — an item out of stock, a wrong password, a cart that has expired, a discount code that does not apply, a form field that needs fixing, a download link that has run out — are in their language too, and so are the cart's tax and shipping notes. Messages from Stripe itself are shown as Stripe writes them. If you reorder or rename an option's values or a form's choices, their translation stops showing until you update it, so a shopper never sees one choice labelled as another.

Open Languages on a website to choose the store's own language and up to six more. Adding a language makes that address live at once. Translate a product, collection, post, form or published page from its editor (Translate), or anything from the Languages list. An unpublished page cannot be translated until you publish it. If you later change the original, its translation is marked Outdated until you update it.`,
      links: [{ label: "Websites", href: "/dashboard/websites" }],
    },
    {
      id: "merchant_agents",
      title: "Markii's agents, MCP and the API",
      summary: "Which agent does what, choosing a model, the beta allowance, and connecting your own AI tools.",
      body: `Markii's agents are in beta and free, within a monthly allowance that depends on your plan and is shared by your organization (it resets on the 1st, UTC), and a limit on messages per person per hour.

In every agent you choose which Claude model answers, above the message box, and can change it at any message. The model changes how fast the allowance is used: Haiku uses about 1/20 as much as Sonnet, and Opus about twice as much as Sonnet. Haiku is the fastest and suits quick questions and small edits, Sonnet suits most work, and Opus is the most capable. The share of the month's allowance already used is shown beside the choice. The Test Lab uses the same allowance.

The Catalog and brand agents read documents you add to a message with Add files: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), rich text, CSV and plain text, up to ${MAX_CHAT_DOCUMENTS} a message and ${limitLabel(MAX_CHAT_DOCUMENT_BYTES)} each. An older .doc, .xls or .ppt file has to be saved in the newer form first, and a file with a password has to be saved without it. The agent can look at the pages of a PDF, a scanned one included. In Word, PowerPoint and Excel files it can also see the pictures, tell which product each is beside, and use them in the design or on a product; a picture is copied to your store only when the agent uses it. It cannot take pictures out of a PDF, and it does not see charts and shapes drawn in Office: save those files as a PDF, or add the pictures yourself. A document is private: only you can use it, and it is deleted 30 days after you add it. Long documents use more of the allowance.

- The assistant (this chat) answers questions, checks your setup, and points you to the right page or agent. It changes nothing.
- The Catalog agent, opened from the Catalog page, reviews products, and proposes edits and new products, collections and categories. Nothing changes until you approve each proposal, and every approved change is in the audit log. Edits can be undone; a new product or collection is taken off sale or deleted from the catalog instead.
- The brand agent, in each store's design editor (Websites → choose a store → Edit design → Agent), builds and redesigns your storefront with you. It edits your unpublished draft directly while you watch the preview; shoppers see nothing until you publish. You can give it pictures to use, and it looks at the page to check its work; each picture it looks at uses some of the allowance. It also proposes products, posts, forms and delivery zones, which you approve one by one or together, and publishing or opening the store, which you always approve on their own. It asks you for prices and delivery costs. It does not set tax or tell you what you owe; it reminds you when tax matters for what you are doing. Press Stop at any time to take over.

Agents never change what shoppers see on their own: the brand agent's design work stays in your draft until you publish, and everything else waits for your approval. On a store that is already live, an approved product is on sale at once. Every change is in the audit log and is limited to what your role allows.

To drive your store from your own AI tools — Claude Code, Cursor — connect over MCP with an API token from team settings. Tokens are scoped, revocable, and go through the same permissions and audit log as the dashboard. One can be given an expiry date when it is created, and stops working then; without one it works until it is revoked.`,
      links: [
        { label: "Catalog", href: "/dashboard/catalog" },
        { label: "Build a store with AI", href: "/dashboard/websites/new/agent" },
        { label: "Brand agent — choose a store", href: "/dashboard/websites?open=design" },
        { label: "Team and API tokens", href: "/dashboard/settings/team" },
      ],
    },
    {
      id: "team_and_security",
      title: "Team, roles and security",
      summary: "Staff roles, MFA, step-up, the audit log, sessions and undo.",
      body: `Staff seats are unlimited. Roles: owner, administrator, catalog manager, commerce manager, analyst, developer, and viewer. Staff can be limited to particular stores.

The owner can hand the account to someone else on the team: Make owner, beside their name on the Team page, with a fresh two-factor code. They must have joined first. It takes effect at once, the old owner becomes an administrator, and only the new owner can hand it back. The billing email, the plan's card and the connected Stripe account stay as they are, so change those too if the store is changing hands.

Removing someone from the team ends their access at once. API tokens they made keep working, because something may depend on them. The Remove window lists those tokens and has a box to revoke them too.

Every staff account uses two-factor authentication (an authenticator app) with recovery codes. Someone who has lost their authenticator signs in with their password and chooses Use a recovery code, then sets up a new one. Resetting a forgotten password also asks for the authenticator code or a recovery code. Anything that moves money or grants access — payment methods, refunds — also asks for a fresh code from the last 15 minutes.

Owners and administrators can see the audit log: every change, who made it, from where, and refused attempts. An import is one entry, with how many products it added and where from. Many changes can be undone from there. Account settings show the devices you are signed in on, and any of them can be signed out.`,
      links: [
        { label: "Team", href: "/dashboard/settings/team" },
        { label: "Audit log", href: "/dashboard/settings/audit" },
        { label: "Account", href: "/dashboard/settings/account" },
      ],
    },
    {
      id: "not_offered",
      title: "What Markii does not do",
      summary: "Features that are not available, so the answer is a clear no.",
      body: `Not available:
- Shipping labels and fulfillment logistics.
- Gift cards.
- Checkout inside an AI assistant's chat. The assistant sends the customer to your store's own cart, or pays there for them.
- Email marketing campaigns and newsletters.
- PayPal.
When something is not available, say so plainly rather than suggesting a workaround that does not exist.`,
      links: [],
    },
  ];
}
