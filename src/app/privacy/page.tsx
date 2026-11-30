import Link from "next/link";

export const metadata = {
  title: "Privacy Policy · SkyCargo OSS",
  description: "Privacy policy for the SkyCargo OSS demo system.",
};

/**
 * Privacy Policy — states plainly what this demo stores and what it
 * never does (no telemetry, no cookies, no real personal data).
 */
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs text-muted-foreground">
        <Link href="/" className="underline hover:text-foreground">Back to SkyCargo</Link>
      </p>
      <h1 className="mt-4 text-2xl font-bold tracking-tight">Privacy Policy</h1>
      <p className="mt-1 text-sm text-muted-foreground">Effective: November 2026 (open-source release v2.0)</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <section className="space-y-2">
          <h2 className="text-base font-semibold">1. What we store</h2>
          <p>
            This demo keeps one preference in your browser localStorage: which demo role you
            switched to last (so the UI restores it on reload). It is not sent anywhere except
            as a role header to this same application when you make an API call.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">2. What we do not do</h2>
          <p>
            No analytics or telemetry. No advertising cookies. No third-party trackers. No
            email collection. The database is a local demo store seeded with fictional people
            and shipments.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">3. Demo accounts</h2>
          <p>
            The role switcher is a demonstration of access control, not real authentication.
            Anything you create while using a demo role (bookings, AWBs, messages) is stored
            in the local demo database and can be wiped by a database reset at any time.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">4. Server logs</h2>
          <p>
            The application server keeps short-lived operational logs (rate limiting counters,
            error diagnostics). Logs never contain passwords: password login uses salted
            scrypt verification and tokens are HMAC-signed session strings.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">5. If you self-host</h2>
          <p>
            Running the repository yourself makes you the data controller. Before accepting
            real user or shipment data, remove the demo seed, set a strong AUTH_SECRET, and
            disable demo mode (DEMO_AUTH) so role headers are never trusted.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">6. Contact</h2>
          <p>
            This deployment has no data-subject request process because it holds no personal
            data. For the software itself, open an issue in the repository.
          </p>
        </section>
      </div>

      <p className="mt-10 text-xs text-muted-foreground">
        See also the <Link href="/terms" className="underline hover:text-foreground">Terms of Service</Link>.
      </p>
    </main>
  );
}
