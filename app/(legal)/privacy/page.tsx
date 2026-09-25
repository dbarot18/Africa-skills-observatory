import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, CONTACT_IS_PLACEHOLDER, OPERATOR } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy · Skills Observatory",
  description: "What this site collects, what it does not, and who it sends data to.",
};

/**
 * Every claim below was checked against the code, not assumed. The short
 * version — no accounts, no analytics, no cookies, no stored prompts — is true
 * because the features that would need those do not exist, so the honest policy
 * is a short one. See lib/legal.ts for the list of changes that would make it
 * stale.
 *
 * The LAYOUT changed and the WORDING did not. Every sentence below is the same
 * sentence it was in the single-column version; the hero, summary grid,
 * contents rail and card sets only decide where it sits. That distinction
 * matters more on this page than on any other — a redesign that quietly
 * rephrases a policy changes what the site has promised, and nobody reviewing a
 * stylesheet would catch it.
 *
 * Still a server component with no client boundary; see the route group's
 * layout. The contents rail is anchors plus CSS `position: sticky`, with no
 * scroll-spy: highlighting the section you are in needs a scroll listener, and
 * that is not worth making the privacy page the only page that hydrates.
 */

const SUMMARY = [
  {
    tone: "no",
    title: "Personal details",
    body: "We do not ask you for your name, email address or any other personal detail.",
  },
  {
    tone: "no",
    title: "Cookies & trackers",
    body: "We set no cookies and run no analytics or advertising trackers.",
  },
  {
    tone: "no",
    title: "Browser storage",
    body: "Two small display preferences are stored in your own browser and never sent to us.",
  },
  {
    tone: "caution",
    title: "AI features",
    body:
      "If you use the AI Copilot or the AI Job Parser, the text you type is sent to a third-party AI provider to produce an answer. It is not stored by this site.",
  },
] as const;

const CONTENTS = [
  { slug: "collect", label: "Information we collect" },
  { slug: "basis", label: "Lawful basis" },
  { slug: "recipients", label: "Who we send data to" },
  { slug: "retention", label: "How long we keep things" },
  { slug: "rights", label: "Your rights" },
  { slug: "other", label: "Children, security, changes" },
  { slug: "contact", label: "Contact" },
];

