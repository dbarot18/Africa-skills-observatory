import Link from "next/link";
import { BrandMark } from "@/app/components/brand-mark";
import { SiteFooter } from "@/app/components/site-footer";
import { CONTACT_IS_PLACEHOLDER, LEGAL_LAST_UPDATED } from "@/lib/legal";

/**
 * The legal pages sit OUTSIDE the dashboard shell on purpose.
 *
 * That shell carries a country filter, a sync button and a docked copilot — a
 * whole analytics apparatus that is noise on a policy page, and in the copilot's
 * case actively wrong: the privacy page explains what the copilot sends to a
 * third party, and rendering the copilot beside that explanation invites someone
 * to use it before they have finished reading. A single centred column, one
 * link back, nothing else.
 *
 * These are server components with no client boundary, so this route group ships
 * no JavaScript beyond the framework's own.
 */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-(--page)">
      <a href="#legal-content" className="skip-link">
        Skip to content
      </a>

      <header className="border-b border-(--hair) px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-slate-900 hover:opacity-80"
        >
          <BrandMark className="h-8 w-8 shrink-0" />
          <span className="font-heading text-[17px] font-bold">Skills Observatory</span>
        </Link>
      </header>

      {/* The column is wide because the privacy page now lays out a contents
          rail beside its text. Terms and cookies stay readable inside it
          regardless: .legal-prose caps itself at 72ch. */}
      <main id="legal-content" className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-8 sm:px-6 sm:py-12">
        {CONTACT_IS_PLACEHOLDER && (
          <p
            role="alert"
            className="mb-8 max-w-[72ch] border border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <strong>Not ready to publish.</strong> These pages still carry a
            placeholder contact address. Set <code>CONTACT_EMAIL</code> and{" "}
            <code>OPERATOR</code> in <code>lib/legal.ts</code> before this site goes
            in front of the public — a policy with no reachable operator does not do
            the job it exists to do.
          </p>
        )}

        {children}

        <p className="legal-updated mt-12 border-t border-(--hair) pt-4">
          Last updated · {LEGAL_LAST_UPDATED}
        </p>
      </main>

      <SiteFooter />
    </div>
  );
}
