"use client";

import { useEffect, useState } from "react";
import { loadConnectAndInitialize, type StripeConnectInstance } from "@stripe/connect-js";
import {
  ConnectAccountManagement,
  ConnectAccountOnboarding,
  ConnectComponentsProvider,
  ConnectNotificationBanner,
  ConnectPayments,
  ConnectPayouts,
  ConnectTaxRegistrations,
  ConnectTaxSettings,
} from "@stripe/react-connect-js";
import { openManagedSession } from "@/lib/api/payments";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { stripeColors } from "@/components/dashboard/stripe-browser";
import { useTheme } from "@/components/theme-switch";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";

const { light, dark } = stripeColors;

const appearances = {
  light: { variables: { colorPrimary: light.primary } },
  dark: {
    variables: {
      colorPrimary: dark.primary,
      colorBackground: dark.background,
      colorText: dark.text,
      colorSecondaryText: dark.secondary,
      colorDanger: dark.danger,
      colorBorder: dark.border,
      formBackgroundColor: dark.background,
      offsetBackgroundColor: dark.hover,
      buttonSecondaryColorBackground: dark.hover,
      buttonSecondaryColorText: dark.text,
      actionPrimaryColorText: dark.danger,
    },
  },
};

const VIEWS = [
  ["payouts", "Payouts"],
  ["payments", "Payments and disputes"],
  ["account", "Account and bank details"],
  ["tax", "Tax"],
] as const;

/**
 * Stripe's own screens for the account Markii opened (D56), mounted in the
 * dashboard. Identity documents and bank details are typed into Stripe's
 * frames and never reach Markii.
 *
 * Loaded on demand: opening a session asks for a fresh second factor, so it
 * happens when the merchant asks for it, not on every visit to Payments.
 */
export default function ManagedStripeScreens({
  onboarding,
  onExit,
}: {
  onboarding: boolean;
  onExit: () => void;
}) {
  const theme = useTheme();
  const [connect, setConnect] = useState<StripeConnectInstance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("payouts");

  useEffect(() => {
    let live = true;
    openManagedSession()
      .then((first) => {
        if (!live) return;
        let unused: string | null = first.clientSecret;
        setConnect(
          loadConnectAndInitialize({
            publishableKey: first.publishableKey,
            // Stripe asks again when a session expires; each secret is used once.
            fetchClientSecret: async () => {
              const secret = unused ?? (await openManagedSession()).clientSecret;
              unused = null;
              return secret;
            },
          }),
        );
      })
      .catch((err) => {
        if (live) setError(publicErrorMessage(err, "Could not open your account."));
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    connect?.update({ appearance: appearances[theme] });
  }, [connect, theme]);

  if (error) return <FieldError>{error}</FieldError>;
  if (!connect) return <p className="text-sm text-muted">Opening Stripe…</p>;

  return (
    <ConnectComponentsProvider connectInstance={connect}>
      <div className="space-y-4">
        <ConnectNotificationBanner />
        {onboarding ? (
          <ConnectAccountOnboarding onExit={onExit} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {VIEWS.map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  variant={view === id ? "secondary" : "ghost"}
                  aria-pressed={view === id}
                  onClick={() => setView(id)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {view === "payouts" ? <ConnectPayouts /> : null}
            {view === "payments" ? <ConnectPayments /> : null}
            {view === "account" ? <ConnectAccountManagement /> : null}
            {view === "tax" ? (
              <>
                <ConnectTaxSettings />
                <ConnectTaxRegistrations />
              </>
            ) : null}
          </>
        )}
      </div>
    </ConnectComponentsProvider>
  );
}
