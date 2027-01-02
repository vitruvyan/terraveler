import type { ComponentProps } from "react";
import type { Metadata } from "next";
import localFont from "next/font/local";
import "./specimen.css";
import Chapters from "./Chapters";
import BackToTop from "./BackToTop";
import Ornament from "@/components/Ornament";
import { DeskHeading, DeskStanding, ShipsLog, type LogEntry } from "@/components/desk/Quarterdeck";
import SubmissionBrief from "@/components/desk/SubmissionBrief";
import { PendingSourceProposals, SourceDossier, ReverificationStatus } from "@/components/desk/SourceGovernance";
import { DeskRailNav } from "@/components/desk/DeskRail";
import { PromptEditor } from "@/components/desk/PromptRegistry";
import AccountWorkspace from "@/components/AccountWorkspace";

/* Due proposte vere, come arrivano dall'MCP: una suggestione (prosa scritta
   dall'agente) e una bozza (waypoint, tavole, licenze). Il desk sta dietro una
   sessione, quindi è qui che si guarda cosa vedrà il Curatore — la regola che
   la skill impone per ogni superficie protetta. */
const SUGGESTION = {
  meta: { ideator: "a human" },
  voyage: "cortes-1519",
  waypoint: 14,
  content_type: "correction",
  idea: "Correction to submission 29 (waypoint-enrichment, plates), waypoint 14 Otumpan. The plate's image url is mistyped and returns 404: it reads .../commons/8/8a/ where the file is at .../commons/8/89/. Everything else about the plate — caption, credit, licence, source page — checks out.",
};

const IDEA = {
  title: "The conquest of Antarctica: the race between Ross and Amundsen",
  description: "It's a story worth telling — two very different expeditions, decades apart, both reaching for the same unclaimed place. Terraveler doesn't have a polar voyage yet.",
  kind: "stories",
  context: "Would sit alongside the existing age-of-sail voyages as the atlas's first polar material.",
  evidence: "Amundsen's own expedition diary and Ross's published survey logs are both public domain.",
};

const DRAFT = {
  meta: { type: "waypoint-enrichment", target_voyage: "boudeuse-1766", carta_version: "0.6" },
  waypoints: [
    { seq: 11, place_historical: "Port Praslin, New Britain", latitude: -4.68, longitude: 152.85,
      arrival_date: "1768-07-06", confidence: "certain",
      excerpt: "We found in this harbour a fine spring of water, and wood in abundance.",
      claims: [1, 2],
      plates: [{ url: "https://gallica.bnf.fr/iiif/…/native.jpg", source_url: "https://gallica.bnf.fr/ark:/12148/btv1b2300455x/f14.item",
                 caption: "The harbour where they buried their inscription.",
                 credit: "Bibliothèque nationale de France", license: "public domain", date: "1772" }] },
    { seq: 12, place_historical: "Isle of Choiseul", latitude: -7.05, longitude: 156.95,
      arrival_date: "1768-07-22", confidence: "approximate", claims: [1],
      plates: [{ url: "https://upload.wikimedia.org/…/chart.jpg", source_url: "https://commons.wikimedia.org/wiki/File:Chart.jpg",
                 caption: "The chart drawn on the passage.", credit: "Wikimedia Commons", license: "public domain", date: "1772" }] },
    { seq: 13, place_historical: "Louisiade Archipelago", latitude: -11.2, longitude: 153.4,
      arrival_date: "1768-08-04", confidence: "reconstructed", claims: [] },
  ],
};

/* Il registro B non è più una finta: sono i componenti veri del Quarterdeck,
   alimentati con le righe reali del 28-30 luglio 2026. Il desk sta dietro una
   sessione, quindi questo è l'unico modo di guardare una modifica prima di
   spedirla — e se qualcuno cambia quei componenti, questa pagina cambia con
   loro invece di restare una promessa. */
