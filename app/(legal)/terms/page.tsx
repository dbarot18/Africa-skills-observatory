import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, CONTACT_IS_PLACEHOLDER, OPERATOR } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms & Conditions · Skills Observatory",
  description: "The terms for using this site, and the limits of what its figures mean.",
};

/**
 * The accuracy section is the substantive one.
 *
 * This site's output is not a product listing — it is a set of measured claims
 * about national education systems and labour markets ("this country's
 * curriculum covers 23.2% of measured technology demand"). Those are claims
 * about identifiable institutions, and the defensible position is the one the
 * codebase already takes internally: state the scope, state the sampling, and
 * never let a scope artefact read as a finding about a country. CLAUDE.md's
 * rules 6, 11, 12 and 14 are the engineering form of the same commitment, and
 * the wording here deliberately mirrors them rather than inventing a softer
 * story for the public page.
 */
export default function TermsPage() {
  return (
    <article className="legal-prose">
      <h1>Terms &amp; Conditions</h1>

      <p className="lead">
        By using this site you agree to these terms. If you do not agree, please
        do not use it.
      </p>

      <h2>What this site is</h2>
      <p>
        Skills Observatory is a free, public research dashboard. It compares skill
        demand measured from public job postings against publicly published
        national curriculum documents, to show where the two diverge. It is a
        research tool and nothing more.
      </p>

      <h2>What the figures mean, and what they do not</h2>
      <p>
        This is the most important section on the page. Please read it before
        quoting any number from this site.
      </p>
      <ul>
        <li>
          <strong>Job postings are a sample, not a census.</strong> They are what
          our collectors happened to gather from public job boards. One country
          having more postings than another reflects our sources, not the relative
          size of the two labour markets.
        </li>
        <li>
          <strong>Curriculum coverage exists for only a few countries.</strong>{" "}
          Where a country has no ingested curriculum, the figure is shown as
          unknown. Unknown never means zero.
        </li>
        <li>
          <strong>Coverage rates are not comparable between countries.</strong>{" "}
          The source documents sit at different qualification levels — university
          degrees, vocational certificates and secondary school curricula — and
          measure emphasis in different units. Ranking one country against another
          on these numbers produces a comparison the underlying data does not
          support.
        </li>
        <li>
          <strong>A low score can be an artefact of scope.</strong> A curriculum
          covering one discipline, compared against postings from every sector,
          reads low for reasons that have nothing to do with its quality.
        </li>
        <li>
          <strong>
            Absence of a skill in our data is not absence from a curriculum.
          </strong>{" "}
          Our skills vocabulary does not cover every subject, and our postings
          cannot see skills that job titles do not name.
        </li>
      </ul>
      <p>
        Nothing on this site is a judgment of any country, ministry, university,
        curriculum or employer, and it must not be presented as one. The{" "}
        <Link href="/sources">data sources</Link> page records where every figure
        comes from and the caveats attached to it. If you publish anything based on
        these figures, please reproduce the relevant caveat with it.
      </p>

      <h2>No warranty, and no advice</h2>
      <p>
        The site is provided &ldquo;as is&rdquo;, without warranty of any kind. We
        do not guarantee that it will be accurate, complete, current or
        uninterrupted. Nothing here is careers advice, educational advice,
        recruitment advice, investment advice or legal advice, and it should not be
        relied on for any decision affecting a person&rsquo;s education or
        employment without independent verification.
      </p>
      <p>
        To the fullest extent the law allows, {OPERATOR} is not liable for any loss
        arising from use of, or reliance on, this site. Nothing in these terms
        excludes liability that cannot lawfully be excluded, including for death or
        personal injury caused by negligence, or for fraud.
      </p>

      <h2>AI features</h2>
      <p>
        The AI Copilot and the AI Job Parser are powered by a large language
        model. Their output can be wrong, and you should verify anything important
        against the underlying pages. Do not enter personal, confidential or
        sensitive information into either: what you type is sent to a third-party
        AI provider, as the <Link href="/privacy">privacy policy</Link> explains.
      </p>

      <h2>Third-party data and attribution</h2>
      <p>
        This site incorporates material from third parties, each under its own
        terms, including the European Commission&rsquo;s ESCO classification,
        curriculum documents published by national education authorities,
        demographic and economic indicators from public geospatial and statistical
        sources, and labour indicators from the International Labour Organization.
        Job postings remain the property of the sites that published them and are
        used here for factual analysis, with a link back to the original.
      </p>
      <p>
        Nigeria&rsquo;s National Universities Commission CCMAS material is used
        under CC BY-SA 3.0 IGO, with attribution to the National Universities
        Commission. Each source and its licence is listed on the{" "}
        <Link href="/sources">data sources</Link> page.
      </p>
      <p>
        We are not affiliated with, endorsed by, or acting on behalf of any of
        these bodies.
      </p>

      <h2>Using the site</h2>
      <p>You agree not to:</p>
      <ul>
        <li>
          use automated means to place unreasonable load on the site, or to
          circumvent its rate limits;
        </li>
        <li>
          use the AI Parser to read sites whose terms or <code>robots.txt</code>{" "}
          forbid automated access, or to target private or login-protected pages;
        </li>
        <li>attempt to gain unauthorised access to the site or its database;</li>
        <li>
          present figures from this site as official statistics, or as the position
          of any government or institution;
        </li>
        <li>use the site to harass, defame or discriminate against anyone.</li>
      </ul>

      <h2>Our own content</h2>
      <p>
        The site&rsquo;s analysis, text and design are ours; the underlying
        third-party data belongs to the parties named above. If you would like to
        reuse the analysis, ask us — we will usually say yes, and we would rather
        you cited it correctly.
      </p>

      <h2>Corrections and removals</h2>
      <p>
        If you believe a figure is wrong, a source is misattributed, or a posting
        we have collected should not be shown, tell us and we will look at it
        promptly. We would rather be corrected than be quoted incorrectly.
      </p>

      <h2>Changes and availability</h2>
      <p>
        This is a research project, offered free of charge. We may change, suspend
        or withdraw any part of it, or these terms, at any time. Continuing to use
        the site after a change means you accept the revised terms.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the law of the jurisdiction in which the site
        is operated, and the courts of that jurisdiction have exclusive
        jurisdiction over any dispute. Nothing here removes any right you have
        under the mandatory consumer law of your own country.
      </p>
      {/*
        TODO(owner): name the jurisdiction explicitly once it is settled. A
        governing-law clause that does not name a place is close to
        unenforceable, but naming the wrong one is worse, so this stays generic
        until the operating entity and its country are actually decided.
      */}

      <h2>Contact</h2>
      {CONTACT_IS_PLACEHOLDER ? (
        <p>
          <em>
            A contact address has not been set yet. It must be filled in before
            this site is published.
          </em>
        </p>
      ) : (
        <p>
          Questions about these terms:{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>
      )}
    </article>
  );
}
