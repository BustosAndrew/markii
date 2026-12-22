import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AssistantChat } from "@/components/marketing/assistant-chat";
import { features } from "@/components/marketing/features";
import { Lamp } from "@/components/marketing/lamp";
import { NextStep } from "@/components/marketing/next-step";
import screenBuilder from "@/components/marketing/screen-builder.webp";
import screenCatalog from "@/components/marketing/screen-catalog.webp";
import screenOrders from "@/components/marketing/screen-orders.webp";
import { Screenshot } from "@/components/marketing/screenshot";
import { exampleLamp, LampExample } from "@/components/marketing/store-example";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Features — Markii",
  description: "See the Markii store builder, catalog, checkout and orders, and how customers can shop your store with an AI assistant.",
};

type Feature = (typeof features)[number];
const [storefront, selling, digital, checkout, orders, agents, developers] = features;
const olive = exampleLamp.variants[1];

const heading = "text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl";
const band = "scroll-mt-24 py-14 sm:py-20";
const column = "mx-auto max-w-5xl px-6";

function Heading({ title, summary }: Pick<Feature, "title" | "summary">) {
  return (
    <div className="max-w-2xl">
      <h2 className={heading}>{title}</h2>
      <p className="mt-4 text-lg leading-8 text-pretty text-foreground/75">{summary}</p>
    </div>
  );
}

function Items({ items, className }: { items: Feature["items"]; className: string }) {
  return (
    <dl className={className}>
      {items.map(([name, description]) => (
        <div key={name}>
          <dt className="font-semibold">{name}</dt>
          <dd className="mt-1 leading-7 text-foreground/75">{description}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function FeaturesPage() {
  return (
    <>
      <div className={`${column} pt-14 pb-10 text-center sm:pt-20`}>
        <h1 className="mx-auto max-w-3xl text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance sm:text-6xl">
          Everything you need to run your store.
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-lg leading-8 text-balance text-foreground/75">
          Design it, stock it, take payments and keep track of every order. No code needed.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/sign-up" className="px-5 py-3">Start free <ArrowRight size={16} /></ButtonLink>
          <ButtonLink href="/overview" variant="secondary" className="px-5 py-3">Take the store tour</ButtonLink>
        </div>
      </div>

      <nav aria-label="Jump to a feature" className="border-y border-border-nav">
        <ul className={"mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 [scrollbar-width:none] md:justify-between"}>
          {features.map(({ id, short }) => (
            <li key={id} className="shrink-0">
              <Link href={`#${id}`} className="flex min-h-12 items-center px-3 text-sm font-medium whitespace-nowrap text-foreground/75 hover:text-brand">
                {short}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section id={storefront.id} className={band}>
        <div className={column}>
          <Heading {...storefront} />
          <Screenshot
            priority
            className="mt-9"
            src={screenBuilder}
            width={2000}
            height={1196}
            alt="The store builder: page sections listed on the left, the storefront in the middle with its headline selected, and that headline’s settings on the right."
            caption="The store builder, editing an example store."
          />
          <Items items={storefront.items} className="mt-10 grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3" />
        </div>
      </section>

      <div className="border-y border-border-nav bg-surface">
        <div className={column}>
          {[selling, digital, checkout].map(({ id, title, summary, items }) => (
            <section key={id} id={id} className="grid border-border not-first:border-t scroll-mt-24 gap-x-16 gap-y-8 py-14 sm:py-16 lg:grid-cols-[1fr_2fr]">
              <div>
                <h2 className="text-2xl leading-tight font-semibold tracking-[-0.03em] text-balance sm:text-3xl">{title}</h2>
                <p className="mt-3 leading-7 text-foreground/75">{summary}</p>
              </div>
              <Items items={items} className="grid gap-x-10 gap-y-7 sm:grid-cols-2" />
              {id === "selling" && (
                <Screenshot
                  className="min-w-0 lg:col-span-2"
                  src={screenCatalog}
                  width={1816}
                  height={482}
                  alt="The product list: stoneware bowls at $64 with 12 left, a soy candle at $24 with 34 in stock, and a table lamp at $89 with 33 in stock."
                  caption="The product list, with example products."
                />
              )}
            </section>
          ))}
        </div>
      </div>

      <section id={orders.id} className={band}>
        <div className={column}>
          <Heading {...orders} />
          <Screenshot
            className="mt-9"
            src={screenOrders}
            width={2000}
            height={738}
            alt="The order list: each order’s number, date, buyer, payment status, shipping status and total."
            caption="The order list, with example customers."
          />
          <Items items={orders.items} className="mt-10 grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3" />
        </div>
      </section>

      <section id={agents.id} className={`${band} bg-[#e4e8f2]`}>
        <div className={`${column} grid items-center gap-10 md:grid-cols-2 lg:gap-16`}>
          <div>
            <Heading {...agents} />
            <Items items={agents.items} className="mt-8 space-y-6" />
            <p className="mt-6 text-sm leading-6 text-foreground/75">
              Each assistant decides what to recommend, so a sale isn’t guaranteed.
            </p>
          </div>
          <AssistantChat
            ask="Find me an olive desk lamp under $100."
            reply="This one fits, and it’s ready to ship:"
            name={exampleLamp.name}
            option={olive.title}
            priceMinor={olive.priceMinor}
            photo={<Lamp finish={olive.title} thumbnail />}
          />
        </div>
      </section>

      <section id={developers.id} className={`${band} border-b border-border-nav bg-surface`}>
        <div className={`${column} grid items-center gap-10 md:grid-cols-2 lg:gap-16`}>
          <div>
            <Heading {...developers} />
            <Items items={developers.items} className="mt-8 space-y-6" />
          </div>
          <LampExample />
        </div>
      </section>

      <NextStep title="Try it with your own products." />
    </>
  );
}