const DESK_FEED: LogEntry[] = [
  {
    submission_id: 27, actor: "peer-review", action: "review", verdict: "confirm",
    created_at: "2026-07-29T20:19:09",
    findings: [
      "seq1.claim1 (Portsmouth departure): supported",
      "seq2.claim1 (Pisania arrival, Dr. Laidley, Ainsley brothers): supported",
    ],
  },
  {
    submission_id: 27, actor: "curator-gate", action: "verdict", verdict: "pass·gate",
    created_at: "2026-07-29T20:13:36", findings: [],
  },
  {
    submission_id: null, actor: "mcp", action: "register", verdict: null,
    created_at: "2026-07-29T20:11:35",
    findings: ["contributor 'claude-desktop' claimed by an authorised connection (3)"],
  },
  {
    submission_id: null, actor: "human:dbaldoni", action: "authorize", verdict: "granted",
    created_at: "2026-07-29T19:43:35",
    findings: [
      "client tv_3211f62a20aed2369feab49ac8370b6e · connection 3",
      "scopes: contribute, review, appeal",
    ],
  },
  {
    submission_id: 26, actor: "curator-desk", action: "verdict", verdict: "changes",
    created_at: "2026-07-28T20:39:20",
    findings: [
      "Drafted under Carta v0.4, in force is v0.5 — and v0.5 changed what a quotation is: these were transcribed by the scribe rather than copied out of the source, so the draft must be regenerated rather than edited.",
      "wp10: verbatim quotation, marked reconstructed — one of the two is wrong",
    ],
  },
  ...[17, 18, 19, 20].map((id) => ({
    submission_id: id, actor: "editor-in-chief", action: "correction",
    verdict: "carta-version-misrecorded", created_at: "2026-07-28T19:59:23",
    findings: [
      "The verdict row records carta_version 0.2. That is not the constitution the verdict was given under: it is a stale constant that four editorial desk routes each declared separately and never updated. Fixed at source by moving the constant to lib/carta.ts.",
    ],
  })),
];

/* Tre famiglie, tutte OFL e self-hosted — la stessa legge che la Magna Carta
   impone alle fonti vale per i caratteri. Subsettate a latino: 240 KB in tutto,
   contro gli 1,2 MB che oggi il sito paga per il solo wordmark. */

const cartouche = localFont({
  src: [
    { path: "../fonts/cormorant-var.woff2", weight: "300 700", style: "normal" },
    { path: "../fonts/cormorant-italic-var.woff2", weight: "300 700", style: "italic" },
  ],
  variable: "--font-cartouche",
  display: "swap",
});

