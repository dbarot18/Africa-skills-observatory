import type { Metadata } from "next";
import Link from "next/link";
import { LOCAL_STORAGE_KEYS } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Cookie Policy · Skills Observatory",
  description: "This site sets no cookies. What it does store, and why there is no consent banner.",
};

/**
 * Why this page exists but a consent BANNER does not.
 *
 * The audit behind it found no `document.cookie`, no `cookies()` in any route
 * handler, no analytics or advertising package in the dependency tree, no
 * iframes and no third-party <script>. The fonts are pulled in by next/font,
 * which downloads them at BUILD time and serves them from our own origin — so a
 * visitor's browser never makes a request to Google. The only browser storage is
 * the two localStorage keys rendered below.
 *
 * Under the UK/EU ePrivacy rules, consent is required for storage that is not
 * strictly necessary for a service the user has explicitly requested. A theme
 * preference and a panel width are the textbook example of storage that IS
 * strictly necessary for the requested feature: they hold a display setting, not
 * an identifier, they are first-party, and nothing is transmitted anywhere.
 *
 * So a banner here would be actively worse than none. It would ask for consent
 * that is not legally required, train visitors to dismiss a dialogue that
 * protects nothing, and create an obligation to honour a refusal that has no
 * meaning — while adding the one piece of consent-management tracking the site
 * currently does not have. The honest disclosure is this page.
 *
 * If a cookie, an analytics script or a third-party embed is ever added, that
 * reasoning collapses and a real consent mechanism becomes necessary. The
 * "re-check" list in lib/legal.ts is the tripwire.
 */
export default function CookiesPage() {
  return (
    <article className="legal-prose">
      <h1>Cookie Policy</h1>

      <p className="lead">
        This site sets no cookies, and there is nothing here to consent to. That
        is not a simplification — it is the literal state of the code, and this
        page explains what is stored instead.
      </p>

      <h2>No cookies, and no trackers</h2>
      <p>This site does not:</p>
      <ul>
        <li>set any cookie, first-party or third-party;</li>
        <li>run Google Analytics or any other analytics or measurement product;</li>
        <li>carry advertising, advertising pixels or remarketing tags;</li>
        <li>embed third-party content such as videos, maps, social widgets or comment systems;</li>
        <li>load fonts, scripts or stylesheets from another company&rsquo;s servers at page load.</li>
      </ul>
      <p>
        The typefaces are packaged with the site itself when it is built and
        served from our own address, so your browser never announces your visit
        to a font provider.
      </p>

      <h2>What is stored in your browser</h2>
      <p>
        Two small display preferences are saved in your browser&rsquo;s local
        storage. They stay on your device. They are never transmitted to us, they
        contain no identifier, and they cannot be used to recognise you here or
        anywhere else.
      </p>

      <div className="legal-table-wrap">
        <table>
          <caption className="sr-only">
            Browser storage used by this site, what each item holds and why
          </caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">What it holds</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            {LOCAL_STORAGE_KEYS.map((item) => (
              <tr key={item.key}>
                <th scope="row">
                  <code>{item.key}</code>
                </th>
                <td>{item.holds}</td>
                <td>{item.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Why you are not seeing a consent banner</h2>
      <p>
        Consent is required for storage that is not strictly necessary for a
        feature you asked for. Remembering that you chose the light theme, and how
        wide you dragged a panel, is strictly necessary for those features to work
        as you asked — and neither one identifies you or leaves your device.
      </p>
      <p>
        Showing a consent dialogue anyway would mean asking permission for
        something that needs none, and would itself introduce the first piece of
        consent-tracking machinery on a site that currently has none. If we ever
        add analytics or a third-party embed, that changes, and you will get a
        real choice before anything non-essential is stored.
      </p>

      <h2>Clearing it</h2>
      <p>
        Clearing site data for this domain in your browser settings removes both
        items immediately. Nothing breaks; the site simply returns to its default
        dark theme and default panel width. Using your browser in private mode has
        the same effect at the end of the session.
      </p>

      <h2>More</h2>
      <p>
        The <Link href="/privacy">privacy policy</Link> covers the server logs our
        hosting provider keeps and what happens to text you type into the AI
        Copilot.
      </p>
    </article>
  );
}
