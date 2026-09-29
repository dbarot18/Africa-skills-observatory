export type Barrier = 'challenge' | 'denied' | 'login_wall' | 'empty';

/**
 * Detect an access barrier so a blocked page is never mistaken for evidence —
 * and never mistaken for the company being absent.
 *
 * Each pattern here was seen in a real capture. DuckDuckGo's anti-bot page in
 * particular reads as ordinary prose ("bots use DuckDuckGo too"), so a naive
 * check stored a CAPTCHA screenshot as if it were search results.
 */
export function accessIssue(text: string): Exclude<Barrier, 'empty'> | null {
  const start = text.slice(0, 2500);
  if (/checking your browser|performing security verification|verify (?:that )?you are human|enable javascript and cookies to continue|^\s*just a moment/i.test(start)) return 'challenge';
  // DuckDuckGo and generic CAPTCHA wording.
  if (/bots use duckduckgo too|confirm this search was made by a human|select all squares|complete the following challenge|i'?m not a robot|recaptcha|hcaptcha|are you a robot/i.test(start)) return 'challenge';
  if (/error (?:1020|1015)|^\s*access denied|attention required.{0,50}cloudflare|sorry, you have been blocked|request blocked|unusual traffic/i.test(start)) return 'denied';
  if (/sign in to (?:see|view|continue)|join linkedin|please log in to continue|you must be logged in/i.test(start)) return 'login_wall';
  return null;
}

/**
 * A page that rendered almost nothing. Its screenshot shows a blank rectangle,
 * which is worthless as proof and misleading in an evidence panel. Treated as a
 * barrier ("we could not read it"), never as "the page said nothing".
 */
export function isEmptyPage(text: string): boolean {
  return text.replace(/\s+/g, ' ').trim().length < 200;
}

/**
 * A search results page carrying only its own navigation chrome.
 *
 * Bing answers an automated client with a results-less SERP — about 87
 * characters of "Skip to content / Accessibility Feedback / All Search Images
 * Videos Maps News" and nothing else. There is no CAPTCHA and no error, so it
 * reads as a blank render when it is really a soft refusal. Calling it 'denied'
 * keeps that distinction: the engine answered, it just would not answer *us*.
 */
export function isResultlessSearchPage(text: string): boolean {
  const body = text.replace(/\s+/g, ' ').trim();
  if (body.length > 400) return false;
  return /skip to content|accessibility feedback/i.test(body)
    || /^\s*$/.test(body);
}

export function pageBarrier(text: string, isSearchPage = false): Barrier | null {
  const issue = accessIssue(text);
  if (issue) return issue;
  if (isSearchPage && isResultlessSearchPage(text)) return 'denied';
  return isEmptyPage(text) ? 'empty' : null;
}