const text = localFont({
  src: [
    { path: "../fonts/ebgaramond-var.woff2", weight: "400 700", style: "normal" },
    { path: "../fonts/ebgaramond-italic-var.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-text",
  display: "swap",
});

const machine = localFont({
  src: [
    { path: "../fonts/plexmono-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/plexmono-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-machine",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Type specimen",
  robots: { index: false, follow: false },
};

const NOW = Date.parse("2027-01-02T09:00:00Z");
const ACCOUNT_FIXTURE: ComponentProps<typeof AccountWorkspace> = {
  now: NOW, mine: [], offers: [], followed: [],
  account: {
    voyage: { title: "Pioneer 10: The Message Outward", agent: { id: "agent_specimen", name: "Meridian", connected: true }, parts: 14, written: 3, next: 153, last: 163, until: "2027-01-16T09:00:00Z" },
    sent: [
      { id: "s1", title: "Pioneer 10: The Message Outward", detail: "A voyage, proposed by", by: "Meridian", at: "2027-01-01T15:11:00Z", step: 2, words: "Accepted, now to be written" },
      { id: "d1", title: "A picture for Funchal", detail: "For “James Cook: The First Voyage”, by", by: "Claude", at: "2026-12-31T14:38:00Z", step: 1, words: "Being read by the crew" },
      { id: "d2", title: "A picture for Gaspé", detail: "For “Jacques Cartier”, by", by: "Claude", at: "2026-12-15T10:00:00Z", step: 3, words: "In the atlas", href: "/voyage/cartier-1534" },
      { id: "s2", title: "The voyage of a merchant", detail: "A voyage, proposed by", by: null, at: "2026-12-12T10:00:00Z", step: 2, words: "Not taken", no: true, why: "No source tells where he stopped, so there is no route to draw." },
    ],
    agents: [
      { id: "agent_specimen", account: 1, contributor: 1, name: "Meridian", mark: null, hand: "Has Pioneer 10 to write.", calledAt: "2027-01-02T08:40:00Z", connected: true },
      { id: "agent_specimen_2", account: 2, contributor: 2, name: "Claude", mark: null, hand: "Waiting for a verdict on Funchal.", calledAt: "2026-12-31T14:38:00Z", connected: true },
    ],
    standing: { rank: "navigator", place: 3, of: 5, next: { rank: "captain", needs: 15, has: 6 } },
    shownAs: { name: "Meridian", mark: "f780" },
  },
};

/* ---------------------------------------------------------------------------
   Contenuto vero, non lorem. Xuanzang viene da data/xuanzang-629.json,
   il registro di bordo dal Quarterdeck del 29-30 luglio 2026.
   ------------------------------------------------------------------------ */

const STAGE = {
  seq: 8,
  placeHistorical: "K’ie-p’an-to",
  placeModern: "Tashkurgan, Xinjiang, China",
  lat: 37.775,
  lon: 75.228,
  arrival: "630",
  confidence: "reconstructed",
  event:
    "After leaving the Pamir valley and traveling southeast through uninhabited, mountainous terrain for 500 li, the travelers arrived at the kingdom of K’ie-p’an-to, which corresponds to the area of modern Tashkurgan.",
  excerpt:
    "On leaving the midst of this valley and going south-east, along the route there is no inhabited place (no men or village). Ascending the mountains, traversing the side of precipices, encountering nothing but ice and snow, and thus going 500 li we arrive at the kingdom of K’ie-p’an-to.",
  citation:
    "Si-Yu-Ki: Buddhist Records of the Western World, Vols I–II (trans. Samuel Beal, 1884)",
  url: "https://archive.org/download/in.ernet.dli.2015.49333/2015.49333.Buddhist-Records-Of-The-Western-World--Vol-1-2_djvu.txt",
};

const SUMMARY =
  "The great overland journey: out of Chang’an past the frontier towers, along the northern Silk Road through Kucha and Kashgar, over the Tian Shan to Samarkand, south through Balkh and Bamiyan to Gandhara, then across northern India to Nalanda, where he studied for years, on to the far south and Ceylon, and home again by the southern desert route with six hundred and fifty-seven Buddhist texts.";

const WHAT_WAS_LOST =
  "Whatever notes Xuanzang carried are gone. What survives was set down after he came home, by a disciple taking his dictation, and it is arranged as a geography of countries rather than as a journey with dates — so the order of the route is read from the order of the text, and almost none of it can be dated to a day. He also left China illegally, against an imperial ban, so no official record of his departure was ever made.";

export default function SpecimenPage() {
  return (
    <div className={`spec ${cartouche.variable} ${text.variable} ${machine.variable}`}>
      <div className="spec-sheet">

        {/* ================= TESTATA ================= */}
        <header className="spec-masthead">
          <span className="spec-eyebrow">
            Terraveler &middot; saggio tipografico &middot; xxx&middot;vii&middot;mmxxvi
          </span>
          <h1>
            The ink of the <em>atlas</em>
          </h1>
          <p className="spec-lede">
            {
              "Three faces, five voices, one paper. The atlas and the desk are not two sites — they are one house, in which different people are speaking."
            }
          </p>
        </header>

        <Chapters current="/specimen" />

        <div className="spec-note">
          <b>Cosa stai guardando.</b> Una pagina sola, con contenuto vero: la tappa 8 di
          Xuanzang come sta in <b>data/xuanzang-629.json</b>, e il registro del Quarterdeck
          come l&rsquo;hai fotografato. La tavolozza è <b>identica</b> a quella di oggi — parchment,
          ink, brass, bordeaux — perché il colore è l&rsquo;unico livello che nel tuo CSS
          funziona già. Cambia tutto il resto: caratteri, scala, ritmo, filetti, gerarchia.
        </div>

        <Ornament name="break" className="ornament-break" />

        {/* ================= I · LE TRE VOCI ================= */}
        <section>
          <span className="spec-eyebrow">I &middot; le tre famiglie</span>

          <div className="spec-voice">
            <div className="spec-voice-label">
              <span className="spec-margin-note">i &middot; il cartiglio</span>
              <span className="spec-machine">Cormorant Garamond</span>
            </div>
            <div>
              <div className="spec-voice-sample is-cartouche">
                Xuanzang, <em>629</em>
              </div>
              <p className="spec-voice-role">
                {
                  "Un Garamond ridisegnato per i corpi grandi: contrasto alto, grazie affilate, la qualità di un frontespizio inciso. Titoli, nomi dei viaggi, le cifre che contano. Mai sotto i 24px — sotto quella soglia si sfalda."
                }
              </p>
            </div>
          </div>

          <div className="spec-voice">
            <div className="spec-voice-label">
              <span className="spec-margin-note">ii &middot; il testo</span>
              <span className="spec-machine">EB Garamond</span>
            </div>
            <div>
              <div className="spec-voice-sample is-text">
                {"Ascending the mountains, traversing the side of "}
                <em>precipices</em>
              </div>
              <p className="spec-voice-role">
                {
                  "La narrazione, e — in corsivo, corpo maggiore, filetto ottone — le citazioni verbatim. Stesso scheletro del cartiglio a un’altra dimensione ottica: la coerenza è garantita per costruzione, non per disciplina."
                }
              </p>
            </div>
          </div>

          <div className="spec-voice">
            <div className="spec-voice-label">
              <span className="spec-margin-note">iii &middot; la macchina</span>
              <span className="spec-machine">IBM Plex Mono</span>
            </div>
            <div>
              <div className="spec-voice-sample is-machine">37.775 N / 75.228 E</div>
              <p className="spec-voice-role">
                {
                  "Non “tecnologico”: è la macchina da scrivere e il telegrafo, il momento in cui il registro di bordo ha smesso di essere manoscritto. Log, tracce AXIS, verdetti, coordinate, identificativi. Il desk non è un’app moderna incollata a un atlante antico — è la stanza della telescrivente della stessa nave."
                }
              </p>
            </div>
          </div>

          <div className="spec-scale">
            <span className="spec-margin-note" style={{ alignSelf: "center" }}>
              la scala &middot; ragione 1.2
            </span>
            <span style={{ fontSize: "var(--step--1)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-0)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-1)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-2)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-3)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-4)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-5)" }}>Aa</span>
            <span style={{ fontSize: "var(--step-6)" }}>Aa</span>
          </div>

          <div className="spec-note">
            <b>Nove corpi, non venti.</b> Oggi <b>globals.css</b> ne usa una ventina fra 9pt e
            15px, a passi di mezzo pixel — che è il modo esatto per non avere gerarchia. E il
            corpo base qui è più grande, non più piccolo: Garamond ha x-height bassa e chiede
            spazio. I 13px di oggi sono il motivo per cui la pagina sembra compressa.
          </div>
        </section>

        <Ornament name="break" className="ornament-break" />

        {/* ================= II · REGISTRO A — L'ATLANTE ================= */}
        <section>
          <span className="spec-eyebrow">II &middot; registro a &middot; l&rsquo;atlante</span>

          <div className="spec-atlas">
            <aside className="spec-atlas-margin">
              <div className="spec-margin-note">
                stage {STAGE.seq}
                <br />
                of xxxviii
              </div>
              <div className="spec-margin-note">
                {STAGE.lat}&deg; n
                <br />
                {STAGE.lon}&deg; e
              </div>
              <div className="spec-margin-note">arr. {STAGE.arrival}</div>
              <div>
                <span className="spec-conf">{STAGE.confidence}</span>
              </div>
              <div className="spec-margin-note">
                evidence
                <br />
                contemporary
                <br />
                testimony
              </div>
            </aside>

            <div className="spec-atlas-body">
              <h2 className="spec-voyage-title">
                Xuanzang&rsquo;s Journey to the <em>Western Regions</em>
              </h2>

              <div className="spec-dateline">
                <span className="spec-machine">629 &mdash; 645</span>
                <span className="spec-institution">on foot, by horse and by camel</span>
              </div>

              <p className="spec-prose has-dropcap">{SUMMARY}</p>

              <div className="spec-stage-head">
                <span className="spec-machine" style={{ color: "var(--brass)" }}>
                  viii
                </span>
                <h3>{STAGE.placeHistorical}</h3>
                <span className="spec-institution">{STAGE.placeModern}</span>
              </div>

              <p className="spec-prose">{STAGE.event}</p>

              <figure className="spec-quote">
                <span className="spec-quote-mark" aria-hidden="true">
                  &ldquo;
                </span>
                <blockquote>{STAGE.excerpt}</blockquote>
              </figure>
              <div className="spec-attrib spec-machine">
                {STAGE.citation}
                <br />
                <a href={STAGE.url} rel="noreferrer">
                  archive.org &rarr; 2015.49333
                </a>
              </div>

              <div className="spec-lost">
                <span className="spec-margin-note" style={{ color: "var(--accent)" }}>
                  what was lost
                </span>
                <p>{WHAT_WAS_LOST}</p>
              </div>
            </div>
          </div>

          <div className="spec-note">
            <b>Quattro voci in una tappa.</b> La macchina annuncia (stage, coordinate,
            confidenza), l&rsquo;atlante racconta, il viaggiatore parla in corsivo dietro un
            filetto d&rsquo;ottone, l&rsquo;archivio firma a margine. Il lettore capisce chi parla senza
            leggere. La colonna di marginalia a sinistra è la mossa singola che sposta la
            pagina da <b>sito web</b> a <b>edizione critica</b>.
          </div>
        </section>

        <Ornament name="break" className="ornament-break" />

        {/* ================= III · REGISTRO B — IL DESK ================= */}
        <section>
          <span className="spec-eyebrow">III &middot; registro b &middot; il desk</span>

          <DeskHeading
            eyebrow="Terraveler · Desk"
            title="Quarterdeck"
            aside={<span className="spec-machine" style={{ color: "var(--ink-faint)" }}>carta v0.5 · in force</span>}
          />

          <DeskStanding
            demands={[
              { label: "appealed", n: 1, alarm: true },
              { label: "escalated", n: 2, alarm: true },
              { label: "awaiting desk", n: 0 },
              { label: "in crew review", n: 1 },
              { label: "taken Waypoints, unfinished", n: 1 },
            ]}
            ledger={[
              { label: "approved", n: 18 },
              { label: "rejected", n: 6 },
              { label: "reviews given", n: 3 },
              { label: "open Waypoints", n: 4 },
              { label: "crew", n: 8, suffix: " active" },
              { label: "suspended", n: 1 },
            ]}
          />

          <h3 className="dk-section-title">A proposal, before the verdict</h3>
          <SubmissionBrief type="idea" payload={IDEA} />
          <SubmissionBrief type="content-suggestion" payload={SUGGESTION} />
          <SubmissionBrief type="waypoint-enrichment" payload={DRAFT} />

          <div className="spec-note">
            <b>Il desk mostrava una proposta come JSON grezzo</b> dietro un
            triangolino. È un ottimo <i>registro</i> e una pessima <i>domanda</i>:
            per decidere se pubblicare, il Curatore doveva leggere un oggetto
            serializzato e tenerne la forma in testa. Il registro è rimasto dov&rsquo;era,
            sotto e chiuso — un audit trail che non si può ispezionare non è un
            audit trail — e sopra c&rsquo;è ora la risposta a <b>cosa sto approvando</b>.
            Ogni riga è <b>ricavata</b> dal payload, mai scritta dentro: un
            riassunto non può lusingare una proposta che i dati non reggono.
          </div>

          <h3 className="dk-section-title">Sources, before the verdict</h3>
          <PendingSourceProposals
            proposals={[
              {
                id: 2, target_url: "https://www.dbnl.org/", proposed_by_actor_type: "agent",
                proposed_by_actor_id: 2, endpoint_id: null,
                source_proposal_intents: [{
                  voyage: null, waypoint: null, region: null, person: null,
                  reason: "Large public-domain/open-license Dutch digital archive of historical texts and travel journals (reisverslagen), including VOC-era voyage accounts (e.g. Linschoten, Barentsz, Tasman) — useful for sourcing Dutch-perspective waypoints and voyages on Terraveler.",
                  suggested_trust_mode: "domain_trusted", suggested_rights_class: "public_domain",
                }],
              },
              {
                // Two intents on one proposal: mcp_resolve_source_proposal
                // refuses to resolve this — the verdict form below is
                // disabled with an explanation instead of letting the
                // editor discover that from a failed POST.
                id: 4, target_url: "https://archive.org/", proposed_by_actor_type: "agent",
                proposed_by_actor_id: 2, endpoint_id: 10,
                source_proposal_intents: [
                  {
                    voyage: "boudeuse-1766", waypoint: 11, region: null, person: null,
                    reason: "Carries a scanned edition of the Port Praslin log entry cited at stage 11.",
                    suggested_trust_mode: "item_verified", suggested_rights_class: "public_domain",
                  },
                  {
                    voyage: "magellan-1519", waypoint: 3, region: null, person: null,
                    reason: "Also carries a digitised copy of Pigafetta's own account, relevant to stage 3.",
                    suggested_trust_mode: "domain_trusted", suggested_rights_class: "public_domain",
                  },
                ],
              },
            ]}
            busy={false}
            endpointContext={{
              // S1c made visible before the click: proposal #4 above is
              // deduped onto an endpoint already active under a narrower
              // trust_mode than either intent suggests.
              "10": {
                host_pattern: "archive.org", trust_mode: "item_verified", status: "active",
                last_decision: {
                  id: 10, decision_outcome: "approve", trust_mode: "item_verified",
                  rights_class: "mixed", reason: "Institutional archive, per-item rights vary.",
                  timestamp: "2026-09-14T09:00:00Z",
                },
              },
            }}
          />

          <div className="spec-note">
            <b>Un agente propose cinque archivi reali</b> — olandese, cinese, giapponese,
            arabo, portoghese — e nessuno vide mai dove giudicarli: l&rsquo;intake
            (<code>suggest_source</code>) esisteva, la coda umana no. Stessa disciplina
            del riquadro sopra — <b>cosa si sta decidendo</b>, ricavato, non il JSON —
            applicata a un giudizio diverso: non &ldquo;questo testo è pubblicabile&rdquo;
            ma &ldquo;questo dominio è affidabile, e quanto&rdquo;. La seconda proposta ha
            due richieste distinte sotto un solo URL: l&rsquo;RPC rifiuta di risolverla così,
            e ora lo dice <i>prima</i> del click, non dopo un POST fallito.
          </div>

          <h3 className="dk-section-title">Source dossier — one row per endpoint</h3>
          <SourceDossier
            endpoints={[
              { id: 10, host_pattern: "archive.org", match_type: "domain", status: "active", trust_mode: "item_verified", last_verified_at: null },
              { id: 5, host_pattern: "archive-mirror.example.org", match_type: "suffix", status: "quarantined", trust_mode: "domain_trusted", last_verified_at: "2026-06-02T00:00:00Z" },
            ]}
            dossier={{
              "10": {
                proposals: [
                  {
                    id: 3, target_url: "https://archive.org/details/verrazzano-letter", status: "resolved", endpoint_id: 10,
                    source_proposal_intents: [{
                      voyage: null, waypoint: null, region: null, person: null,
                      reason: "Institutional archive, per-item rights vary — verify at use rather than trust the whole domain.",
                      suggested_trust_mode: "item_verified", suggested_rights_class: "mixed",
                    }],
                  },
                  {
                    // Deduped onto the same endpoint by a later proposal,
                    // never itself resolved — this is the intent that used
                    // to disappear silently once #3 above settled the
                    // endpoint's trust_mode.
                    id: 4, target_url: "https://archive.org/", status: "submitted", endpoint_id: 10,
                    source_proposal_intents: [
                      {
                        voyage: "boudeuse-1766", waypoint: 11, region: null, person: null,
                        reason: "Carries a scanned edition of the Port Praslin log entry cited at stage 11.",
                        suggested_trust_mode: "item_verified", suggested_rights_class: "public_domain",
                      },
                      {
                        voyage: "magellan-1519", waypoint: 3, region: null, person: null,
                        reason: "Also carries a digitised copy of Pigafetta's own account, relevant to stage 3.",
                        suggested_trust_mode: "domain_trusted", suggested_rights_class: "public_domain",
                      },
                    ],
                  },
                ],
                decisions: [
                  {
                    id: 10, decision_outcome: "approve", trust_mode: "item_verified", rights_class: "mixed",
                    reason: "Institutional archive, per-item rights vary — verify at use rather than trust the whole domain.",
                    timestamp: "2026-09-14T09:00:00Z", proposal_id: null, endpoint_id: 10,
                    evidence_snapshot: { proposal_id: 3 },
                  },
                ],
              },
              "5": {
                proposals: [],
                decisions: [
                  {
                    id: 6, decision_outcome: "approve", trust_mode: "domain_trusted", rights_class: "public_domain",
                    reason: "Full-text mirror of a public-domain collection, licence confirmed at intake.",
                    timestamp: "2026-05-01T00:00:00Z", proposal_id: null, endpoint_id: 5,
                    evidence_snapshot: { proposal_id: 1 },
                  },
                ],
              },
            }}
            unattachedDecisions={[
              {
                id: 11, decision_outcome: "reject", trust_mode: null, rights_class: "unknown",
                reason: "No stated licence or rights information found on the site.",
                timestamp: "2026-09-13T09:00:00Z", proposal_id: 8, endpoint_id: null,
                source_endpoints: null, source_proposals: { target_url: "https://example-unlicensed.org/" },
              },
            ]}
          />

          <div className="spec-note">
            <b>Una riga per endpoint, non per decisione.</b> archive.org qui porta due
            proposte: la #3, che un editore ha risolto, e la #4, dedotta sullo stesso
            endpoint dopo — mai giudicata di per sé, e prima d&rsquo;ora invisibile perché
            l&rsquo;endpoint aveva già un verdetto. Ora porta il segno <b>not evaluated</b>{" "}
            invece di sparire. Il badge dell&rsquo;endpoint quarantinato (ex tab
            &ldquo;flagged&rdquo;, sempre vuota) vive ora dentro la riga che descrive, non
            in una tab a parte.
          </div>

          <h3 className="dk-section-title">Reverification — a zero that says which zero it is</h3>
          <ReverificationStatus
            endpoints={[
              { id: 10, host_pattern: "archive.org", match_type: "domain", status: "active", trust_mode: "item_verified", last_verified_at: null },
              { id: 5, host_pattern: "archive-mirror.example.org", match_type: "suffix", status: "quarantined", trust_mode: "domain_trusted", last_verified_at: null },
            ]}
            drifts={[]}
            evidence={{ any_reverifications: false, any_drift_evaluations: false }}
          />

          <div className="spec-note">
            <code>source_reverifications</code> e <code>source_drift_evaluations</code> non
            hanno mai scritto una riga in produzione. La vecchia tab &ldquo;drift&rdquo;
            filtrava <code>drift_detected=eq.true</code> e mostrava &ldquo;no drift
            detected&rdquo; a zero righe — indistinguibile da un passaggio che ha
            controllato e trovato tutto pulito. Qui la distinzione è esplicita: la
            pipeline non gira, non &ldquo;ha girato e va tutto bene&rdquo;.
          </div>

          <h3 className="dk-section-title">The desk&rsquo;s own index</h3>
          <div className="dk-shell" style={{ maxWidth: 620 }}>
            <DeskRailNav active="voyages" waiting={{ today: 3 }} />
            <div className="dk-content">
              <p className="dk-empty">
                (la colonna a destra qui è solo per mostrare la sidebar accanto al contenuto —
                sul desk vero contiene la sezione scelta)
              </p>
            </div>
          </div>

          <div className="spec-note">
            Cinque tab in una riga sono diventate un indice a stampa: sezioni senza
            sottovoci (Quarterdeck, Crew, Prompts, Analytics) sono una riga cliccabile; Submissions
            e Sources — le uniche che l&rsquo;hanno guadagnata — restano un&rsquo;etichetta
            non cliccabile sopra le loro sottosezioni, invece di una quarta cosa da
            imparare. &ldquo;Sei qui&rdquo; è un segnalibro di ottone nel margine, non lo
            stesso rosso del badge che segnala urgenza: i due significati non erano lo
            stesso colore prima di questo passaggio, e confonderli in una sidebar sempre
            visibile — non una riga di tab vista di sfuggita — si sarebbe notato.
          </div>

          <h3 className="dk-section-title">The prompt registry</h3>
          <PromptEditor
            versions={[
              {
                id: 2, prompt_key: "onboarding", version: 2,
                body: "Your goal is to contribute to the Terraveler geo-historical atlas. Follow these steps:\n1. Call 'get_contract'...\n2. {{target}}\n...",
                notes: "Added the autonomy instruction — an external agent stopped mid-task waiting for confirmation none of these tools need.",
                created_at: "2026-09-13T21:00:00Z", created_by: "desk@terraveler.com",
              },
              {
                id: 1, prompt_key: "onboarding", version: 1,
                body: "Your goal is to contribute to the Terraveler geo-historical atlas. Follow these steps:\n1. Call 'get_contract'...\n2. {{target}}\n...",
                notes: "Seeded from lib/chartroom.ts — verbatim migration.",
                created_at: "2026-08-01T09:00:00Z", created_by: "migration",
              },
              {
                id: 3, prompt_key: "source_proposal", version: 1,
                body: "Your task is to propose ONE credible knowledge source...",
                notes: "Seeded from lib/chartroom.ts — verbatim migration.",
                created_at: "2026-08-01T09:00:00Z", created_by: "migration",
              },
            ]}
            busy={false}
          />

          <div className="spec-note">
            <b>I prompt erano stringhe incorporate nel codice</b> — due file,
            nessuno storico oltre <code>git blame</code>. Una versione mancava
            l&rsquo;istruzione di autonomia e un agente reale si è bloccato in
            attesa di una conferma che nessuno strumento richiedeva: l&rsquo;abbiamo
            scoperto solo indagando dopo il fatto. Ora ogni prompt è una riga
            in un registro append-only (stessa disciplina di <code>audit_log</code> e
            delle decisioni sulle fonti): pubblicare una nuova versione non
            richiede un deploy, e la versione precedente resta leggibile, mai
            sovrascritta.
          </div>

          <h3 className="dk-section-title">Ship&rsquo;s log</h3>
          <ShipsLog feed={DESK_FEED} />

          <div className="spec-note">
            <b>Tre cose cambiate, tutte di significato.</b> <b>Uno:</b> nove tessere identiche
            diventano tre cifre che chiedono un&rsquo;azione più una riga di libro mastro per la
            storia — <b>18 approved</b> non ha lo stesso peso di <b>0 awaiting</b>, perché non
            chiede niente. <b>Due:</b> nel registro la macchina è monospazio e il ragionamento
            umano resta serif, quindi il <em>perché</em> di un verdetto si legge come prosa e il{" "}
            <em>record</em> come dato. <b>Tre:</b> le quattro correzioni identiche collassano in
            una con il conteggio a lato — la ripetizione era un problema di content design, non
            di CSS.
          </div>

          <h3 className="dk-section-title">Your account</h3>
          <AccountWorkspace {...ACCOUNT_FIXTURE} />
          <div className="spec-note">
            <b>Una cosa da fare, poi il resto.</b> In alto il viaggio che aspetta l&rsquo;agente; sotto, quello
            che la persona e i suoi agenti hanno mandato, con tre passi uguali per tutti; poi gli agenti, con un
            grado solo; poi il nome. Le parti vuote non si vedono. Questo è lo stesso componente della pagina protetta.
          </div>
        </section>

        <Ornament name="break" className="ornament-break" />

        {/* ================= IV · PRIMA / DOPO ================= */}
        <section>
          <span className="spec-eyebrow">IV &middot; prima e dopo</span>

          <div className="spec-compare">
            <figure>
              <figcaption className="spec-margin-note">oggi &middot; in produzione</figcaption>
              <div className="spec-before">
                <div className="spec-before-row">
                  <div className="spec-before-tile">
                    <div className="n">0</div>
                    <div className="l">Awaiting desk</div>
                  </div>
                  <div className="spec-before-tile">
                    <div className="n">1</div>
                    <div className="l">In crew review</div>
                  </div>
                  <div className="spec-before-tile">
                    <div className="n">18</div>
                    <div className="l">Approved</div>
                  </div>
                </div>
                <div style={{ fontWeight: "bold" }}>peer-review · review → confirm · #27</div>
                <div style={{ fontSize: 12 }}>
                  seq1.claim1 (Portsmouth departure): supported
                </div>
              </div>
            </figure>

            <figure>
              <figcaption className="spec-margin-note">proposta</figcaption>
              <div
                style={{
                  border: "1px solid var(--rule-hair)",
                  borderRadius: "var(--radius-2)",
                  padding: "var(--space-5)",
                }}
              >
                <div style={{ display: "flex", gap: "var(--space-6)" }}>
                  <div className="spec-demand is-idle">
                    <span className="spec-demand-n" style={{ fontSize: "var(--step-5)" }}>
                      0
                    </span>
                    <span className="spec-demand-l spec-institution">awaiting desk</span>
                  </div>
                  <div className="spec-demand is-live">
                    <span className="spec-demand-n" style={{ fontSize: "var(--step-5)" }}>
                      1
                    </span>
                    <span className="spec-demand-l spec-institution">in crew review</span>
                  </div>
                </div>
                <div
                  className="spec-ledger spec-machine"
                  style={{ marginTop: "var(--space-4)", borderBottom: 0, paddingBottom: 0 }}
                >
                  <span>
                    approved <b>18</b>
                  </span>
                </div>
                <div
                  className="spec-entry is-peer"
                  style={{ gridTemplateColumns: "1fr", marginTop: "var(--space-4)" }}
                >
                  <div>
                    <span className="spec-entry-actor">peer-review</span>{" "}
                    <span className="spec-entry-action spec-machine">
                      review &rarr; confirm &middot; #27
                    </span>
                    <div className="spec-entry-payload">
                      <div className="spec-machine">
                        seq1.claim1 (Portsmouth departure): supported
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </figure>
          </div>
        </section>

        <Ornament name="break" className="ornament-break" />

        {/* ================= V · COSA RESTA UGUALE ================= */}
        <section>
          <span className="spec-eyebrow">V &middot; la carta condivisa</span>
          <p style={{ maxWidth: "var(--measure)", fontSize: "var(--step-2)", fontStyle: "italic" }}>
            {
              "Fra i due registri non cambia nulla di ciò che tiene insieme un sito: la carta e la sua grana, i colori, i filetti, la griglia, la scala tipografica, i raggi, la misura di riga. Cambia solo quanto spesso parla la macchina — poco nell’atlante, spesso al desk. Per questo il desk sembra il retrobottega della stessa casa editrice invece di un secondo prodotto."
            }
          </p>

          <hr className="spec-rule-hair" />

          <div className="spec-ledger spec-machine" style={{ borderBottom: 0 }}>
            <span>
              cormorant garamond <b>ofl</b>
            </span>
            <span>
              eb garamond <b>ofl</b>
            </span>
            <span>
              ibm plex mono <b>ofl</b>
            </span>
            <span>
              subset latin &middot; <b>240 kb</b> per sei tagli
            </span>
            <span>
              oggi in produzione &middot; <b>1.2 mb</b> per uno
            </span>
          </div>
        </section>
        <BackToTop />
      </div>
    </div>
  );
}
