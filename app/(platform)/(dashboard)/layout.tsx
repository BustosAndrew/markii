import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import { MobileNav } from "@/components/dashboard/mobile-nav";
import { MfaStepUpProvider } from "@/components/auth/mfa-step-up-provider";
import { AgentsHost } from "@/components/dashboard/agent-panel";
import { AgentsNavMenu } from "@/components/dashboard/agents-nav";
import { TimeZoneCookie } from "@/components/dashboard/time-zone-cookie";
import { TrialBanner } from "@/components/dashboard/trial-banner";
import { ThemeSwitch } from "@/components/theme-switch";
import { loadOrError } from "@/lib/api/load";
import { mfaPathForGate } from "@/lib/api/mfa-errors";
import { getMe, getMfaStatus } from "@/lib/api/server";
import { ApiClientError } from "@/lib/api/types";
import { closedNoticeFrom } from "@/lib/dismissed-notice";

/**
 * Applies to every segment beneath this layout. The whole dashboard resolves
 * the caller from `cookies()`, so none of it can ever be prerendered — saying
 * so up front stops Next attempting a static pass that throws
 * `DynamicServerError` on each page and litters the deploy log with failures
 * for routes that were always dynamic.
 */
export const dynamic = "force-dynamic";

/**
 * Identity is resolved **once here** and passed down, rather than fetched by the
 * sidebar and the mobile drawer separately. Both render the same org card, and
 * two independent fetches could briefly disagree about which org is active —
 * which is exactly the thing the card exists to state unambiguously.
 *
 * MFA is checked first. Every other authenticated call answers `403` until the
 * gate is clear, so rendering the shell without this would look like a broken
 * dashboard rather than a setup step.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Keep redirect() outside this try — Next's redirect throws, and catching it
  // would swallow the navigation and leave a merchant on a locked dashboard.
  let mfaStatus: Awaited<ReturnType<typeof getMfaStatus>> | null = null;
  try {
    mfaStatus = await getMfaStatus();
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) {
      redirect("/sign-in");
    }
    // Other failures fall through — getMe will surface them in the shell.
  }
  if (mfaStatus?.required) {
    const path = mfaPathForGate(mfaStatus.gate);
    if (path) redirect(`${path}?next=/dashboard`);
  }

  // Signed in and past MFA, yet refused: they belong to no organization.
  const { data: me } = await loadOrError(() =>
    getMe().catch((err) => {
      if (err instanceof ApiClientError && err.status === 401) return "no_organization" as const;
      throw err;
    }),
  );
  if (me === "no_organization") redirect("/invite");
  const closedNotice = me ? closedNoticeFrom(await cookies(), me.org.id) : null;

  return (
    <MfaStepUpProvider>
      <TimeZoneCookie />
      <AgentsHost>
        <div className="dashboard-app flex min-h-dvh flex-col bg-background text-foreground lg:flex-row">
          <MobileNav me={me} />
          <DashboardSidebar me={me} />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-40 hidden h-16 shrink-0 items-center justify-end gap-3 border-b border-border-nav bg-surface px-6 lg:flex">
              <AgentsNavMenu />
              <ThemeSwitch />
            </header>
            <main className="min-w-0 flex-1 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8">
              {/*
                Above the page, on every page. The reminder email can be unscheduled
                or bounce; this cannot — it renders from state derived on the request.
              */}
              {me?.standing ? (
                <TrialBanner standing={me.standing} orgId={me.org.id} closedNotice={closedNotice} />
              ) : null}
              {children}
            </main>
          </div>
        </div>
      </AgentsHost>
    </MfaStepUpProvider>
  );
}
