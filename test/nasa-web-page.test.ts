import { test } from "node:test";
import assert from "node:assert/strict";
import { isNasaPageUrl, nasaProse, nasaTextRefusal, readNasaPage as readPage } from "../lib/nasaWeb";
import { imageDomainOk, domainOk } from "../lib/gate";

const FEATURE = "https://www.nasa.gov/history/a/", RELEASE = "https://www.nasa.gov/news-release/a/";
const readNasaPage = (html: string, url = FEATURE) => readPage(html, url);

// The markup of the two page shapes, cut down from pages read on 2027-01-01.
const article = (meta: string, body: string) => `<html><body><main><div class="desktop:grid-col-3">${meta}</div>
  <div class="desktop:grid-col-9 usa-article-content"><div class="entry-content">${body}</div></div>
  <div class="hds-related-articles"><p>Explore more</p></div></main></body></html>`;
const by = (center: string) => `<div class="grid-col"><p class="article-author-name">A. Writer</p><p class="article-author-title">${center}</p></div>`;
const release = (office: string) => `<div class="grid-col"><p class="article-author-name">A. Writer</p></div>
  <div class="hds-location-tag-content"><a class="hds-location-tag-name display-block" href="#"><h3 class="hds-meta-heading heading-14">${office}</h3></a></div>`;
const blog = (title: string, body: string) => `<aside><div class="post-author"><div class="author-details"><p class="author-name">Team</p>${title}</div></div></aside>
  <main><article><div id="single-blog-1" class="desktop:grid-col-10 single-blog-content"><h1>T</h1>${body}
  <div class="mobile-credits blog-sidebar"><p>Team</p></div><div class="more-from-post"><p>Next Post</p></div></div></article></main>`;

test("NASA web: only an article address on the two hosts is a citable page", () => {
  for (const ok of ["https://www.nasa.gov/history/50-years-ago-apollo-17-lands-at-taurus-littrow/",
    "https://science.nasa.gov/blogs/webb/2022/06/08/webb-engineered-to-endure-micrometeoroid-impacts/"]) assert.equal(isNasaPageUrl(ok), true, ok);
  for (const bad of ["https://www.nasa.gov/", "https://www.nasa.gov/history/", "http://www.nasa.gov/history/a/", "https://www.nasa.gov/history/a/?p=1",
    "https://www.nasa.gov/history/a/#b", "https://www.nasa.gov:8443/history/a/", "https://u:p@www.nasa.gov/history/a/",
    "https://www.nasa.gov/wp-content/uploads/static/history/SP-4029/Apollo_17i_Timeline.htm", "https://www.jpl.nasa.gov/news/a/",
    "https://www.jhuapl.edu/news/news-releases/a", "https://ntrs.nasa.gov/citations/20040111379", "https://www.nasa.gov.evil.example/history/a/",
    "https://history.nasa.gov/alsj/a/", "", "not a url"]) assert.equal(isNasaPageUrl(bad), false, bad);
});

test("NASA web: a page signed by a field center, or a Headquarters release, is admitted with its own text only", () => {
  const a = readNasaPage(article(by("Johnson Space Center"), `<div><p>The crew landed.</p></div><figure><figcaption>Credit: Someone Else</figcaption></figure><p>They left.</p>`));
  assert.ok(a.ok);
  assert.equal(a.center, "Johnson Space Center");
  assert.match(a.articleHtml, /The crew landed[\s\S]*They left/);
  assert.doesNotMatch(a.articleHtml, /Someone Else|Explore more/);
  const r = readNasaPage(article(release("NASA Headquarters"), "<p>Released.</p>"), RELEASE);
  assert.ok(r.ok && r.center === "NASA Headquarters");
  const b = readNasaPage(blog(`<p class="author-title">Goddard Space Flight Center<p>`, "<p>An impact.</p>"));
  assert.ok(b.ok);
  assert.match(b.articleHtml, /An impact/);
  assert.doesNotMatch(b.articleHtml, /Next Post/);
});

