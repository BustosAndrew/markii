import { EXAMPLE_SHOPPER } from "@/lib/example-store";
import { fillMail, mailStrings } from "@/lib/email/templates/i18n";
import type { StoreLabels } from "@markii/renderer/i18n";

const CSS = `.sf-form input[readonly]{color:var(--sf-muted);cursor:default}
.sf-example-mail h2{margin:1.25rem 0 .75rem}.sf-example-mail form{margin:1.25rem 0}
.sf-example-step{align-self:center}.sf-example-step p{max-width:34rem;margin:0 0 1rem}`;

/** Filled in and locked. No `name`, so nothing is sent, and plain text, so no browser offers to save a password. */
function LockedField({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" value={value} readOnly autoComplete="off" />
    </>
  );
}

/**
 * The example store's account page, signed out (`lib/example-store.ts`): creating an
 * account step by step, as a shopper would, with details nobody can change.
 */
export function ExampleSignIn({ storeName, accountHref, confirming, labels: a }: { storeName: string; accountHref: string; confirming: boolean; labels: StoreLabels["account"] }) {
  const signIn = `${accountHref.replace(/\/account$/, "")}/api/example-account`;
  const mail = mailStrings("en");
  if (confirming) {
    return (
      <>
        <style>{CSS}</style>
        <div className="sf-split">
          <section className="sf-example-step">
            <h2>{a.createAnAccount}</h2>
            <p>Step 2 of 2. The store emails a link, to check the address is really theirs.</p>
            <p>This is that email. We have not sent it. Press its button to finish.</p>
            <p>
              <a href={accountHref}>Start again</a>
            </p>
          </section>
          <article className="sf-panel sf-example-mail">
            <p className="sf-muted">
              From {storeName}
              <br />
              To {EXAMPLE_SHOPPER.email}
            </p>
            <h2>{mail.signupHeading}</h2>
            <p>{fillMail(mail.signupLead, { store: storeName })}</p>
            <form method="post" action={signIn}>
              <button className="sf-btn" type="submit" name="do" value="confirm">
                {mail.signupCta}
              </button>
            </form>
            <p className="sf-muted">{mail.signupClosing}</p>
          </article>
        </div>
      </>
    );
  }
  return (
    <>
      <style>{CSS}</style>
      <p className="sf-gate">This is an example store. The details are filled in for you, and no real account is created.</p>
      <div className="sf-split">
        <section className="sf-panel">
          <h2>{a.createAnAccount}</h2>
          <p>Step 1 of 2: an email and a password.</p>
          <form className="sf-form" method="get" action={accountHref}>
            <LockedField id="signup-email" label={a.email} value={EXAMPLE_SHOPPER.email} />
            <LockedField id="signup-password" label={a.password} value="••••••••••••" />
            <button type="submit" name="step" value="confirm">
              {a.createAccount}
            </button>
          </form>
        </section>
        <section className="sf-panel">
          <h2>{a.signIn}</h2>
          <p>For a shopper who already has an account.</p>
          <form className="sf-form" method="post" action={signIn}>
            <LockedField id="signin-email" label={a.email} value={EXAMPLE_SHOPPER.email} />
            <LockedField id="signin-password" label={a.password} value="••••••••••••" />
            <button type="submit" name="do" value="sign-in">
              {a.signIn}
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
