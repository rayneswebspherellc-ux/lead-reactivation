import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lead Reactivation | RaynesWebSphere",
  description: "Find the old leads worth contacting again, from your own chat history.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Browser bar colour: --rws-bg (metadata cannot read CSS variables).
  themeColor: "#000000",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading the request makes each page view render fresh, so the CSP nonce
  // set in proxy.ts is applied to Next's own scripts.
  await headers();
  return (
    <html lang="en">
      <head>
        {/* Brand fonts (same as the website). A <link>, because a CSS @import was dropped from the production build. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- root layout: every page gets it */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=IBM+Plex+Mono:wght@400;500;600&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
