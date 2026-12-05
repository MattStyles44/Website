import type { Metadata } from "next";
import { Barlow, Barlow_Semi_Condensed } from "next/font/google";
import type { ReactNode } from "react";

import { basisOpenGraph, paginas } from "@/content/paginas";
import { site } from "@/content/site";
import { env, isProductie } from "@/env";

import "./globals.css";

// Zelf gehost via next/font: bezoekers laden niets bij Google.
const barlow = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-barlow",
});

const barlowSemiCondensed = Barlow_Semi_Condensed({
  subsets: ["latin"],
  weight: ["600", "700"],
  display: "swap",
  variable: "--font-barlow-semi-condensed",
});

export const metadata: Metadata = {
  metadataBase: new URL(env.APP_URL),
  title: {
    template: `%s | ${site.naam} Groningen`,
    default: paginas.home.titel,
  },
  description: paginas.home.omschrijving,
  openGraph: basisOpenGraph,
  // Previews en testservers niet in Google; de productiesite wel.
  robots: isProductie(env) ? undefined : { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="nl"
      className={`${barlow.variable} ${barlowSemiCondensed.variable} h-full antialiased`}
    >
      {/* Kop en voet staan in (site)/layout.tsx; /beheer heeft een eigen layout. */}
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
