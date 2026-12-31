"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import {
  isAuthApiLive,
  requestPasswordReset,
  signIn,
  signUp,
} from "@/lib/api/auth";
import { isPlannedError } from "@/lib/api/planned";

type AuthMode = "sign-in" | "sign-up" | "reset-password";

const copy: Record<
  AuthMode,
  {
    title: string;
    description: string;
    submitLabel: string;
    secondary: { href: string; label: string };
  }
> = {
  "sign-in": {
    title: "Sign in",
    description: "Sign in to your Markii merchant account.",
    submitLabel: "Sign in",
    secondary: { href: "/sign-up", label: "Create account" },
  },
  "sign-up": {
    title: "Create account",
    description: "Create a merchant account to start selling.",
    submitLabel: "Create account",
    secondary: { href: "/sign-in", label: "Already have an account?" },
  },
  "reset-password": {
    title: "Reset password",
    description: "We will email a reset link if an account exists for that address.",
    submitLabel: "Send reset link",
    secondary: { href: "/sign-in", label: "Back to sign in" },
  },
};

export function AuthForm({
  mode,
  invitation = null,
}: {
  mode: AuthMode;
  /** Arriving from a team invitation, which only this address can accept. */
  invitation?: { id: string; email: string; orgName: string } | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState(invitation?.email ?? "");
  const afterMfa = `/mfa?next=${encodeURIComponent(invitation ? `/invite/${invitation.id}` : "/dashboard")}`;
  const invite = invitation ? `?invite=${encodeURIComponent(invitation.id)}` : "";
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const content = useMemo(() => copy[mode], [mode]);
  const live = isAuthApiLive();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    setPending(true);

    try {
      // Every branch posts to Markii's own origin; the server sets the
      // httpOnly session cookie (D30). No Supabase call from the browser.
      if (mode === "sign-in") {
        await signIn({ email, password });
        // MFA is a second step — /mfa reads the gate and sends enroll or challenge.
        router.replace(afterMfa);
        router.refresh();
      } else if (mode === "sign-up") {
        const result = await signUp({ email, password, name: name.trim() || undefined });
        if (result.emailConfirmationRequired) {
          setMessage(
            "Account created. Check your inbox to confirm your email, then sign in.",
          );
        } else {
          router.replace(afterMfa);
          router.refresh();
        }
      } else {
        await requestPasswordReset({ email });
        setMessage(
          "If an account exists for that address, a reset link is on its way.",
        );
      }
    } catch (caught) {
      if (isPlannedError(caught)) {
        setError("Merchant sign-in isn’t available on this deployment yet. Nothing was submitted.");
      } else if (caught instanceof Error) {
        setError(caught.message);
      } else {
        setError("Request failed. Try again.");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md items-center px-6 py-12">
      <div className="w-full rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-[var(--shadow-sm)]">
        <div className="mb-6 flex items-center gap-3">
          <Logo size={32} />
          <div>
            <p className="text-base font-semibold tracking-tight text-foreground">markii</p>
            <p className="text-sm text-muted">Merchant auth</p>
          </div>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{content.title}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          {invitation ? `To join ${invitation.orgName}, use the address you were invited with.` : content.description}
        </p>

        {!live ? (
          <div className="mt-6 rounded-[var(--radius-control)] border border-border bg-surface-elevated p-4 text-sm leading-6 text-muted">
            <p>Merchant auth isn’t available on this deployment yet.</p>
          </div>
        ) : null}

        <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
          <fieldset disabled={!live || pending} className="space-y-4">
            {mode === "sign-up" ? (
              <div>
                <Label htmlFor="name">Name or company</Label>
                <Input
                  id="name"
                  name="name"
                  type="text"
                  autoComplete="organization"
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
                <p className="mt-1.5 text-xs text-muted">
                  How you appear on the account. A person or a company — you can
                  change it later.
                </p>
              </div>
            ) : null}

            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                readOnly={invitation !== null}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>

            {mode !== "reset-password" ? (
              <div>
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </div>
            ) : null}

            {mode === "sign-up" ? (
              <p className="text-sm leading-6 text-muted">
                By creating an account you agree to Markii’s{" "}
                <Link href="/terms" target="_blank" className="font-medium text-brand hover:text-brand-hover">Terms of Service</Link> and{" "}
                <Link href="/refunds" target="_blank" className="font-medium text-brand hover:text-brand-hover">Refund Policy</Link>. The{" "}
                <Link href="/privacy" target="_blank" className="font-medium text-brand hover:text-brand-hover">Privacy Policy</Link> says how we use your information.
              </p>
            ) : null}

            <Button type="submit" className="w-full">
              {pending ? "Working..." : content.submitLabel}
            </Button>
          </fieldset>

          <p aria-live="polite" className="empty:hidden">
            {error ? <span className="text-sm text-error-text">{error}</span> : null}
            {message ? <span className="text-sm text-success-text">{message}</span> : null}
          </p>
        </form>

        <div className="mt-6 flex items-center justify-between gap-3 text-sm">
          <Link href={`${content.secondary.href}${invite}`} className="text-muted hover:text-foreground">
            {content.secondary.label}
          </Link>
          {mode !== "reset-password" ? (
            <Link href="/reset-password" className="text-muted hover:text-foreground">
              Forgot password?
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
