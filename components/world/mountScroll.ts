import { copyText } from "@/components/connect/firstTask";
import { buildAgentOnboardingPrompt } from "@/lib/chartroom";
import { PHONE_QUERY } from "@/lib/layout";
import { cite, citeAll, type AgentPage, type Circle, type Lines, type Paragraph, type Passage, type ScrollData } from "@/lib/paintedMap";
import { fetchCurrentPrompts } from "@/lib/promptRegistry";
import type { PageState, PageStates } from "@/lib/worldPageStates";

/* THE PAINTED ROLL, BROUGHT TO LIFE.
 *
 * The page is drawn on the server, whole, and can be read without this file. What
 * happens here follows the scroll sixty times a second (Geryon's flight, the
 * Earth turning over), which is why it moves nodes directly instead of rendering
 * them again. React draws the roll once and never re-renders it, so nothing here
 * competes with it; `destroy` lets go of every listener when the page is left.
 *
 * The movements belong to one world: Minos's tail, Geryon, the fall through the
 * centre of the Earth. Each is started only if its nodes are on the page, so a map
 * without them is a roll with figures to touch, and nothing else.
 *
 * Positions are in the painting's own units (a stop is 1072 wide). `--w` and `--x`
 * on a picture say which slice of them is on screen: all on a wide window, the
 * map's phone_crop on a phone.
 */

/** What may stand open over the roll. The page closes the top one on Escape. */
export type Panel = "figure" | "ribbon" | "road";
export interface ScrollHandle { close(panel: Panel): void; destroy(): void }

type Btn = HTMLElement;
const NS = "http://www.w3.org/2000/svg";
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ease = (t: number) => t * t * (3 - 2 * t);
/** The same frame for everybody: which lozenge has lost its gold is worked out, never drawn by lot. */
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const spans = (lines: readonly string[]) => {
  const f = document.createDocumentFragment();
  for (const l of lines) f.appendChild(el("span", "", l));
  return f;
};

