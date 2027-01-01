/**
 * One article of NASA's own website (www.nasa.gov, science.nasa.gov), for fetch_source_text kind "nasa".
 *
 * The hosts are `item_verified`: nothing is admitted because of where it is served. A page is admitted only if the
 * page itself names a NASA field center (or Headquarters) as its signer and nothing in its text points to an outside
 * author or a copyright. The rule and the reasons are in vocab/nasa_web.json. Pure functions, no network: the fetch
 * and the registry checks are in lib/sourceSearch.ts.
 */
import RULE from "@/vocab/nasa_web.json";

export const NASA_WEB_MAX_BYTES = RULE.max_page_bytes;
const PATH_RE = new RegExp(RULE.path_pattern);
const REFUSED = RULE.refused_if_text_matches.map((p) => new RegExp(p, "i"));
const REFUSED_ANYWHERE = RULE.refused_anywhere.map((p) => new RegExp(p, "i"));
const INLINE_BYLINE = new RegExp(RULE.inline_byline, "gu");
const OUTSIDE = new RegExp(RULE.outside_names, "i");
const CAPTION = new RegExp(RULE.caption_paragraph, "i");
const CENTERS = new Map(RULE.signing_centers.map((c) => [centerKey(c), c]));

/** "NASA's Goddard Space Flight Center" and "Goddard Space Flight Center" name one center. */
function centerKey(name: string): string {
  return name.replace(/&#0?39;|&#8217;|&rsquo;|’/g, "'").replace(/^\s*NASA(?:'s)?\s+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** An https article address on one of the two hosts: at least two path segments, no file, query or fragment. */
export function isNasaPageUrl(rawUrl: string): boolean {
  let u: URL;
  try { u = new URL(rawUrl); } catch { return false; }
  return u.protocol === "https:" && RULE.hosts.includes(u.hostname) && (u.port === "" || u.port === "443") &&
    !u.username && !u.password && !u.search && !u.hash && PATH_RE.test(u.pathname);
}

const classRe = (name: string) => `class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`;

/** The inner HTML of every <div> carrying this class, matched by counting nested divs. Unclosed: not returned. */
function divsWithClass(html: string, name: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<div\\b[^>]*${classRe(name)}[^>]*>`, "g");
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = /<(\/?)div\b[^>]*>/g;
    tag.lastIndex = open.lastIndex;
    let depth = 1;
    for (let t = tag.exec(html); t; t = tag.exec(html)) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) { out.push(html.slice(open.lastIndex, t.index)); break; }
    }
  }
  return out;
}

const texts = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());

/**
 * The article's own HTML and who signs it, or why the page is refused. Two page shapes exist: an article
 * (`entry-content`, signer in `article-author-title`, or the location tag if it is a www.nasa.gov news release) and a blog post
 * (`single-blog-content`, signer in `author-title`). Anything else is refused, never guessed at.
 */
export function readNasaPage(rawHtml: string, rawUrl: string): { ok: true; center: string; articleHtml: string } | { ok: false; why: string } {
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|svg|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const blog = divsWithClass(html, "single-blog-content");
  const article = divsWithClass(html, "entry-content");
  const bodies = blog.length ? blog : article;
  if (bodies.length !== 1) return { ok: false, why: "it is not a single article or blog post" };

  const p = (name: string) => new RegExp(`<p\\b[^>]*${classRe(name)}[^>]*>([\\s\\S]*?)<(?:/p|p\\b)`, "g");
  const names = texts(html, p(blog.length ? "author-name" : "article-author-name"));
  const named = names.find((n) => OUTSIDE.test(n));
  if (named) return { ok: false, why: `its byline names ${JSON.stringify(named.slice(0, 80))}, which is outside NASA's field centers` };
  let signers = texts(html, p(blog.length ? "author-title" : "article-author-title")).filter(Boolean);
  // A news release names its author without a center, and the issuing office in its location tag.
  const release = /^https:\/\/www\.nasa\.gov(?::443)?\/news-release\//.test(rawUrl);
  const byCenter = signers.length > 0;
  if (!byCenter && release && !blog.length)
    signers = divsWithClass(html, "hds-location-tag-content").flatMap((d) => texts(d, /<h3\b[^>]*>([\s\S]*?)<\/h3>/g)).filter(Boolean);
  if (!signers.length) return { ok: false, why: "it does not say which NASA center signed it" };
  // Every author named must have a center of their own: one signed co-author says nothing about the other.
  if (byCenter && names.length !== signers.length)
    return { ok: false, why: "it names an author without saying which NASA center they write for" };
  const outside = signers.find((s) => !CENTERS.has(centerKey(s)));
  if (outside) return { ok: false, why: `it is signed by ${JSON.stringify(outside.slice(0, 80))}, which is not a NASA field center` };

  // Pictures and their captions carry other people's credits and are not the article's prose.
  // A blog post is followed, in the same element, by a credits copy and links to other posts: they start at `mobile-credits`.
  const tail = blog.length ? bodies[0].search(/<div\b[^>]*class="[^"]*\b(?:mobile-credits|more-from-post)\b/) : -1;
  const articleHtml = (tail >= 0 ? bodies[0].slice(0, tail) : bodies[0])
    .replace(/<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/gi, "").replace(/<\/?figure\b[^>]*>/gi, "");
  return { ok: true, center: CENTERS.get(centerKey(signers[0]))!, articleHtml };
}

/**
 * The prose alone: without paragraphs that are a picture's credited caption, and, on a release, without the press
 * contacts after its "-end-" mark (names, telephone numbers and addresses of people).
 */
export function nasaProse(text: string): string {
  return text.split(/\n\s*-\s*end\s*-\s*(?:\n|$)/i)[0].split(/\n{2,}/).filter((p) => !CAPTION.test(p)).join("\n\n").trim();
}

/**
 * A sign, in the article's readable text, that someone outside NASA wrote it or holds rights in it. Takes the WHOLE
 * text, not the prose: a rights line can sit in the very paragraphs nasaProse leaves out.
 */
export function nasaTextRefusal(whole: string): string | null {
  const prose = nasaProse(whole);
  for (const [re, text] of [...REFUSED_ANYWHERE.map((re) => [re, whole] as const), ...REFUSED.map((re) => [re, prose] as const)]) {
    const hit = re.exec(text);
    if (hit) return `its text says ${JSON.stringify(hit[0])}, a sign of an outside author or of a copyright`;
  }
  for (const [line] of whole.matchAll(INLINE_BYLINE)) {
    const org = OUTSIDE.exec(line);
    if (org) return `a byline in its text names ${JSON.stringify(org[0])}, which is outside NASA's field centers`;
  }
  return null;
}
