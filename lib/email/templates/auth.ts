import { fillMail, mailStrings, type MailStrings } from "./i18n";
import { button, esc, paragraph, paragraphLines, renderHtml, renderText, type RenderedEmail } from "./layout";

/**
 * Shopper account mail (§24, Supabase Send Email Hook).
 *
 * **These are the merchant's emails, not Markii's.** A shopper creating an
 * account on Acme's storefront is Acme's customer, so the message says Acme,
 * comes from Acme's verified domain, and never mentions Markii — the same rule
 * that governs order confirmations, applied to the mail that comes before them.
 *
 * Two things shape every template here:
 *
 * - **The link is the credential.** These carry a one-time token. It is never
 *   shortened, wrapped in a tracking redirect, or logged by callers — a token in
 *   an application log is a credential in an application log, and a redirect
 *   that hides the destination trains shoppers to click links they cannot read.
 * - **The plain-text alternative carries the same URL.** Auth mail lands in
 *   clients that strip HTML far more often than receipts do, and a shopper who
 *   cannot see the link cannot get into their account.
 */

export type AuthMailContext = {
  /** The merchant's store name — whose account this is. */
  storeName: string;
  /** Fully-formed confirmation URL, token included. Never truncate it. */
  actionUrl: string;
  /** Shown so a recipient who did not expect this knows what to ignore. */
  toEmail: string;
  /**
   * The address an email change is moving to. Only set during a change, and
   * only the mail to the *current* address needs it — naming the destination is
   * what lets that reader tell a mistake from an attack.
   */
  newEmail?: string | null;
  /**
   * The language the shopper signed up in (D55), or the store's own — shopper
   * mail only. Markii's own staff mail is always English.
   */
  lang?: string | null;
};

type Copy = { heading: string; lead: string; cta: string; closing: string };

function shell(ctx: AuthMailContext, copy: (t: MailStrings, store: string) => Copy): RenderedEmail {
  const t = mailStrings(ctx.lang);
  /**
   * Copy is **plain text**: `paragraph` escapes it for the HTML part and the
   * text part takes it as is. Escaping the store name here as well (as these
   * templates once did) showed "Acme &amp;amp; Co" to the reader.
   */
  const input = { ...copy(t, ctx.storeName), storeName: ctx.storeName, actionUrl: ctx.actionUrl, toEmail: ctx.toEmail };
  const html = renderHtml({
    storeName: input.storeName,
    lang: ctx.lang,
    heading: input.heading,
    blocks: [
      paragraph(input.lead),
      button(input.cta, input.actionUrl),
      /**
       * The bare URL is repeated beneath the button because a button is an
       * anchor, and anchors are exactly what a cautious shopper is told not to
       * trust. Seeing the destination is what makes the link checkable.
       */
      // Two escaped lines, not one escaped string: the URL must reach the
      // reader with its `&` intact, or a pasted link is not the link sent.
      paragraphLines([t.authButtonFallback, input.actionUrl]),
      paragraph(input.closing),
    ],
    footer: [fillMail(t.authSentTo, { email: esc(input.toEmail), store: esc(input.storeName) })],
  });

  const text = renderText([
    input.heading,
    "",
    input.lead,
    "",
    input.actionUrl,
    "",
    input.closing,
    "",
    fillMail(t.authSentTo, { email: input.toEmail, store: input.storeName }),
  ]);

  return { subject: `${input.heading} · ${input.storeName}`, html, text };
}

/** Double opt-in on account creation. */
export function confirmSignupEmail(ctx: AuthMailContext): RenderedEmail {
  return shell(ctx, (t, store) => ({
    heading: t.signupHeading,
    lead: fillMail(t.signupLead, { store }),
    cta: t.signupCta,
    closing: t.signupClosing,
  }));
}

export function resetPasswordEmail(ctx: AuthMailContext): RenderedEmail {
  return shell(ctx, (t, store) => ({
    heading: t.resetHeading,
    lead: fillMail(t.resetLead, { store }),
    cta: t.resetCta,
    closing: t.resetClosing,
  }));
}

export function magicLinkEmail(ctx: AuthMailContext): RenderedEmail {
  return shell(ctx, (t, store) => ({
    heading: t.magicHeading,
    lead: fillMail(t.magicLead, { store }),
    cta: t.magicCta,
    closing: t.magicClosing,
  }));
}

/**
 * Email change confirmation.
 *
 * Supabase sends this to **both** addresses when Secure Email Change is on, and
 * the copy has to read correctly at either end — so it names the address it was
 * sent to rather than assuming "your new address".
 */
/**
 * The single-message flow, used when Supabase's *Secure email change* is off.
 * One mail, to the account holder.
 */
export function emailChangeEmail(ctx: AuthMailContext): RenderedEmail {
  return shell(ctx, (t, store) => ({
    heading: t.changeHeading,
    lead: fillMail(t.changeLead, { store }),
    cta: t.changeCta,
    closing: t.changeClosing,
  }));
}

/**
 * Sent to the address **currently** on the account.
 *
 * This is the message that stops an account takeover, so it names where the
 * account would move to. A reader who did not ask for this needs two facts to
 * act: that a change was requested, and what address it would move to. "Confirm
 * your email change" alone gives neither.
 *
 * The destination is stated even though it is attacker-chosen text: it is
 * escaped, and withholding it would leave the reader unable to tell a typo from
 * a hijack.
 */
export function emailChangeCurrentEmail(ctx: AuthMailContext): RenderedEmail {
  // Attacker-chosen text, escaped once by `paragraph` like everything else here.
  const destination = ctx.newEmail || null;
  return shell(ctx, (t, store) => ({
    heading: t.changeCurrentHeading,
    lead: destination
      ? fillMail(t.changeCurrentLeadTo, { store, email: destination })
      : fillMail(t.changeCurrentLead, { store }),
    cta: t.changeCurrentCta,
    /**
     * **Never "ignore this".** For the other auth mails an unexpected message is
     * inert, so ignoring it is correct advice. Here it means someone with access
     * to the account is moving it away from this address, and the right response
     * is to sign in and secure it.
     */
    closing: t.changeCurrentClosing,
  }));
}

/**
 * Sent to the **new** address, to prove it is reachable by whoever asked.
 *
 * Deliberately plain: this reader may have no account yet and no context, so it
 * asks one thing.
 */
export function emailChangeNewEmail(ctx: AuthMailContext): RenderedEmail {
  return shell(ctx, (t, store) => ({
    heading: t.changeNewHeading,
    lead: fillMail(t.changeNewLead, { store }),
    cta: t.changeNewCta,
    closing: t.changeNewClosing,
  }));
}