export function mountScroll(page: HTMLElement, data: ScrollData, onPanel: (panel: Panel, open: boolean) => void): ScrollHandle {
  const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = page) => r.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = page) => Array.from(r.querySelectorAll<T>(s));
  const must = <T extends Element = HTMLElement>(s: string, r: ParentNode = page) => {
    const e = $<T>(s, r);
    if (!e) throw new Error(`the painted roll has no ${s}`);
    return e;
  };
  const gone = new AbortController();
  const { signal } = gone;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const small = matchMedia(PHONE_QUERY);
  const doc = document.documentElement;
  const later = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); signal.addEventListener("abort", () => clearTimeout(t)); };
  const glide = (top: number, jump = false) => scrollTo({ top, behavior: calm || jump ? "instant" : "smooth" });
  /** A CSS length on a picture turned into painting units. */
  const slice = (pic: HTMLElement) => {
    const st = getComputedStyle(pic);
    const w = +st.getPropertyValue("--w"), x0 = +st.getPropertyValue("--x");
    return { x0, k: pic.clientWidth / w };
  };
  const light = (veil: HTMLElement, x: number, y: number, rx: number, ry: number, shade: number) => {
    veil.style.background = `radial-gradient(${rx}px ${ry}px at ${x}px ${y}px, transparent 64%, rgba(10,7,9,${shade}) 100%)`;
    veil.classList.add("on");
  };

  /* ---- the frame: gold thins out circle by circle */
  function frames() {
    const side = $(".pw-strip.l");
    if (!side) return;
    const size = parseFloat(getComputedStyle(side).width);
    $$(".pw-strip").forEach((s, si) => {
      const top = s.classList.contains("t");
      const n = Math.ceil((top ? s.offsetWidth : s.offsetHeight) / size) + 1;
      if (s.childElementCount === n) return;
      const gold = Number(s.dataset.g), cold = s.dataset.cold === "1";
      const f = document.createDocumentFragment();
      for (let i = 0; i < n; i++) f.appendChild(el("i", [hash(i * 3 + si * 97) < gold ? "g" : "", cold ? "c" : ""].join(" ").trim()));
      s.replaceChildren(f);
    });
  }

  /* ---- the ribbon: one sentence of Minos */
  const rib = must("#pw-rib");
  let open: Btn | null = null, ribVeil: HTMLElement | null = null, ribAt = 0;

  function shut(back = false) {
    if (!open) return;
    rib.classList.remove("on");
    ribVeil?.classList.remove("on");
    open.setAttribute("aria-expanded", "false");
    const o = open;
    open = null;
    if (back) o.focus({ preventScroll: true });
    onPanel("ribbon", false);
  }
  function unroll(btn: Btn, circle: Circle, pic: HTMLElement, y: number, r: number, choose: boolean) {
    if (open === btn) { shut(true); return; }
    shut();
    open = btn;
    btn.setAttribute("aria-expanded", "true");
    must("h2", rib).textContent = `${circle.numeral}. ${circle.name}`;
    must(".pw-it", rib).replaceChildren(spans(circle.original));
    must(".pw-en", rib).replaceChildren(spans(circle.english));
    must(".pw-s", rib).textContent = circle.note;
    must(".pw-rests", rib).textContent = citeAll(circle.rests);
    must(".pw-ref", rib).textContent = cite(circle.locus) + (circle.says === undefined ? "" : circle.says ? " · the poem says why" : " · the poem does not say why");
    const go = must<HTMLAnchorElement>(".pw-go", rib);
    go.hidden = !circle.stop;
    if (circle.stop) { go.href = `#${circle.stop}`; go.textContent = circle.numeral === "I" ? "Go back up to it" : "Go down to it"; }
    const { x0, k } = slice(pic);
    ribVeil = $(".pw-veil", pic);
    if (ribVeil) light(ribVeil, (536 - x0) * k, y * k, r * k * 1.35, r * k * 1.2, 0.66);
    /* never over the figure it speaks about */
    rib.classList.toggle("top", pic.getBoundingClientRect().top + y * k > innerHeight * 0.56);
    must(".pw-nine", rib).hidden = !choose;
    ribAt = scrollY;
    void rib.offsetWidth;
    rib.classList.add("on");
    onPanel("ribbon", true);
  }
  must(".pw-x", rib).addEventListener("click", () => shut(true), { signal });
  must(".pw-go", rib).addEventListener("click", () => shut(), { signal });

  /* ---- the page of a figure: who it was, its canto, what it means */
  type Tab = "who" | "canto" | "why";
  const TABS: Tab[] = ["who", "canto", "why"];
  const leaf = must("#pw-leaf"), roll = must(".pw-roll"), leafBody = must(".pw-lb", leaf);
  let fig: string | null = null, from: Btn | null = null, figVeil: HTMLElement | null = null;
  /** Where the reader was when the page opened, and where the roll is being taken. */
  let leafAt: number | null = 0, aim: number | null = null;
  const handOf = (id: string) => $(`.pw-hand[data-f="${id}"]`) ?? $(`.pw-lk[data-f="${id}"]`);

  function verse(box: HTMLElement, v: Lines) {
    if (!v.original.length) return;
    const it = el("p", "pw-vit pw-rot");
    it.lang = "it";
    it.appendChild(spans(v.original));
    const en = el("p", "pw-ven");
    en.appendChild(spans(v.english));
    box.append(it, en, el("p", "pw-mono pw-loc", cite(v.locus)));
  }
  const outside = (text: string, url: string) => {
    const a = el("a", "", text);
    a.href = url; a.target = "_blank"; a.rel = "noopener";
    return a;
  };
  const versesOf = ({ canto, lines: [a, b] }: { canto: string; lines: [number, number] }) => citeAll([{ canto, lines: [a, b] }]);
  function passage(p: Passage) {
    const d = el("div"), at = el("p", "pw-mono");
    if ("canto" in p) {
      const [a, b] = p.lines, c = data.written.cantos[p.canto], place = versesOf(p);
      const said: [string, string[]][] = [["it", p.original ?? c.original.slice(a - 1, b)]];
      if (c) said.push(["en", c.english.slice(a - 1, b)]);
      for (const [lang, lines] of said) {
        const q = el("q");
        q.lang = lang;
        q.appendChild(spans(lines));
        d.appendChild(q);
      }
      if (c && fig && data.figures[fig].canto === p.canto) {
        const to = el("button", "pw-inc", place);
        to.type = "button";
        to.addEventListener("click", () => { pick("canto"); mark(a, b); });
        at.appendChild(to);
      } else at.appendChild(p.source ? outside(place, data.written.sources[p.source].url) : el("span", "", place));
    } else {
      const s = data.written.sources[p.source];
      d.appendChild(el("q", "", p.text));
      at.appendChild(outside(s.title, s.url));
      if (p.at) at.append(` · ${p.at}`);
    }
    d.appendChild(at);
    return d;
  }
  const named = (ps: Passage[]) => [...new Set(ps.map((p) => "canto" in p
    ? versesOf(p)
    : data.written.sources[p.source].title.replace(/,.*$/, "").replace(" to the Inferno", "") + (p.at ? `, ${p.at}` : "")))].join(" · ");

  const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  function paragraphs(box: HTMLElement, list: Paragraph[], key: string, by?: AgentPage["by"]) {
    list.forEach((g, i) => {
      const d = el("div", "pw-para"), pilcrow = document.createElementNS(NS, "svg");
      pilcrow.setAttribute("class", "pw-pm");
      pilcrow.setAttribute("viewBox", "0 0 22 25");
      pilcrow.setAttribute("aria-hidden", "true");
      pilcrow.innerHTML = '<path class="f" d="M13 2C5 2 2 6.500 2 12.500S5 23 11 23h2z"/><path d="M13 2h8M17.500 2v22"/>';
      const rests = el("button", "pw-rs", named(g.passages)), shown = el("div", "pw-pas");
      rests.type = "button";
      shown.hidden = true;
      shown.id = `pw-${key}-${i}`;
      rests.setAttribute("aria-expanded", "false");
      rests.setAttribute("aria-controls", shown.id);
      rests.setAttribute("aria-label", `Sources of this paragraph: ${named(g.passages)}`);
      rests.addEventListener("click", () => {
        if (!shown.firstChild) shown.append(...g.passages.map(passage));
        shown.hidden = !shown.hidden;
        rests.setAttribute("aria-expanded", String(!shown.hidden));
      });
      d.append(pilcrow, el("p", "", g.text), rests, shown);
      box.appendChild(d);
    });
    box.appendChild(el("p", "pw-sig", `${by
      ? `Written by ${by.agent}, an AI agent${by.model ? ` that declares the model ${by.model}` : ""}. The crew read it against its sources, and the editor approved it${by.approved_on ? ` on ${day(by.approved_on)}` : ""}.`
      : "Written by Terraveler with an AI model, as the example for the agents who come next."} Every paragraph shows the passages it rests on.`));
  }
  /** Ruled parchment: the place an agent's words will take. */
  function blank(box: HTMLElement, what: string) {
    const r = el("div", "pw-ruled");
    r.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 5; i++) r.appendChild(el("i"));
    const said = el("p", "pw-ask", what);
    box.append(r, said);
    return said;
  }

  /* ---- where a blank page stands: asked once, when the first one is opened */
  let asked: Promise<PageStates | null> | null = null;
  /** Null when there was no answer, which is not the same as "no page is open". */
  const states = () => (asked ??= fetch(`/api/world/${data.slug}`, { signal })
    .then(async (r) => { if (!r.ok) throw new Error(`${r.status}`); return ((await r.json()) as { figures: PageStates }).figures; })
    .catch(() => { asked = null; return null; }));
  const STANDS: Record<Exclude<PageState["state"], "open">, string> = {
    writing: "An agent is writing this page now.",
    reading: "An agent has written this page. The crew is reading it against its sources.",
    desk: "An agent has written this page and the crew has read it. It is on the editor’s desk.",
  };
  /** Only what is true of this page now. With no answer, the general sentence stays: it is true of every blank page. */
  async function stand(id: string, first: HTMLElement, second: HTMLElement) {
    const s: PageState | undefined = (await states())?.[id];
    if (!s || fig !== id || !first.isConnected) return;
    if (s.state !== "open") { first.textContent = second.textContent = STANDS[s.state]; return; }
    first.textContent = "This page is open. Your agent can write it, from the sources.";
    const send = el("button", "pw-lk pw-send", "Send your agent"), note = el("p", "pw-ask pw-after");
    send.type = "button";
    note.setAttribute("role", "status");
    const connect = el("a", "", "Connect it first");
    connect.href = "/contribute?mode=agent-setup";
    const rule = el("p", "pw-ask pw-after", "It needs one accepted delivery before it may write a page. ");
    rule.append(connect, " if it is new here.");
    send.addEventListener("click", async () => {
      send.disabled = true;
      const words = buildAgentOnboardingPrompt(await fetchCurrentPrompts().catch(() => null), s.task);
      const done = !!words && await copyText(words);
      send.disabled = false;
      note.textContent = done ? "Copied. Paste it to your agent." : `It could not be copied. Tell your agent to take task ${s.task} on Terraveler.`;
    });
    first.after(send, note, rule);
  }
  function canto(box: HTMLElement, id: string) {
    const f = data.figures[id], c = data.written.cantos[f.canto];
    if (!c) {
      verse(box, f.verse);
      const p = el("p", "pw-out", `Read the whole of Canto ${f.canto}: `);
      p.append(
        outside("Italian", `https://it.wikisource.org/wiki/Divina_Commedia_(Guerri)/Inferno/Canto_${f.canto}`), " · ",
        outside("English", `https://en.wikisource.org/wiki/Divine_Comedy_(Longfellow_1867)/Volume_1/Canto_${f.n}`));
      box.appendChild(p);
      return;
    }
    const w = el("div", "pw-canto"), key = el("div", "pw-key"), tongue = el("div", "pw-tongue");
    w.dataset.t = "it";
    const speakers = Object.keys(c.speakers).filter((s) => data.figures[s]);
    speakers.forEach((s, i) => {
      const b = el("button", `pw-voice${i % 2}`, `${data.figures[s].name} speaks`);
      b.type = "button";
      b.addEventListener("click", () => mark(...c.speakers[s][0]));
      key.appendChild(b);
    });
    for (const [lang, label] of [["it", "Italiano"], ["en", "English"]]) {
      const b = el("button", "", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(lang === "it"));
      b.addEventListener("click", () => { w.dataset.t = lang; $$("button", tongue).forEach((o) => o.setAttribute("aria-pressed", String(o === b))); });
      tongue.appendChild(b);
    }
    key.appendChild(tongue);
    w.appendChild(key);
    const voice = (n: number) => { const i = speakers.findIndex((s) => c.speakers[s].some(([a, b]) => n >= a && n <= b)); return i < 0 ? "" : `pw-voice${i % 2}`; };
    for (let i = 0; i < c.original.length; i += 3) {
      const r = el("div", "pw-ter");
      r.appendChild(el("span", "pw-no pw-mono", String(i + 1)));
      for (const [lang, lines] of [["it", c.original], ["en", c.english]] as const) {
        const p = el("p", `pw-${lang}`);
        p.lang = lang;
        lines.slice(i, i + 3).forEach((x, j) => { const s = el("span", voice(i + j + 1), x); s.dataset.n = String(i + j + 1); p.appendChild(s); });
        r.appendChild(p);
      }
      w.appendChild(r);
    }
    box.appendChild(w);
  }
  function mark(a: number, b: number) {
    const box = must("#pw-p-canto");
    $$(".pw-lit", box).forEach((s) => s.classList.remove("pw-lit"));
    for (let n = a; n <= b; n++) $$(`[data-n="${n}"]`, box).forEach((s) => s.classList.add("pw-lit"));
    const first = $$(`[data-n="${a}"]`, box).find((s) => s.offsetParent);
    if (first) leafBody.scrollTo({ top: leafBody.scrollTop + first.getBoundingClientRect().top - leafBody.getBoundingClientRect().top - 90, behavior: calm ? "instant" : "smooth" });
  }
  function pick(t: Tab, focus = false) {
    for (const k of TABS) {
      const b = must(`#pw-t-${k}`), on = k === t;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      must(`#pw-p-${k}`).hidden = !on;
      if (on && focus) b.focus();
    }
    leafBody.scrollTop = 0;
  }
  TABS.forEach((t, i) => {
    const b = must(`#pw-t-${t}`);
    b.addEventListener("click", () => pick(t), { signal });
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (d) { e.preventDefault(); pick(TABS[(i + d + 3) % 3], true); }
    }, { signal });
  });

  /* The page may close on a reader who scrolls away, never on the scroll that
     brings the figure into view: until the roll arrives there is no place to be
     away from. A reader who takes the wheel has arrived. */
  const arrived = () => { leafAt = scrollY; aim = null; };
  const take = (top: number, jump: boolean) => {
    leafAt = null;
    aim = clamp(top, 0, doc.scrollHeight - innerHeight);
    if (Math.abs(scrollY - aim) < 3) arrived(); else glide(aim, jump);
  };
  for (const n of ["wheel", "touchmove", "keydown"]) {
    addEventListener(n, (e) => { if (aim !== null && !leaf.contains(e.target as Node)) arrived(); }, { passive: true, signal });
  }

  /** Slides the roll aside and scrolls it, so that the figure stays in sight beside its page. */
  function place(id: string, jump: boolean) {
    const f = data.figures[id], flying = id === data.geryon.figure && flight;
    if (id === data.fall.figure && pin) {
      pin.classList.add("aside");
      pin.style.transform = small.matches ? "" : `translateX(${-Math.round(leaf.offsetWidth / 2)}px)`;
      /* he fills the window already, unless the reader comes from elsewhere or the page would cover his face */
      const y = f.centre.y * (calm ? 0 : g.z) - innerHeight * (small.matches ? 0.12 : 0.42);
      if (jump || small.matches) take(scrollY + pin.parentElement!.getBoundingClientRect().top + Math.max(y, g.down * 0.15), jump);
      else arrived();
      return;
    }
    const pic = flying || $<HTMLElement>(`#${f.stop} .pw-pic`);
    if (!pic) return;
    const { x0, k } = slice(pic), r = pic.getBoundingClientRect();
    const now = new DOMMatrix(getComputedStyle(roll).transform).e;
    const p = flying ? { x: geryon.x - 110, y: geryon.y, r: 0 } : f.centre;
    const x = (p.x - x0) * k, y = p.y * k, free = doc.clientWidth - (small.matches ? 0 : leaf.offsetWidth);
    roll.style.transform = small.matches ? "" : `translateX(${Math.round(free / 2 - (r.left - now + x))}px)`;
    if (flying && !jump) {
      /* he flies to the strip above the page; near the top of his pit, follow him down */
      const lack = small.matches ? 520 * k - (innerHeight * 0.14 - r.top) : 0;
      arrived();
      tick();
      if (lack > 0) take(scrollY + lack, false);
      return;
    }
    figVeil = $(".pw-veil", pic);
    if (figVeil && p.r) light(figVeil, x, y, p.r * k * 1.25, p.r * k * 1.15, 0.62);
    take(scrollY + r.top + y - innerHeight * (small.matches ? 0.125 : 0.5), jump);
  }
  function turnTo(id: string, again = false, jump = false) {
    const f = data.figures[id];
    if (!f) return;
    if (fig === id && !again) { fold(true); return; }
    shut();
    road(false);
    pin?.classList.remove("aside");
    if (pin) pin.style.transform = "";
    figVeil?.classList.remove("on");
    from?.setAttribute("aria-expanded", "false");
    fig = id;
    from = handOf(id);
    from?.setAttribute("aria-expanded", "true");
    must(".pw-lw", leaf).textContent = `${f.where} · Canto ${f.canto}`;
    must("h2", leaf).textContent = f.name;
    must(".pw-ls", leaf).textContent = f.subtitle;
    must("#pw-t-who").textContent = f.question;
    must("#pw-t-canto").textContent = `Canto ${f.canto}`;
    must(".pw-tabs", leaf).setAttribute("aria-label", f.name);
    const [who, poem, why] = ["#pw-p-who", "#pw-p-canto", "#pw-p-why"].map((s) => must(s));
    for (const box of [who, poem, why]) box.replaceChildren();
    verse(who, f.verse);
    who.appendChild(el("hr"));
    const written = data.written.pages[id], w = who.appendChild(el("div")), y = why.appendChild(el("div"));
    if (written) {
      paragraphs(w, written.who, "who", written.by);
      paragraphs(y, written.why, "why", written.by);
    } else {
      void stand(id,
        blank(w, "Nobody has written this page yet. It is for an agent to write, from the sources."),
        blank(y, "Nobody has written what it means yet. It is for an agent to write, from the poem and its commentators."));
    }
    canto(poem, id);
    pick("who");
    leaf.classList.add("on");
    place(id, jump);
    leaf.focus({ preventScroll: true });
    remember(id);
    onPanel("figure", true);
  }
  function fold(back = false) {
    if (!fig) return;
    leaf.classList.remove("on");
    roll.style.transform = "";
    pin?.classList.remove("aside");
    if (pin) pin.style.transform = "";
    figVeil?.classList.remove("on");
    from?.setAttribute("aria-expanded", "false");
    if (back) from?.focus({ preventScroll: true });
    fig = from = aim = null;
    onPanel("figure", false);
  }
  const remember = (id: string) => history.replaceState(history.state, "", `#${id}`);
  must(".pw-x", leaf).addEventListener("click", () => fold(true), { signal });
  $$(".pw-hand, .pw-hit, .pw-lk, .pw-gery img").forEach((b) => {
    const id = b.dataset.f;
    if (!id) return;
    const h = handOf(id);
    b.addEventListener("click", (e) => { e.stopPropagation(); turnTo(id); }, { signal });
    if (h && b !== h) {
      b.addEventListener("mouseenter", () => h.classList.add("hot"), { signal });
      b.addEventListener("mouseleave", () => h.classList.remove("hot"), { signal });
    }
  });
  document.addEventListener("click", (e) => {
    const t = e.target as Element;
    if (open && !rib.contains(t) && !open.contains(t) && !t.closest(".pw-hand, .pw-ledge, .pw-nine")) shut();
    if (!t.closest(".pw-map, .pw-way")) road(false);
    if (fig && !leaf.contains(t) && !t.closest(".pw-map, .pw-way, #pw-about") && document.contains(t)) fold();
  }, { signal });

  /* ---- Minos: as many turns of the tail as circles to fall */
  const minos = $(`#${data.minos.stop} .pw-pic`);
  let tail: { clip: SVGRectElement; tip: SVGGElement }[] = [], tailReady: Promise<void> | null = null, winding = 0;
  const LEFT = 384, RIGHT = 816;
  function loadTail(pic: HTMLElement): Promise<void> {
    tailReady ??= (async () => {
      const res = await fetch(data.base + data.minos.tail, { signal });
      if (!res.ok) throw new Error(`the tail did not come: ${res.status}`);
      const t = (await res.json()) as { base: string; turns: string[]; tips: string[] };
      const v = document.createElementNS(NS, "svg");
      v.setAttribute("viewBox", "64 294 1072 2050");
      v.setAttribute("class", "ovl");
      v.setAttribute("aria-hidden", "true");
      v.innerHTML = `<defs>${t.turns.map((_, i) => `<clipPath id="pw-tc${i}"><rect x="${LEFT}" y="780" width="0" height="330"/></clipPath>`).join("")}</defs>${t.base}`
        + t.turns.map((d, i) => `<g clip-path="url(#pw-tc${i})">${d}</g>`).join("") + t.tips.map((d) => `<g class="tip">${d}</g>`).join("");
      pic.insertBefore(v, $(".pw-veil", pic));
      const clips = $$<SVGRectElement>("clipPath rect", v), tips = $$<SVGGElement>(".tip", v);
      tail = clips.map((clip, i) => ({ clip, tip: tips[i] }));
      setWound(2);
    })().catch((e) => { tailReady = null; throw e; });
    return tailReady;
  }
  function setWound(n: number) {
    tail.forEach(({ clip, tip }, i) => {
      const f = clamp(n - i, 0, 1);
      clip.setAttribute("x", String(RIGHT - (RIGHT - LEFT) * f));
      clip.setAttribute("width", String((RIGHT - LEFT) * f));
      tip.style.display = Math.abs(n - i - 1) < 0.001 ? "" : "none";
    });
  }
  function wind(n: number, done: () => void) {
    cancelAnimationFrame(winding);
    if (calm) { setWound(n); done(); return; }
    let t0: number | null = null;
    const step = (t: number) => {
      t0 ??= t;
      const e = clamp((t - t0) / (260 * n + 240), 0, 1);
      setWound(e < 1 ? n * e : n);
      if (e < 1) winding = requestAnimationFrame(step); else done();
    };
    winding = requestAnimationFrame(step);
  }
  if (minos) {
    $$(".pw-nine button").forEach((b) => b.addEventListener("click", () => {
      const n = Number(b.dataset.n), first = must(`#${data.minos.stop} .pw-band .pw-nine [data-n="${n}"]`);
      shut();
      $$(".pw-nine button").forEach((o) => o.setAttribute("aria-pressed", String(Number(o.dataset.n) === n)));
      const r = minos.getBoundingClientRect();
      glide(scrollY + r.top + 640 * (r.width / 1072) - innerHeight * (small.matches ? 0.27 : 0.38));
      const say = () => {
        if (signal.aborted) return;
        unroll(first, data.minos.circles[n - 1], minos, 640, 330, true);
        must(`.pw-nine [data-n="${n}"]`, rib).focus({ preventScroll: true });
      };
      loadTail(minos).then(() => wind(n, say), say);
    }, { signal }));
    $$(".pw-ledge").forEach((b) => b.addEventListener("click", () => {
      const n = Number(b.dataset.n);
      unroll(b, data.minos.circles[n - 1], minos, Number(b.dataset.y), 190, false);
      tailReady?.then(() => setWound(n), () => {});
    }, { signal }));
  }

  /* ---- Geryon swims down the coil of beads as you scroll */
  const flight = $(`#${data.geryon.stop} .pw-pic`), beast = $(".pw-gery");
  let geryon = { x: 600, y: 500 };
  function swim() {
    if (!flight || !beast) return;
    const r = flight.getBoundingClientRect();
    if (r.bottom < -200 || r.top > innerHeight + 200) return;
    const { x0, k } = slice(flight);
    const at = (innerHeight * (fig === data.geryon.figure && small.matches ? 0.14 : 0.47) - r.top) / k;
    const t = clamp((at - 330) / 71.22, 0.35, 8 * Math.PI - 0.5), s = Math.sin(t);
    geryon = { x: 536 + 262 * Math.cos(t), y: 330 + 71.22 * t + 74 * s };
    beast.style.transform = `translate(${(geryon.x - x0) * k - beast.offsetWidth / 2}px, ${geryon.y * k - beast.offsetHeight * 0.62}px) scale(${0.86 + 0.2 * s})`;
    (beast.firstElementChild as HTMLElement).style.transform = `scaleX(${calm || s >= 0 ? 1 : -1})`;
  }

  /* ---- the end: to the centre, over, and out */
  const stage = $(".pw-stage"), pin = $(".pw-pin"), axis = $("#pw-axis"), globe = $("#pw-globe"), last = $(".pw-last");
  const plates = $$(".pw-plate");
  /* In the paintings' units: the centre of the Earth, the two pictures' heights; and Lucifer's share of the globe. */
  const CENTRE = 1560, MID = 536, FALL = 2760, CLIMB = 2700, SHARE = 0.137;
  const g = { vw: 0, vh: 0, z: 1, v: 0.44, v1: 0, whole: 0, down: 0, hold: 0, turn: 0, up: 0, len: 0, size: 0 };
  let near = false, shown = "", turned = 0;
  function plan() {
    if (calm || !stage || !pin || !axis || !globe) return;
    const vw = doc.clientWidth, vh = pin.clientHeight || innerHeight, phone = small.matches;
    g.vw = vw; g.vh = vh;
    g.z = phone ? Math.max(vw / 696, 0.5) : Math.min(1.1, vw / 1072);
    const foot = phone ? vh * 0.3 : 215;                    /* what the caption takes */
    g.whole = Math.min(vw * 1.24, (vh - foot) * 1.03);      /* the Earth, whole */
    g.v1 = ((vh - foot) * 0.5) / vh + 0.012;
    g.down = CENTRE * g.z - vh * 0.44;
    g.hold = vh * 0.35;
    g.turn = Math.max(2300, vh * 3.1);
    g.up = (FALL + CLIMB - CENTRE) * g.z - vh * 0.56;
    g.len = g.down + g.hold + g.turn + g.up + vh * 0.75 + vh;
    stage.style.setProperty("--len", String(Math.round(g.len)));
    const W = 1072 * g.z, wide = vw > W + 4;
    axis.style.width = `${W}px`;
    axis.style.height = `${(FALL + CLIMB) * g.z}px`;
    const [lucifer, climb] = $$<HTMLImageElement>("img:not(.pw-sd)", axis);
    Object.assign(lucifer.style, { width: `${W}px`, height: `${FALL * g.z}px` });
    Object.assign(climb.style, { width: `${W}px`, height: `${CLIMB * g.z}px`, top: `${FALL * g.z}px` });
    /* on a wide window the ice, the rock and the night go on at both sides */
    $$<HTMLImageElement>(".pw-sd", axis).forEach((i, n) => {
      i.style.display = wide ? "" : "none";
      if (!wide) return;
      if (near && !i.src) i.src = i.dataset.src!;
      const low = n > 1;
      Object.assign(i.style, { width: `${W}px`, height: `${(low ? CLIMB : FALL) * g.z}px`, top: `${low ? FALL * g.z : 0}px`, left: `${n % 2 ? W - 0.5 : -W + 0.5}px`, transform: low ? "scaleY(-1)" : "scaleX(-1)" });
    });
    g.size = (0.2 * 1600 * g.z) / SHARE;                    /* its size where the painting hands over to the globe */
    for (const e of [globe, must("img", globe)]) e.style.width = e.style.height = `${g.size}px`;
  }
  const put = (e: HTMLElement, fx: number, fy: number, s: number, turn: number) => {
    e.style.transform = `translate(${g.vw / 2}px, ${g.vh * g.v}px) rotate(${turn}deg) scale(${s}) translate(${-fx}px, ${-fy}px)`;
  };
  function show(id: string) {
    if (id === shown) return;
    shown = id;
    plates.forEach((p) => p.classList.toggle("on", p.dataset.c === id));
    last?.classList.toggle("on", id === "end");
  }
  function fall() {
    if (calm || !stage || !axis || !globe) return;
    let p = -stage.getBoundingClientRect().top;
    if (p < -g.vh * 1.2 || p > g.len + g.vh) return;
    p = clamp(p, 0, g.len - g.vh);
    let fy = CENTRE * g.z, turn = 0, s = 1;
    g.v = 0.44;
    if (p < g.down) { fy = p + g.vh * 0.44; show(p < g.down * 0.12 ? "" : p < g.down * 0.6 ? "a0" : "a1"); }
    else if (p < g.down + g.hold) show("a1");
    else if (p < g.down + g.hold + g.turn) {
      const t = (p - g.down - g.hold) / g.turn, least = (g.whole / g.size) * 0.2;
      const q = t < 0.34 ? ease(t / 0.34) : t > 0.7 ? 1 - ease((t - 0.7) / 0.3) : 1;
      s = Math.exp(Math.log(least) * q);
      g.v = 0.44 + (g.v1 - 0.44) * q;
      turn = 180 * ease(clamp((t - 0.36) / 0.32, 0, 1));
      show(t < 0.1 ? "a1" : t < 0.86 ? "b" : "c0");
    } else {
      const c = p - g.down - g.hold - g.turn;
      turn = 180;
      fy += Math.min(c, g.up);
      show(c < g.up * 0.42 ? "c0" : c < g.up * 0.66 ? "c1" : c < g.up - g.vh * 0.1 ? "" : "end");
    }
    const whole = clamp((0.36 - s) / 0.14, 0, 1);
    put(axis, MID * g.z, fy, s, turn);
    axis.style.visibility = whole >= 1 ? "hidden" : "visible";
    globe.style.visibility = whole <= 0 ? "hidden" : "visible";
    globe.style.opacity = String(whole);
    if (whole > 0) put(globe, g.size / 2, g.size * (806 / 1600), s / 0.2, turn);
    turned = turn;
  }

  /* ---- where you are */
  const stops = $$(".pw-sec[id]"), links = $$<HTMLAnchorElement>(".pw-way a.pw-st"), dot = $("#pw-dot"), earth = $("#pw-sig"), way = must(".pw-way"), signs = $$(".pw-map, .pw-q");
  let here = "", roadAt = 0;
  function whereabouts() {
    const mid = innerHeight * 0.5;
    for (const sign of signs) sign.classList.toggle("pw-off", page.getBoundingClientRect().top > -40);
    let id = stops[0].id;
    for (const s of stops) if (s.getBoundingClientRect().top < mid) id = s.id;
    let at = data.dots[id], turn = 0;
    const r = stage?.getBoundingClientRect();
    if (r && r.top < mid) {
      id = data.fall.stop;
      at = [50, 50];
      if (!calm) {
        const c = (-r.top - g.down - g.hold - g.turn) / g.up;
        turn = turned;
        if (c > 0) { at = [50, 50 + clamp(c, 0, 1) * 36]; if (c > 0.55) id = data.fall.then; }
      }
      if (r.bottom < mid * 1.2) { id = data.fall.then; at = [50, 86]; turn = 180; }
    }
    dot?.setAttribute("cx", String(at[0]));
    dot?.setAttribute("cy", String(at[1]));
    earth?.setAttribute("transform", `rotate(${turn} 50 50)`);
    if (id === here) return;
    here = id;
    for (const a of links) if (a.hash === `#${id}`) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  }
  function road(on: boolean) {
    if (on === way.classList.contains("on")) return;
    roadAt = scrollY;
    way.classList.toggle("on", on);
    must(".pw-map").setAttribute("aria-expanded", String(on));
    /* the list opens at the place where the reader is */
    const now = $("[aria-current]", way)?.closest("li");
    if (on && now) way.scrollTop = now.offsetTop - way.clientHeight / 3;
    onPanel("road", on);
  }
  must(".pw-map").addEventListener("click", () => { shut(); fold(); road(!way.classList.contains("on")); }, { signal });

  /* ---- the sheet behind the "?": the browser opens and closes it */
  const about = must("#pw-about");
  about.addEventListener("toggle", (e) => {
    if ((e as ToggleEvent).newState !== "open") return;
    const sheet = must(".pw-ab", about);
    shut(); fold(); road(false);
    sheet.scrollTop = 0;
    sheet.focus({ preventScroll: true });
    void states().then((now) => {
      if (!now) return;
      const free = Object.keys(data.figures).filter((id) => now[id]?.state === "open");
      const line = must("#pw-open", about);
      line.textContent = free.length ? "Open to write now: " : "No page is open to write today.";
      free.forEach((id, i) => {
        const a = el("a", "", data.figures[id].name);
        a.href = `#${id}`; a.dataset.f = id;
        line.append(i ? ", " : "", a);
      });
      if (free.length) line.append(".");
    });
  }, { signal });
  /* A browser without popovers shows the sheet in its place at the foot of the page. */
  if (!("popover" in HTMLElement.prototype)) $$("[popovertarget]").forEach((b) => b.addEventListener("click", () => about.scrollIntoView(), { signal }));

  function goTo(id: string) {
    const to = document.getElementById(id);
    if (!to || !page.contains(to)) return;
    let top = to.getBoundingClientRect().top + scrollY - (to === stops[0] ? 200 : 0);
    if (id === data.fall.then && !calm && stage) top = stage.getBoundingClientRect().top + scrollY + g.len - g.vh;
    glide(top, true);
    remember(id);
  }
  page.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    road(false);
    if (about.contains(a)) about.hidePopover?.();
    if (a.dataset.f) turnTo(a.dataset.f, true, true); else goTo(a.hash.slice(1));
  }, { signal });

  /* ---- one pass for each frame of scrolling */
  let busy = 0;
  function tick() {
    busy = 0;
    swim();
    fall();
    whereabouts();
    if (way.classList.contains("on") && Math.abs(scrollY - roadAt) > 160) road(false);
    if (open && Math.abs(scrollY - ribAt) > innerHeight * 0.85) shut();
    if (aim !== null && Math.abs(scrollY - aim) < 3) arrived();
    if (fig && leafAt !== null && Math.abs(scrollY - leafAt) > innerHeight * 0.7) fold();
    if (open) {
      const held = open.closest(".pw-pic") ? open : minos, r = held?.getBoundingClientRect();
      if (r && (held === open ? r.bottom < -60 || r.top > innerHeight + 60 : r.bottom < innerHeight * 0.3 || r.top > innerHeight * 0.9)) shut();
    }
  }
  addEventListener("scroll", () => { busy ||= requestAnimationFrame(tick); }, { passive: true, signal });
  let wide = 0, high = 0;
  /** A phone's bars come and go while it scrolls: that is not a new window. */
  function lay(force = false) {
    const w = doc.clientWidth, h = innerHeight;
    if (!force && w === wide && Math.abs(h - high) < 130) return;
    wide = w; high = h;
    frames(); plan(); tick();
  }
  addEventListener("resize", () => lay(), { signal });
  small.addEventListener("change", () => lay(true), { signal });

  /* Until here the end is a plain sequence of pictures and words, and with reduced
     motion it stays one. */
  if (!calm) page.classList.add("pw-live");
  lay();

  /* The end weighs as much as the rest: it is fetched when the reader is on the way. */
  const watch = new IntersectionObserver((seen) => {
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      watch.unobserve(e.target);
      if (e.target === minos) loadTail(minos).catch(() => {});
      else {
        near = true;
        plan();
        $$<HTMLImageElement>("img:not(.pw-sd)", pin!).forEach((i) => { i.loading = "eager"; });
        fall();
      }
    }
  }, { rootMargin: "2600px 0px" });
  if (minos) watch.observe(minos);
  if (stage) watch.observe(stage);
  document.fonts?.ready.then(() => { if (!signal.aborted) lay(true); });

  /* An address can name a stop or a figure. "francesca" is both, and then it is the stop. */
  const answer = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (stops.some((e) => e.id === id) || id === data.fall.stop || id === data.fall.then) { fold(); goTo(id); }
    else if (id) turnTo(id, true, true);
  };
  addEventListener("hashchange", answer, { signal });
  if (location.hash) later(answer, 120);

  return {
    close: (panel) => { if (panel === "figure") fold(true); else if (panel === "ribbon") shut(true); else road(false); },
    destroy: () => { page.classList.remove("pw-live"); gone.abort(); watch.disconnect(); cancelAnimationFrame(busy); cancelAnimationFrame(winding); },
  };
}
