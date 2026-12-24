import type { Metadata } from "next";
import {
  DownloadEmailVisual, DownloadHelpVisual, DownloadRulesVisual, examplePrint, FileProductVisual, MovingListVisual, PastBuyersNoteVisual,
} from "@/components/marketing/digital-visuals";
import { SellPage } from "@/components/marketing/sell-page";
import { StoreTypePhoto } from "@/components/marketing/store-type-photo";
import { ChecklistVisual } from "@/components/marketing/store-visuals";
import { HeroPhoto, type Step } from "@/components/marketing/tour";
import { planCatalog } from "@/lib/plans";
import { MAX_FILE_BYTES, limitLabel } from "@/lib/upload-limits";

export const metadata: Metadata = {
  title: "Sell digital downloads with Markii",
  description: "Sell art, templates, music or software. Start from scratch or move an existing shop, and let Markii email each buyer a private link.",
};

const { store, downloads, days } = examplePrint;
const largestFile = limitLabel(MAX_FILE_BYTES);
const storage = planCatalog().map((plan) => plan.media.storageGb);

const firstStore: Step[] = [
  {
    title: "Add the file you sell",
    visual: <FileProductVisual />,
    body: `${store} sells one photograph for people to print at home. The owner adds a listing with a picture, a description and a price, then attaches the file. Anyone can see the listing. The file stays private until someone pays. Each file can be up to ${largestFile}.`,
  },
  {
    title: "Decide how long the link lasts",
    visual: <DownloadRulesVisual />,
    body: `Downloads are unlimited and never expire unless you change that. ${store} allows ${downloads} downloads over ${days} days, so a buyer who switches phones can still get the file.`,
  },
  {
    title: "Let Markii send it",
    visual: <DownloadEmailVisual />,
    body: "Once the payment goes through, the buyer gets an email with a private link and the limits you set. They don’t need an account, and you don’t have to do anything.",
    link: "Checkout and payments",
    href: "/features#checkout",
  },
  {
    title: "Help a buyer who gets stuck",
    visual: <DownloadHelpVisual />,
    body: "Someone will run out of downloads or miss the deadline. Open their order to give them a fresh start, or to take access away. If you refund the file, its link stops working.",
    link: "Order management",
    href: "/features#orders",
  },
];

const movingStore: Step[] = [
  {
    title: "Bring your listings over",
    visual: (
      <MovingListVisual
        caption={`Example move · ${store}`}
        comes={["Names and descriptions", "Prices", "Photos"]}
        again={["The files you sell", "Unused license keys", "Download limits"]}
      />
    ),
    body: "Paste your Shopify or WooCommerce store address, or upload a CSV, then review the listings before saving. The import reads what any shopper can see, so it can’t bring the files behind your listings.",
    link: "Import options",
    href: "/features#selling",
  },
  {
    title: "Upload each file again",
    visual: <FileProductVisual />,
    body: `Attach the original file to each listing, up to ${largestFile} per file. Until you do, an imported listing usually shows as sold out, so nobody can pay for a file that isn’t there.`,
    link: "File delivery",
    href: "/features#digital",
  },
  {
    title: "Set your download rules",
    visual: <DownloadRulesVisual />,
    body: "Limits from your old store don’t come over, so choose them again. If you sell software, add only the license keys you haven’t sold yet.",
  },
  {
    title: "Look after past buyers",
    visual: <PastBuyersNoteVisual />,
    body: "Past orders stay behind, so earlier buyers still rely on links from your old store. Ask them to save their files before it closes, and download your order history for your own records.",
  },
  {
    title: "Switch over",
    visual: (
      <ChecklistVisual
        caption={`${store}’s moving list`}
        done={["Attach every file", "Connect Stripe and decide on tax", "Write to past buyers", "Point the domain at Markii"]}
        next="Close the old store"
      />
    ),
    body: "Point your domain at Markii and list where your old links should go. Leave the old store open until past buyers have had time to save what they bought.",
    link: "Domains and redirects",
    href: "/features#storefront",
  },
];

export default function DigitalDownloadsPage() {
  return (
    <SellPage
      type="downloads"
      first={{
        title: "Sell files people can download.",
        intro: `There’s nothing to pack or ship. Follow ${store}, an example shop with one printable photo, from upload to delivery.`,
        cta: "See the steps",
        heading: "From one file to a delivered download",
        steps: firstStore,
        preview: <HeroPhoto caption={`${store}, our example store`}><StoreTypePhoto type="downloads" priority alt="A wooden boathouse on a still mountain lake at dawn" /></HeroPhoto>,
      }}
      moving={{
        title: "Move your download shop.",
        intro: `Your listings can be imported. Your files need uploading again. Follow ${store}, an example shop, as it moves without leaving past buyers stuck.`,
        cta: "See the move",
        heading: "From your old store to your new one",
        steps: movingStore,
        preview: <HeroPhoto caption={`${store}, our example store`}><StoreTypePhoto type="downloads" priority alt="A wooden boathouse on a still mountain lake at dawn" /></HeroPhoto>,
      }}
      more={{
        title: "Other ways to sell a file",
        facts: [
          ["Several files at once", "Attach more than one file to a product, such as a pattern and its printing guide."],
          ["License keys", "Selling software? Paste in the keys your own system made. Each sale hands out one."],
          ["An extra with something you ship", "Offer a sewing pattern beside the fabric. The fabric ships and the pattern arrives by email."],
          ["Only for members", "Keep a file for people who hold one of your memberships."],
          ["A limited number", "Files never sell out unless you want them to. Set how many you’ll sell, and choose whether shoppers see how many are left."],
        ],
      }}
      limits={{
        title: "Before you start",
        facts: [
          [`Files up to ${largestFile} each`, `Your plan sets how much you can store in all, from ${storage[0]} GB to ${storage.at(-1)} GB.`],
          ["Saved copies can be shared", "Limits apply to the link. Markii can’t stop someone passing on a file they’ve already saved."],
          ["Video needs a video service", "Markii doesn’t stream video. Host it on YouTube or Vimeo and add it to a page."],
          ["Keep license keys topped up", "If you run out, the product still sells but the buyer gets no key. The order tells you, and you send that one yourself."],
        ],
      }}
      closing="What’s the first file you’d sell?"
    />
  );
}
