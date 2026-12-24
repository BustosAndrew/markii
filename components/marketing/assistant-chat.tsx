import type { ReactNode } from "react";
import { Check, Sparkles } from "lucide-react";
import { formatMinor } from "@markii/renderer/money";

const said = "ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-foreground px-4 py-2.5 text-background";
const answer = "w-fit max-w-[92%] rounded-2xl rounded-bl-md bg-hover px-4 py-2.5";

/**
 * Buying through an AI assistant, as the shopper sees it: a conversation that ends at a
 * normal card checkout. What the assistant reads belongs in the developer section
 * (`LampExample`); most merchants have no use for it.
 */
export function AssistantChat({ ask, reply, name, option, priceMinor, photo }: {
  ask: string;
  reply: string;
  name: string;
  option: string;
  priceMinor: number;
  photo: ReactNode;
}) {
  const price = formatMinor(priceMinor, "USD");
  return (
    <figure className="mx-auto w-full max-w-md rounded-3xl border border-border bg-surface p-4 shadow-md sm:p-5">
      <figcaption className="flex items-center gap-2 border-b border-border pb-3.5 text-sm font-medium">
        <Sparkles size={17} aria-hidden="true" /> A shopper’s AI assistant
        <span className="ml-auto font-normal text-foreground/70">Example</span>
      </figcaption>
      <div className="mt-4 space-y-3 text-[0.9375rem] leading-6">
        <p className={said}><span className="sr-only">Shopper: </span>{ask}</p>
        <p className={answer}><span className="sr-only">Assistant: </span>{reply}</p>
        <div className="flex max-w-[92%] items-center gap-3 overflow-hidden rounded-2xl border border-border pr-3">
          <div className="aspect-square w-24 shrink-0">{photo}</div>
          <div className="min-w-0 py-2 text-sm leading-5">
            <p className="font-semibold">{name}</p>
            <p className="mt-0.5 text-foreground/75">{option} · {price}</p>
            <p className="mt-1 flex items-center gap-1 text-success-strong"><Check size={15} aria-hidden="true" /> In stock</p>
          </div>
        </div>
        <p className={said}><span className="sr-only">Shopper: </span>Perfect, I’ll take it.</p>
        <p className={answer}><span className="sr-only">Assistant: </span>It’s in your cart. Check the order and pay by card here:</p>
        {/* A picture of a button, not a control: this is an example. */}
        <p className="w-fit rounded-[var(--radius-control)] bg-brand px-4 py-2.5 text-sm font-medium text-on-brand">
          Review and pay {price}
        </p>
      </div>
    </figure>
  );
}
