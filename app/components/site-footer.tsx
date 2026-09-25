import Link from "next/link";
import { CONTACT_EMAIL, CONTACT_IS_PLACEHOLDER } from "@/lib/legal";

const LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/cookies", label: "Cookies" },
];

/**
 * Rendered on every page, dashboard and legal alike.
 *
 * A policy page nobody can reach is the same as no policy page, and "reachable"
 * in practice means a persistent footer link rather than a URL someone has to be
 * told. It is a real <footer> landmark so a screen-reader user can jump to it.
 *
 * The contact line is suppressed while the address is still the placeholder,
 * because printing a fake mailto is worse than printing nothing.
 */
export function SiteFooter() {
  return (
    <footer className="border-t border-(--hair) px-4 py-4 text-xs text-slate-500 sm:px-6">
      <nav aria-label="Legal and about">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {LINKS.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="hover:text-slate-900 hover:underline">
                {link.label}
              </Link>
            </li>
          ))}
          {!CONTACT_IS_PLACEHOLDER && (
            <li>
              <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-slate-900 hover:underline">
                Contact
              </a>
            </li>
          )}
        </ul>
      </nav>
      <p className="mt-2 max-w-[70ch]">
        Job-market figures are measured from public job postings and are a sample,
        not a census. Curriculum figures cover only the countries named on the{" "}
        <Link href="/sources" className="underline hover:text-slate-900">
          data sources
        </Link>{" "}
        page. Nothing here is careers, financial or legal advice.
      </p>
    </footer>
  );
}
