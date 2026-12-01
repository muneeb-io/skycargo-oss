import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { PwaRegister } from "@/components/cargo/pwa-register";

// Typography: IBM Plex Sans (UI) + IBM Plex Mono (codes, Type B addresses,
// telemetry). Chosen deliberately over the AI-default Inter/Geist/Space
// Grotesk trio; Plex's industrial character fits cargo-ops surfaces, and
// self-hosted woff2 keeps the build hermetic (no font CDN at runtime).
const plexSans = localFont({
  src: [
    { path: "../../public/fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../public/fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../public/fonts/ibm-plex-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = localFont({
  src: [
    { path: "../../public/fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/ibm-plex-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SkyCargo OSS · Air Cargo Management System",
  description:
    "Open-source, modular Air Cargo Management System for low-cost and small-scale airlines. IATA C-IMP, e-AWB (FWB/FHL/FSU), SSIM ingestion, M/N/Q rating engine, ULD & load control, NOTOC (DGR).",
  keywords: ["air cargo", "IATA", "AWB", "e-AWB", "FWB", "FSU", "SSIM", "NOTOC", "airline", "freight", "open source"],
  icons: {
    icon: "/logo.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* THEME BOOT · applies the persisted appearance (light/dark/system)
            and accent theme BEFORE first paint — a dark-mode user never sees
            a white flash. Mirrors ThemeToggle.tsx storage keys exactly. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('skycargo-theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);var a=localStorage.getItem('skycargo-accent');if(a&&a!=='ink')document.documentElement.dataset.accent=a}catch(e){}`,
          }}
        />
      </head>
      <body
        suppressHydrationWarning
        className={`${plexSans.variable} ${plexMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
        <PwaRegister />
      </body>
    </html>
  );
}