export default function PrivacyPage() {
  return (
    <article>
      <header className="legal-hero">
        <p className="legal-eyebrow">Legal</p>
        <h1>Privacy Policy</h1>
        <p className="lead">
          This site is a public research dashboard. It has no accounts, no logins
          and no advertising, and it does not track you between visits. The
          sections below describe exactly what happens to data when you use it.
        </p>
      </header>

      <section
        aria-labelledby="short-version"
        className="border-b border-(--hair) py-(--space-8)"
      >
        <h2 id="short-version" className="legal-label">
          The short version
        </h2>
        <div className="legal-summary">
          {SUMMARY.map((item) => (
            <div key={item.title} className="legal-summary-card">
              <h3>
                <span
                  aria-hidden
                  className={`legal-chip ${
                    item.tone === "caution" ? "legal-chip-caution" : "legal-chip-no"
                  }`}
                >
                  {item.tone === "caution" ? "!" : "✕"}
                </span>
                {item.title}
              </h3>
              <p>{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="legal-layout">
        <aside className="legal-toc">
          <p className="legal-label">On this page</p>
          <nav aria-label="Sections of this policy">
            {CONTENTS.map((item) => (
              <a key={item.slug} href={`#${item.slug}`}>
                {item.label}
              </a>
            ))}
          </nav>
        </aside>

        <div className="legal-body">
          <section id="collect" aria-labelledby="collect-h">
            <h2 id="collect-h">Information we collect</h2>

            <h3>Information you give us</h3>
            <p>
              There are no sign-up, contact or subscription forms on this site, so
              in ordinary use you give us nothing at all. The only places you can
              type are:
            </p>
            <dl className="legal-defs">
              <div>
                <dt>The AI Copilot</dt>
                <dd>A question about the dataset.</dd>
              </div>
              <div>
                <dt>The AI Job Parser</dt>
                <dd>The address of a public job-listing page you want read.</dd>
              </div>
              <div>
                <dt>Search and filter boxes</dt>
                <dd>
                  A country or employer name. These are handled entirely in your
                  browser or as an ordinary query to our own database, and are not
                  recorded.
                </dd>
              </div>
            </dl>
            <div className="legal-callout">
              <span aria-hidden className="legal-chip legal-chip-caution">
                !
              </span>
              <p>
                Please do not type personal information about yourself or anyone
                else into the Copilot or the Parser. Neither needs it, and neither
                is designed to receive it.
              </p>
            </div>

            <h3>Information collected automatically</h3>
            <p>
              We run no analytics. Our hosting provider and our database provider
              keep ordinary technical logs — the kind every web server keeps,
              typically including IP address, timestamp, the page requested and
              your browser&rsquo;s user-agent string. These exist so the service
              can be operated and abuse investigated. We do not combine them with
              anything else, do not use them to build a profile of you, and do not
              sell or share them.
            </p>

            <h3>The job-market data itself</h3>
            <p>
              The figures on this site are compiled from public job postings
              collected from public job boards and public APIs. Those records
              describe <em>vacancies and employers</em> — job title, employer
              name, location, technologies, advertised salary. They are not about
              site visitors, and we do not seek out postings that identify a named
              individual. If a posting we have collected identifies you and you
              would like it removed, write to us and we will remove it.
            </p>
          </section>

          <section id="basis" aria-labelledby="basis-h">
            <h2 id="basis-h">Why we are allowed to process it</h2>
            <p>
              Where the UK GDPR or EU GDPR applies, our lawful basis is legitimate
              interests: operating a public research dashboard on labour-market
              and education data, and keeping it secure and available. Because we
              ask for no personal data, there is no consent to give and nothing to
              withdraw. Our use of browser storage is limited to what is strictly
              necessary to provide the features you asked for, which is why no
              consent banner is shown — the{" "}
              <Link href="/cookies">cookie policy</Link> explains this in full.
            </p>
          </section>

          <section id="recipients" aria-labelledby="recipients-h">
            <h2 id="recipients-h">Who we send data to</h2>
            <p>
              We do not sell data and we do not share it for advertising. Data
              reaches third parties in only these ways:
            </p>
            <dl className="legal-recipients">
              <div>
                <dt>
                  <span className="legal-recipient-kind">Hosting</span>
                  <strong>Our hosting provider (Netlify)</strong>
                </dt>
                <dd>
                  Serves every page and keeps the request logs described above.
                </dd>
              </div>
              <div>
                <dt>
                  <span className="legal-recipient-kind">Storage</span>
                  <strong>Our database provider</strong>
                </dt>
                <dd>Stores the job-market records.</dd>
              </div>
              <div>
                <dt>
                  <span className="legal-recipient-kind legal-recipient-kind-onuse">
                    Only on use
                  </span>
                  <strong>An AI model provider</strong>
                </dt>
                <dd>
                  Receives the text of Copilot questions and Parser URLs, and only
                  when you actively use those two features. Which provider this is
                  depends on how the site is configured; the Copilot page names it
                  in its own notice before you type. Your text is subject to that
                  provider&rsquo;s retention terms, which are outside our control.
                  This is why the Copilot warns you not to enter personal or
                  confidential information.
                </dd>
              </div>
            </dl>
            <p>
              These providers operate internationally, so a request may be
              processed outside your country.
            </p>
          </section>

          <section id="retention" aria-labelledby="retention-h">
            <h2 id="retention-h">How long we keep things</h2>
            <p>
              Copilot questions and Parser URLs are held in memory for the length
              of the request and then discarded — the site has no table to store
              them in. Job postings are kept for as long as they are useful to the
              analysis. Provider logs are kept according to those providers&rsquo;
              own retention schedules.
            </p>
          </section>

          <section id="rights" aria-labelledby="rights-h">
            <h2 id="rights-h">Your rights</h2>
            <p>
              Depending on where you live, you may have the right to ask what
              personal data we hold about you, to have it corrected or deleted, to
              object to our processing it, and to complain to a data protection
              regulator — in the UK, the Information Commissioner&rsquo;s Office.
              In practice we expect to hold nothing about you at all, and will say
              so plainly if that is the answer.
            </p>
          </section>

          <section id="other" className="legal-trio">
            <div>
              <h2>Children</h2>
              <p>
                This site is aimed at researchers, educators and policymakers. It
                is not directed at children, and it knowingly collects nothing
                from them.
              </p>
            </div>
            <div>
              <h2>Security</h2>
              <p>
                The site is served over HTTPS. Because we hold no accounts, no
                passwords and no personal records, there is no store of personal
                data here to breach.
              </p>
            </div>
            <div>
              <h2>Changes</h2>
              <p>
                If this policy changes we will update the date at the foot of this
                page. Material changes will be summarised at the top.
              </p>
            </div>
          </section>

          <section id="contact" aria-labelledby="contact-h" className="legal-contact">
            <h2 id="contact-h">Contact</h2>
            {CONTACT_IS_PLACEHOLDER ? (
              <p>
                <em>
                  A contact address has not been set yet. It must be filled in
                  before this site is published.
                </em>
              </p>
            ) : (
              <p>
                For any privacy question, or to ask for a posting to be removed,
                write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
                The site is operated by {OPERATOR}.
              </p>
            )}
          </section>
        </div>
      </div>
    </article>
  );
}
