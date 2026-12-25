"use client";

import { useState, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Button, ButtonLink } from "@/components/ui/button";
import { signOut } from "@/lib/api/auth";
import {
  acceptInvitation,
  createOwnOrganization,
  type Invitation,
  type InvitationDetail,
  type MyInvitations,
} from "@/lib/api/invitations";
import { ROLE_LABEL } from "@/lib/api/org";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md items-center px-6 py-12">
      <div className="w-full rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-[var(--shadow-sm)]">
        <div className="mb-6 flex items-center gap-3">
          <Logo size={32} />
          <p className="text-base font-semibold tracking-tight text-foreground">markii</p>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words text-foreground">{title}</h1>
        <div className="mt-3 space-y-4 text-sm leading-6 text-muted">{children}</div>
      </div>
    </div>
  );
}

/**
 * Runs one thing at a time and shows why it failed. Finishes with a full page
 * load rather than a client navigation: which organization is active lives in a
 * cookie, and everything already rendered was drawn for the old one.
 */
function useStep() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(key: string, fn: () => Promise<unknown>, then: string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      window.location.assign(then);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That did not work. Try again.");
      setBusy(null);
    }
  }
  const problem = (
    <p aria-live="polite" className="text-error-text empty:hidden">
      {error}
    </p>
  );
  return { busy, run, problem };
}

export function InvitationCard({ invitation }: { invitation: InvitationDetail }) {
  const { busy, run, problem } = useStep();
  const { id, orgName, role, email, signedInAs, emailMatches } = invitation;
  const title = `Join ${orgName}`;

  if (!signedInAs) {
    return (
      <Card title={title}>
        <p>
          You have been invited as {ROLE_LABEL[role]}. Use{" "}
          <span className="font-medium break-words text-foreground">{email}</span> to continue.
        </p>
        <div className="flex flex-col gap-2">
          <ButtonLink href={`/sign-up?invite=${encodeURIComponent(id)}`}>
            Create an account
          </ButtonLink>
          <ButtonLink href={`/sign-in?invite=${encodeURIComponent(id)}`} variant="secondary">
            I already have an account
          </ButtonLink>
        </div>
      </Card>
    );
  }

  if (!emailMatches) {
    return (
      <Card title={title}>
        <p>
          This invitation is for <span className="font-medium break-words text-foreground">{email}</span>, and you are
          signed in as <span className="font-medium break-words text-foreground">{signedInAs}</span>.
        </p>
        <Button disabled={busy !== null} onClick={() => void run("out", () => signOut(), `/invite/${id}`)}>
          {busy ? "Signing out…" : "Sign out and use the invited address"}
        </Button>
        {problem}
      </Card>
    );
  }

  return (
    <Card title={title}>
      <p>
        You have been invited as {ROLE_LABEL[role]}. You are signed in as{" "}
        <span className="font-medium break-words text-foreground">{signedInAs}</span>.
      </p>
      <Button disabled={busy !== null} onClick={() => void run("join", () => acceptInvitation(id), "/dashboard")}>
        {busy ? "Joining…" : `Join ${orgName}`}
      </Button>
      {problem}
    </Card>
  );
}

export function InvitationGone() {
  return (
    <Card title="This invitation is no longer open">
      <p>It was cancelled, or it has already been accepted. Ask the person who invited you to send another.</p>
      <ButtonLink href="/dashboard" variant="secondary">
        Go to the dashboard
      </ButtonLink>
    </Card>
  );
}

/** For someone signed in without an organization: what they were invited to, or one of their own. */
export function InvitationList({ mine }: { mine: MyInvitations }) {
  const { busy, run, problem } = useStep();
  const none = mine.items.length === 0;

  return (
    <Card title={none ? "You are not in an organization" : "You have been invited"}>
      {mine.items.map((i: Invitation) => (
        <div key={i.id} className="rounded-[var(--radius-control)] border border-border p-4">
          <p className="font-medium break-words text-foreground">{i.orgName}</p>
          <p>{ROLE_LABEL[i.role]}</p>
          <Button
            className="mt-3"
            disabled={busy !== null}
            onClick={() => void run(i.id, () => acceptInvitation(i.id), "/dashboard")}
          >
            {busy === i.id ? "Joining…" : "Join"}
          </Button>
        </div>
      ))}
      {none ? (
        <p>
          Nobody has an open invitation for <span className="break-words text-foreground">{mine.email}</span>. If you
          expected one, ask them to send it to this address.
        </p>
      ) : null}
      {mine.hasOrganization ? (
        <ButtonLink href="/dashboard" variant="secondary">
          Go to the dashboard
        </ButtonLink>
      ) : (
        <div className="space-y-2">
          <p>You can also start your own organization, with its own free month.</p>
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={() => void run("own", () => createOwnOrganization(), "/dashboard")}
          >
            {busy === "own" ? "Creating…" : "Create my own organization"}
          </Button>
        </div>
      )}
      {problem}
      <button
        type="button"
        className="text-muted underline underline-offset-2 hover:text-foreground"
        disabled={busy !== null}
        onClick={() => void run("out", () => signOut(), "/sign-in")}
      >
        Sign out
      </button>
    </Card>
  );
}

/** A session this page cannot use. Signing out first, because `/sign-in` sends a live session away again. */
export function InvitationSignIn() {
  const { busy, run, problem } = useStep();
  return (
    <Card title="Sign in to see your invitations">
      <Button disabled={busy !== null} onClick={() => void run("out", () => signOut(), "/sign-in")}>
        Sign in
      </Button>
      {problem}
    </Card>
  );
}
