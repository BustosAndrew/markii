import type { Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { themeScript } from "@/lib/theme";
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
 *
 * `themed` turns on light/dark/auto (D63) and is for Markii's own pages only: a
 * storefront looks the way its merchant designed it, and its CSP would refuse
 * the script.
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

export function RootHtml({ lang, themed = false, children }: {
  lang: string;
  themed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <html
      lang={lang}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // The script below adds attributes to this element before React sees it.
      suppressHydrationWarning={themed}
    >
      {themed ? (
        <head>
          <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        </head>
      ) : null}
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