test("NASA web: unsigned, JPL-signed and unknown page shapes are refused with the reason", () => {
  const why = (html: string) => { const r = readNasaPage(html); return r.ok ? "ADMITTED" : r.why; };
  assert.match(why(article("", "<p>x</p>")), /does not say which NASA center/);
  assert.match(why(blog("", "<p>x</p>")), /does not say which NASA center/);
  assert.match(why(article(by("Jet Propulsion Laboratory"), "<p>x</p>")), /not a NASA field center/);
  assert.match(why(article(by("Johnson Space Center") + by("Johns Hopkins APL"), "<p>x</p>")), /Johns Hopkins APL/);
  assert.match(why("<main><p>x</p></main>"), /not a single article/);
  // The location tag signs a release, never another article; a co-author without a center, or an outside name, refuses.
  assert.match(why(article(release("NASA Headquarters"), "<p>x</p>")), /does not say which/);
  assert.match(why(article(by("Johnson Space Center") + `<p class="article-author-name">B. Other</p><p class="article-author-title"></p>`, "<p>x</p>")), /names an author without/);
  assert.match(why(article(by("NASA Headquarters").replace("A. Writer", "Jet Propulsion Laboratory"), "<p>x</p>")), /byline names/);
  // A signature typed inside the article body or a comment is still only what the page's own byline element says.
  assert.match(why(article("<!-- " + by("Johnson Space Center") + " -->", "<p>Johnson Space Center</p>")), /does not say which/);
});

test("NASA web: signs of an outside author or a copyright refuse the text", () => {
  for (const bad of ["© 1995 Eric M. Jones", "Copyright 1995", "All rights reserved", "About the authors: a professor", "Guest author", "used with permission", "(c) 1995 Eric Jones",
    "Reproduced with the permission of Time Inc.", "Used with kind permission of X", "Courtesy of National Geographic", "Excerpted from a book",
    "Originally published in Sky & Telescope", "Written by Jane Doe, University of Arizona", "This article was written by JPL"])
    assert.ok(nasaTextRefusal(`Some text. ${bad}.`), bad);
  assert.equal(nasaTextRefusal("The landing site was named. Mission control gave the crew permission to land."), null);
});

test("NASA web: a rights line in a credit paragraph, or after the end mark, still refuses the page", () => {
  for (const line of ["Text credits: Copyright 2020 by Third Party. All rights reserved.", "Story credit: Jane Doe", "Credits: © 2020 Third Party", "-end-\n\nCopyright 2020 by Third Party"])
    assert.ok(nasaTextRefusal(`The mission returned.\n\n${line}`), line);
  // A picture's own credit says nothing about the text.
  assert.equal(nasaTextRefusal("The mission returned.\n\nLeft: a model. Credits: NASA, courtesy of Johns Hopkins University."), null);
});

test("NASA web: a byline typed in the text is held against the same outside names as the page's own", () => {
  for (const line of ["By Jane Doe, Caltech.", "By José Díaz, ESA", "BY JANE DOE, ACME CORPORATION", "Story by Jane Doe, Lunar Observatory", "Written by: Jane Doe, University of Arizona",
    "By Jane van Doe, Caltech.", "By Jane de la Cruz, ESA", "By J. R. d'Arc, Caltech", "By Jane Doe and bell hooks, Caltech"])
    assert.ok(nasaTextRefusal(`${line}\n\nThe mission returned.`), line);
  assert.ok(nasaTextRefusal("The mission returned. By Jane van Doe, Caltech. " + "More text follows here. ".repeat(10)));
  for (const line of ["By Jane Doe, Johnson Space Center", "By April, ESA had built the lander. " + "It was then shipped to the launch site. ".repeat(5), "The lander was built by ESA."])
    assert.equal(nasaTextRefusal(`${line}\n\nThe mission returned.`), null, line);
});

test("NASA web: credited captions and press contacts are not part of the prose", () => {
  assert.equal(nasaProse("The crew landed.\n\nLeft: a model. Credits: NASA, Johns Hopkins University.\n\nThey left.\n\n-end-\n\nA Person\n202-555-0100"), "The crew landed.\n\nThey left.");
});

test("NASA web: the two hosts may support a claim, never supply a plate", () => {
  for (const host of ["www.nasa.gov", "science.nasa.gov"]) {
    assert.equal(domainOk(`https://${host}/a/b/`), true);
    assert.equal(imageDomainOk(`https://${host}/wp-content/uploads/x.jpg`), false);
  }
  assert.equal(imageDomainOk("https://upload.wikimedia.org/x.jpg"), true);
  assert.equal(imageDomainOk("not a url"), false);
});
