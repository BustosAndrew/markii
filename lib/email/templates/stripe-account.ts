import { button, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * To the merchant, about their own Stripe account (D138, D139). Markii's own
 * mail, in English, like the other account notices.
 */

type Shared = { livemode: boolean; paymentsUrl: string };

function render(ctx: Shared, subject: string, lines: string[], action: { label: string; url: string }): RenderedEmail {
  const blocks = ctx.livemode ? lines : ["This is a Stripe test account. No real money is involved.", ...lines];
  return {
    subject,
    html: renderHtml({ storeName: "Markii", heading: subject, blocks: [...blocks.map(paragraph), button(action.label, action.url)] }),
    text: renderText([subject, "", ...blocks.flatMap((l) => [l, ""]), `${action.label}: ${action.url}`]),
  };
}

/** `needs`: what Stripe is waiting for, in words. `managed`: the account Markii opened, whose screens are in Markii. */
export function cardPaymentsOff(ctx: Shared & { needs: string[]; managed: boolean }): RenderedEmail {
  const where = ctx.managed ? "Settings → Payments in Markii" : "your Stripe dashboard";
  return render(
    ctx,
    "Stripe has turned off your card payments",
    [
      "Your stores cannot take cards until Stripe turns payments back on. Your products and pages are still online.",
      ctx.needs.length > 0
        ? `Stripe still needs: ${ctx.needs.join("; ")}. You can give it to them in ${where}.`
        : `Stripe has not told us what it needs. Open ${where} to see why.`,
      "We will email you when payments are back on.",
    ],
    ctx.managed ? { label: "Open Payments", url: ctx.paymentsUrl } : { label: "Open Stripe", url: "https://dashboard.stripe.com" },
  );
}

export function cardPaymentsOn(ctx: Shared): RenderedEmail {
  return render(
    ctx,
    "Your card payments are back on",
    ["Stripe has turned card payments back on. Your stores can take cards again, and you do not need to do anything."],
    { label: "Open Payments", url: ctx.paymentsUrl },
  );
}

/** Markii's access was removed inside Stripe. `renewingMembers`: people whose memberships still renew on that account. */
export function stripeDisconnected(
  ctx: Shared & { accountId: string; takingCards: boolean; renewingMembers: number },
): RenderedEmail {
  const n = ctx.renewingMembers;
  return render(
    ctx,
    "Markii was disconnected from your Stripe account",
    [
      `Markii's access to the Stripe account ${ctx.accountId} was removed in Stripe.` +
        (ctx.takingCards ? " Your stores cannot take cards until you connect Stripe again." : ""),
      ...(n > 0
        ? [
            `${n === 1 ? "One membership still renews" : `${n} memberships still renew`} on that account. Stripe keeps charging ` +
              `${n === 1 ? "that member" : "those members"}, but no longer tells Markii, so they can pay and still lose access.`,
            "To put this right, connect the same Stripe account again in Settings → Payments. If a member was charged while it " +
              "was disconnected, give them the time they paid for under Memberships.",
            "If you meant to stop, cancel those subscriptions in your Stripe dashboard. Markii can no longer cancel them for you.",
          ]
        : ["If you did not mean to do this, connect the same Stripe account again in Settings → Payments."]),
    ],
    { label: "Open Payments", url: ctx.paymentsUrl },
  );
}
