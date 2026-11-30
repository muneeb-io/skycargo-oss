import Link from "next/link";

export const metadata = {
  title: "Terms of Service · SkyCargo OSS",
  description: "Terms of service for the SkyCargo OSS demo system.",
};

/**
 * Terms of Service — honest, short, demo-appropriate. This is an
 * open-source reference implementation with fictional data: the terms
 * state exactly what the service is and what it is not, without fake
 * legal boilerplate.
 */
export default function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs text-muted-foreground">
        <Link href="/" className="underline hover:text-foreground">Back to SkyCargo</Link>
      </p>
      <h1 className="mt-4 text-2xl font-bold tracking-tight">Terms of Service</h1>
      <p className="mt-1 text-sm text-muted-foreground">Effective: November 2026 (open-source release v2.0)</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <section className="space-y-2">
          <h2 className="text-base font-semibold">1. What this service is</h2>
          <p>
            SkyCargo OSS is an open-source Air Cargo Management System built for demonstration,
            training and self-hosting. The deployment you are looking at runs on fictional demo
            data: the airline (SkyCargo Express, SQX), its stations, partners, shipments and
            messages do not correspond to any real company.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">2. Acceptable use</h2>
          <p>
            You may browse the public tracking view, sign in with the provided demo roles, and
            exercise the API. You may not attempt to disrupt the service for other visitors,
            brute-force authentication endpoints, or use the deployment as infrastructure for
            anything unrelated to evaluating the software.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">3. No warranty</h2>
          <p>
            The software is provided under its open-source license, without warranty of any kind.
            It is not certified for live cargo operations: IATA messaging output (FWB, FHL, FSU)
            must be validated against your own test environment before connecting a production
            SITA or ONE Record endpoint.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">4. Demo accounts</h2>
          <p>
            Demo logins (admin, ops, agent, GHA roles) exist to demonstrate role-based access
            control. They carry no real credentials and must be removed before any real
            deployment. Data you create in this demo may be reset at any time.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">5. Your data and the API</h2>
          <p>
            The REST API is open for evaluation. Do not load personal data of real people into
            this demo system: it has no GDPR data-subject tooling and its database is a local
            demo store.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold">6. Changes</h2>
          <p>
            As an open-source project, the deployment can change or go offline at any time.
            The authoritative terms are the license in the repository root.
          </p>
        </section>
      </div>

      <p className="mt-10 text-xs text-muted-foreground">
        Questions: open an issue in the repository. See also the{" "}
        <Link href="/privacy" className="underline hover:text-foreground">Privacy Policy</Link>.
      </p>
    </main>
  );
}
