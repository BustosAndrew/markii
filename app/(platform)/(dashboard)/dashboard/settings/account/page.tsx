import { getMe, listSessions } from "@/lib/api/server";
import { loadOrError } from "@/lib/api/load";
import { canWriteOrg, reachesAllStores } from "@/lib/api/org";
import { SettingsShell } from "@/components/dashboard/settings-shell";
import { CloseAccount } from "@/components/dashboard/close-account";
import { CurrencyForm } from "@/components/dashboard/currency-form";
import { EmailChangeForm } from "@/components/dashboard/email-change-form";
import { OrgNameForm } from "@/components/dashboard/org-name-form";
import { SessionsPanel } from "@/components/dashboard/sessions-panel";
import { UsernameForm } from "@/components/dashboard/username-form";
import { ThemeSwitch } from "@/components/theme-switch";
import { FetchError } from "@/components/dashboard/fetch-error";

/**
 * Settings → Account (§16).
 *
 * Personal identity and security: username, email, the caller's own devices.
 * Organization name and currency (D135) are here too when the role can write
 * them — it is the company name, not a second username. Staff and tokens stay on Team. The color theme
 * is this browser's, not the account's, so nothing about it is saved here.
 * Closing the whole account is last, and only its owner sees it (D70).
 */
export default async function SettingsAccountPage() {
  const [me, sessions] = await Promise.all([
    loadOrError(() => getMe()),
    loadOrError(() => listSessions()),
  ]);

  return (
    <SettingsShell
      title="Account"
      description="Your username, login address, currency, color theme, and the browsers you are signed in on."
    >
      <div className="space-y-6">
        <UsernameForm currentName={me.data?.user.name ?? null} />

        {me.data && canWriteOrg(me.data.role) && reachesAllStores(me.data.storeIds) ? (
          <>
            <OrgNameForm currentName={me.data.org.name} />
            <CurrencyForm
              currentCurrency={me.data.org.currency}
              held={me.data.standing.state === "suspended" || me.data.standing.state === "closed"}
            />
          </>
        ) : null}

        <EmailChangeForm currentEmail={me.data?.user.email ?? null} />

        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
          <h2 className="text-base font-medium text-foreground">Appearance</h2>
          <p className="mt-1 mb-4 text-sm leading-6 text-muted">
            Auto matches this device. Your choice is saved in this browser and does not change how
            your stores look to shoppers.
          </p>
          <ThemeSwitch labels />
        </section>

        {!sessions.data ? (
          <FetchError
            title="Sessions unavailable"
            message={sessions.error ?? "Signed-in devices could not be loaded."}
          />
        ) : (
          <SessionsPanel sessions={sessions.data.items} />
        )}

        {me.data && me.data.org.ownerId === me.data.user.id ? (
          <CloseAccount orgName={me.data.org.name} standing={me.data.standing} />
        ) : null}
      </div>
    </SettingsShell>
  );
}
