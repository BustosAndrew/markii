import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
// Local crops under the Unsplash License (https://unsplash.com/license).
import apparel from "./apparel.webp"; // images.unsplash.com/photo-1523381210434-271e8be1f52b
import landscape from "./landscape.webp"; // images.unsplash.com/photo-1470770841072-f978cf4d019e
import cooking from "./cooking.webp"; // images.unsplash.com/photo-1556910103-1c02745aae4d

const examples = [
  {
    title: "Physical products",
    detail: "Sell clothing, handmade ceramics or fresh-roasted coffee. Set prices and inventory by size, color or blend, then add tracking when you ship.",
    photo: apparel,
    link: "Products and inventory",
    href: "/features#selling",
  },
  {
    title: "Digital downloads",
    detail: "Sell printable art, design templates, photo presets or music. Markii emails buyers a private download link after payment. You set the expiry and download limit.",
    photo: landscape,
    link: "File delivery",
    href: "/features#digital",
  },
  {
    title: "Paid memberships",
    detail: "Share cooking lessons, fitness programs or drawing tutorials with members. Sell access once or offer monthly and yearly subscriptions through Stripe.",
    photo: cooking,
    link: "Memberships",
    href: "/features#digital",
  },
];

export function WaysToSell() {
  return (
    <section id="capabilities" className="scroll-mt-24 border-y border-border-nav bg-surface">
      <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className="max-w-2xl text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
          What will you sell?
        </h2>
        <p className="mt-3 leading-7 text-foreground/75">
          Choose one way to sell or combine all three in the same store.
        </p>
        <div className="mt-8 grid gap-10 md:grid-cols-3 md:gap-6">
          {examples.map(({ title, detail, photo, href, link }) => (
            <div key={title} className="flex flex-col">
              <Image src={photo} alt="" unoptimized width={1080} height={720} className="aspect-3/2 w-full rounded-[var(--radius-card)] object-cover" />
              <h3 className="mt-5 text-xl font-semibold tracking-tight">{title}</h3>
              <p className="mt-2 flex-1 leading-7 text-foreground/75">{detail}</p>
              <Link href={href} className="mt-4 inline-flex items-center gap-2 self-start font-medium text-brand hover:text-brand-hover">
                {link} <ArrowRight size={16} />
              </Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
