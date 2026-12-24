import { ArrowRight, Bot, Check, CreditCard, FileSpreadsheet, Globe, Search } from "lucide-react";
import type { ReactNode } from "react";
import { formatMinor } from "@markii/renderer/money";
import { Lamp } from "./lamp";
import { CandlePhoto, exampleCandle, exampleLamp } from "./store-example";

const [cherry] = exampleLamp.variants;
const money = (minor: number) => formatMinor(minor, exampleLamp.currency);

export function ImportVisual() {
  return (
    <figure className="overflow-hidden rounded-[var(--radius-card)] bg-tint-green px-[7%] pt-6">
      <figcaption className="mb-5 flex flex-wrap items-center justify-center gap-2 text-sm font-medium text-on-tint-green">
        <FileSpreadsheet size={18} /> Milo.csv <ArrowRight size={16} /> Example catalog
      </figcaption>
      <div className="rounded-t-xl bg-surface px-4 pt-2 shadow-md sm:px-6">
        {exampleLamp.variants.map(({ title, priceMinor }) => (
          <div key={title} className="flex items-center gap-3 border-b border-border py-3 text-sm last:border-0">
            <div className="aspect-square w-12 shrink-0 overflow-hidden rounded-md"><Lamp finish={title} thumbnail /></div>
            <div className="flex-1"><p className="font-medium">{exampleLamp.name}</p><p className="text-foreground/70">{title}</p></div>
            <span className="tabular-nums">{money(priceMinor)}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function FirstProductVisual() {
  const { name, option, priceMinor, stock } = exampleCandle;
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-sand p-[7%]">
      <figcaption className="flex items-center gap-4 rounded-t-xl bg-surface p-5 text-sm font-medium shadow-md">
        <span className="block size-20 shrink-0 overflow-hidden rounded-md"><CandlePhoto thumbnail /></span>
        Example first product
      </figcaption>
      <dl className="divide-y divide-border rounded-b-xl border-t border-border bg-surface px-5 pb-2 text-sm shadow-md">
        {[
          ["Name", name],
          ["Description", `Soy wax, cotton wick. ${option}.`],
          ["Price", money(priceMinor)],
          ["Stock", String(stock)],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-4 py-3">
            <dt className="w-24 shrink-0 text-foreground/75">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

export function ChecklistVisual({ caption, done, next }: { caption: string; done: string[]; next: string }) {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-green p-[7%]">
      <figcaption className="mb-4 text-sm font-medium text-on-tint-green">{caption}</figcaption>
      <ol className="divide-y divide-border rounded-xl bg-surface px-5 text-sm shadow-md">
        {done.map((step) => (
          <li key={step} className="flex items-center gap-3 py-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-success-bg text-success-strong"><Check size={15} /></span>
            <span className="flex-1">{step}</span>
            <span className="text-foreground/75">Done</span>
          </li>
        ))}
        <li className="flex items-center gap-3 py-3 font-medium">
          <span className="size-6 shrink-0 rounded-full border-2 border-brand" />
          <span className="flex-1">{next}</span>
          <span className="text-brand">Next</span>
        </li>
      </ol>
    </figure>
  );
}

export function OldLinksVisual() {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-blue p-[7%] text-sm">
      <figcaption className="flex items-center gap-2 font-medium"><Globe size={18} /> Example redirects · milostudio.example</figcaption>
      <dl className="mt-4 divide-y divide-border rounded-xl bg-surface px-5 shadow-md">
        {[
          ["/products/milo-table-lamp", "/p/milo-table-lamp"],
          ["/pages/our-story", "/pages/about"],
          ["/blogs/news/new-olive-finish", "/blog/olive-finish"],
        ].map(([from, to]) => (
          <div key={from} className="py-3">
            <dt className="break-words text-foreground/75"><span className="sr-only">Old link: </span>{from}</dt>
            <dd className="mt-1 flex items-center gap-2 font-medium"><ArrowRight size={15} className="shrink-0 text-brand" aria-hidden="true" /><span className="sr-only">Now opens </span>{to}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

export function VariantsVisual() {
  return (
    <figure>
      <figcaption className="mb-3 text-sm font-medium">Example inventory · {exampleLamp.name}</figcaption>
      <div className="grid grid-cols-3 gap-1 overflow-hidden rounded-[var(--radius-card)]">
        {exampleLamp.variants.map(({ title, priceMinor, available }) => (
          <div key={title} className="bg-tint-cream">
            <div className="aspect-[3/4]"><Lamp finish={title} thumbnail /></div>
            <div className="py-3 text-center text-sm">
              <p className="font-semibold">{title}</p>
              <p className="mt-1">{money(priceMinor)}</p>
              <p className="mt-1 text-xs text-foreground/75">{available} in stock</p>
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}

export const lampSale = {
  name: exampleLamp.name,
  option: cherry.title,
  priceMinor: cherry.priceMinor,
  photo: <Lamp finish={cherry.title} thumbnail />,
};

export const candleSale = {
  name: exampleCandle.name,
  option: exampleCandle.option,
  priceMinor: exampleCandle.priceMinor,
  photo: <CandlePhoto thumbnail />,
};

export function PaymentVisual({ name, option, priceMinor, photo }: {
  name: string;
  option: string;
  priceMinor: number;
  photo: ReactNode;
}) {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-sand p-[7%]">
      <figcaption className="rounded-xl bg-surface p-[6%] text-sm shadow-md">
        <p className="flex items-center gap-2 font-semibold"><CreditCard size={18} /> Example card receipt</p>
        <div className="my-4 flex items-center gap-3 border-y border-dashed border-border py-4">
          <div className="aspect-square w-1/4 overflow-hidden rounded-md">{photo}</div>
          <p>{name}<span className="block text-foreground/70">{option}</span></p>
        </div>
        <p className="flex flex-wrap justify-between gap-2 text-lg font-semibold">Paid <span>{money(priceMinor)}</span></p>
        <p className="mt-2 text-xs text-foreground/75">Stripe · No tax or shipping in this example</p>
      </figcaption>
    </figure>
  );
}

export function ShippingVisual({ store, priceMinor }: { store: string; priceMinor: number }) {
  return (
    <figure className="rounded-[var(--radius-card)] border border-border bg-surface p-[6%] text-sm shadow-md">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <span className="text-lg font-semibold tracking-tight">Example order</span>
        <span className="text-foreground/75">{store}</span>
      </figcaption>
      <ol className="mt-5">
        {[
          ["Card payment received", `Stripe · ${money(priceMinor)}`],
          ["Order marked as shipped", "Tracking added by the merchant"],
          ["Shipping confirmation sent", "Customer emailed a tracking link"],
        ].map(([title, detail]) => (
          <li key={title} className="relative flex gap-3 pb-5 last:pb-0 not-last:before:absolute not-last:before:top-6 not-last:before:bottom-0 not-last:before:left-3 not-last:before:border-l not-last:before:border-border">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-success-bg text-success-strong"><Check size={15} /></span>
            <div><p className="font-medium">{title}</p><p className="mt-1 text-foreground/75">{detail}</p></div>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function DiscoveryVisual({ query, name, option, priceMinor, photo }: {
  query: string;
  name: string;
  option: string;
  priceMinor: number;
  photo: ReactNode;
}) {
  return (
    <figure className="rounded-[var(--radius-card)] bg-tint-blue p-[6%] text-sm">
      <figcaption className="flex items-center gap-2 font-medium"><Bot size={20} /> Example AI shopping search</figcaption>
      <p className="my-4 flex items-center gap-2"><Search size={16} /> “{query}”</p>
      <div className="flex items-center gap-4 overflow-hidden rounded-xl bg-surface shadow-md">
        <div className="aspect-square w-2/5 shrink-0">{photo}</div>
        <div className="py-3 pr-2">
          <p className="font-semibold">{name}</p>
          <p className="mt-1">{option} · {money(priceMinor)}</p>
          <p className="mt-2 flex items-center gap-1 text-success-strong"><Check size={16} /> In stock</p>
        </div>
      </div>
    </figure>
  );
}
