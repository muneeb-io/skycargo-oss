import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // SECURITY: browser-side source maps stay OFF in production builds
  // (default, made explicit) — shipping .map files would re-expose the
  // component tree and any embedded config to anyone with devtools.
  productionBrowserSourceMaps: false,
  // PERF (fast loading on slow links): gzip every text response the
  // standalone server emits (JS/CSS/HTML/JSON/SVG). Combined with route
  // splitting this is the biggest wire-size lever: the app shell drops
  // from ~512 KB to well under 150 KB of compressed JS.
  compress: true,
  poweredByHeader: false,
  // PERF: tree-shake barrel packages aggressively — lucide-react alone
  // would otherwise drag hundreds of icon modules through every chunk.
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "date-fns",
      "@tanstack/react-query",
      "@tanstack/react-table",
      "react-markdown",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-select",
      "@radix-ui/react-dialog",
      "@radix-ui/react-popover",
      "@radix-ui/react-tabs",
    ],
  },
  async headers() {
    // DEV-only relaxation: React's dev overlay / HMR needs eval() — without
    // it every dev session shows a CSP "1 Issue" badge. Production keeps
    // eval banned (strict, no relaxation).
    const devEval = process.env.NODE_ENV !== 'production' ? " 'unsafe-eval'" : ''
    return [
      {
        // PENTEST-FIX R5-P4: baseline security headers on EVERY response.
        // nosniff kills MIME-confusion; DENY kills clickjacking frames;
        // strict-origin-when-cross-origin stops URL/token leakage via
        // Referer; Permissions-Policy removes device APIs the app never
        // uses. CSP (below) allows the inline bootstrap Next.js requires.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
              `script-src 'self' 'unsafe-inline'${devEval}; font-src 'self'; connect-src 'self'; ` +
              "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; " +
              "form-action 'self'; frame-ancestors 'none'",
          },
        ],
      },
      {
        // Self-hosted woff2 fonts: keep them on the device — repeat visits
        // on slow links must never re-download typography. Filenames are
        // static, so a modest fresh window + long SWR window is safe.
        source: "/fonts/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=2592000" },
        ],
      },
      {
        source: "/logo.svg",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
      {
        // The service worker itself must always revalidate so an updated
        // perf layer ships without a version bump.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  // Aviator studio (bible-strong-avatar-lab) is built as static assets into
  // public/aviator. Next.js serves files by exact path only — map the bare
  // directory URL to its index.html so /aviator opens the studio directly.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/aviator", destination: "/aviator/index.html" },
        { source: "/aviator/", destination: "/aviator/index.html" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
