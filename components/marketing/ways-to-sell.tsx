import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CandlePhoto } from "./store-example";
import { StoreTypePhoto } from "./store-type-photo";
import { storeTypeHref, storeTypes, type StoreTypeId } from "./store-types";

const heading = "text-3xl leading-tight font-semibold tracking-[-0.035em] text-balance sm:text-4xl";
const link = "inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover";

/** Home: the three kinds of store at a glance. */
export function WaysToSell() {
  return (
    <section id="capabilities" className="scroll-mt-24 border-y border-border-nav bg-surface">
      <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className={`max-w-2xl ${heading}`}>What will you sell?</h2>
        <p className="mt-3 leading-7 text-foreground/75">
          Choose one way to sell or combine all three in the same store.
        </p>
        <div className="mt-8 grid gap-10 md:grid-cols-3 md:gap-6">
          {storeTypes.map(({ id, title, pitch, href }) => (
            <div key={id} className="flex flex-col">
              <StoreTypePhoto type={id} className="aspect-3/2 w-full rounded-[var(--radius-card)]" />
              <h3 className="mt-5 text-xl font-semibold tracking-tight">{title}</h3>
              <p className="mt-2 flex-1 leading-7 text-foreground/75">{pitch}</p>
              <Link href={href} className={`mt-4 self-start ${link}`}>
                How {title.toLowerCase()} work <ArrowRight size={16} />
              </Link>
            </div>
          ))}
        </div>
        <Link href="/overview" className={`mt-10 ${link}`}>See how Markii works <ArrowRight size={17} /></Link>
      </div>
    </section>
  );
}

/** Overview: what running each kind of store involves, with a way into either half of its page. */
export function StoreTypeRows() {
  return (
    <section id="store-types" className="scroll-mt-24 border-y border-border-nav bg-surface">
      <div className="mx-auto max-w-5xl px-6 py-14 sm:py-20">
        <h2 className={`max-w-xl ${heading}`}>What happens after someone pays?</h2>
        <p className="mt-4 max-w-2xl leading-7 text-foreground/75">
          That depends on what you sell. Pick the closest one to see it step by step. One store can sell all three.
        </p>
        <ul className="mt-10 divide-y divide-border border-y border-border">
          {storeTypes.map(({ id, title, afterPayment, href }) => (
            <li key={id} className="grid items-center gap-5 py-8 sm:grid-cols-[2fr_3fr] sm:gap-10">
              {/* The shop the page follows: for physical products that is candles, not home's clothes rail. */}
              <div className="aspect-[2/1] overflow-hidden rounded-[var(--radius-card)] sm:aspect-3/2">
                {id === "physical" ? <CandlePhoto thumbnail /> : <StoreTypePhoto type={id} />}
              </div>
              <div>
                <h3 className="text-2xl font-semibold tracking-tight">{title}</h3>
                <p className="mt-3 max-w-lg leading-7 text-foreground/75">{afterPayment}</p>
                <p className="mt-4 flex flex-wrap gap-x-7 gap-y-3">
                  {([[false, "Start from scratch"], [true, "Move an existing store"]] as const).map(([moving, label]) => (
                    <Link key={label} href={storeTypeHref(href, moving)} className={link}>
                      <span>{label}<span className="sr-only">: {title.toLowerCase()}</span></span> <ArrowRight size={16} />
                    </Link>
                  ))}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Foot of each store type's page: the two it isn't. */
export function OtherStoreTypes({ current, moving }: { current: StoreTypeId; moving: boolean }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-14 sm:py-16">
      <h2 className="text-2xl leading-tight font-semibold tracking-[-0.03em] sm:text-3xl">Sell something else as well?</h2>
      <p className="mt-3 leading-7 text-foreground/75">One store can hold all three. You don’t need a separate plan for each.</p>
      <ul className="mt-7 grid gap-x-10 gap-y-7 sm:grid-cols-2">
        {storeTypes.filter(({ id }) => id !== current).map(({ id, title, pitch, href, icon: Icon }) => (
          <li key={id} className="border-t border-border pt-5">
            <h3 className="flex items-center gap-3 text-xl font-semibold tracking-tight"><Icon size={20} aria-hidden="true" /> {title}</h3>
            <p className="mt-2 leading-7 text-foreground/75">{pitch}</p>
            <Link href={storeTypeHref(href, moving)} className={`mt-3 ${link}`}>How {title.toLowerCase()} work <ArrowRight size={16} /></Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
