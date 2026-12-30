import Image from "next/image";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { tenantBaseUrl } from "@/lib/api";
import desktop from "./milo-store.webp";

/** Milo Studio, the store `pnpm example:store` builds. A real storefront, so it lives at its own address. */
const storeUrl = tenantBaseUrl("milo");
const newTab = { target: "_blank", rel: "noopener", prefetch: false } as const;

/** The hero's second button: straight into a finished store. */
export function LiveStoreButton() {
  return (
    <ButtonLink href={storeUrl} {...newTab} variant="secondary" className="px-5 py-3">
      Visit a live store <ArrowUpRight size={16} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
    </ButtonLink>
  );
}

/** Home, right below the hero: the same store, shown. The picture is a screenshot of it; retake it when it changes. */
export function LiveStore() {
  return (
    <section id="live-store" className="mx-auto max-w-5xl scroll-mt-24 px-6 pb-16 md:pb-24">
      <div className="grid gap-5 md:grid-cols-[1.1fr_1fr] md:items-start md:gap-12">
        <h2 className="text-4xl leading-[1.08] font-semibold tracking-[-0.04em] text-balance lg:text-5xl">
          Walk around a store AI designed.
        </h2>
        <div>
          <p className="leading-7 text-pretty text-foreground/75">
            Milo Studio is an example lamp shop on a real Markii store. AI made the pictures, wrote the words and laid out every page. Scroll for the sunset, change the lamp’s color and fill a cart.
          </p>
          <p className="mt-4 flex flex-wrap gap-x-7 gap-y-3">
            <a href={storeUrl} target="_blank" rel="noopener" className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
              Visit Milo Studio <ArrowRight size={17} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
            </a>
            <a href={`${storeUrl}/pages/how-it-was-made`} target="_blank" rel="noopener" className="inline-flex items-center gap-2 font-medium text-brand hover:text-brand-hover">
              See how it was made <ArrowRight size={17} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
            </a>
          </p>
        </div>
      </div>
      {/* The links above say the same thing in words, so a keyboard or screen reader meets each once. */}
      <a href={storeUrl} target="_blank" rel="noopener" tabIndex={-1} aria-hidden="true" className="mt-9 block md:mt-12">
        <Image
          src={desktop}
          width={2400}
          height={1440}
          alt=""
          // As captured: compressing the small type a second time blurs it.
          unoptimized
          className="w-full rounded-[var(--radius-card)]"
        />
      </a>
    </section>
  );
}
