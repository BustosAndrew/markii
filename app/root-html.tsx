import type { Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

/**
 * The `<html>` and `<body>` every root layout draws (D55).
 *
 * There are two root layouts — the platform's (`app/(platform)/layout.tsx`)
 * and the storefront's (`app/%5Fsites/[site]/layout.tsx`) — because a
 * storefront's `<html lang>` is the shopper's language, which only a layout
 * under `[site]` can know. Fonts, global CSS and the viewport live here once so
 * the two cannot drift apart; a storefront renders exactly as it did under the
 * single root layout this replaced.
 */

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// `viewportFit: "cover"` is what gives `env(safe-area-inset-*)` a non-zero value
// on notched devices — without it the dashboard's safe-area padding is a no-op.
export const rootViewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export function RootHtml({ lang, children }: { lang: string; children: React.ReactNode }) {
  return (
    <html lang={lang} className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
