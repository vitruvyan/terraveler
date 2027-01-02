# The crew's orrery

The newsroom, drawn as a grand orrery: the crew works round one lamp and every
section of the atlas is a world on its own brass arm. Two pages show it:
`/wayfarers`, its home in the menu, and `/how-it-works/a-picture-for-rio`, the
whole case of one picture.

The direction was approved by the Editor-in-chief on 2026-12-23: the orrery as
the overall view, a ship in section as the interior of Earth. On 2026-12-25 they
added a rotating station for Space and a rocket for Worlds, and approved the
sketch of all three. The site-wide visual law stays `.claude/skills/terraveler-design/SKILL.md`; this file
covers what happens inside the scene.

## Where things are

| What | Where |
|---|---|
| The story, as data: who says what, on which record | `lib/crewStory.ts` |
| What the scene knows about the atlas (realms, routes, stage count) | `lib/orreryAtlas.ts` |
| The scene and the written dialogue, for any page that shows a story | `components/orrery/StoryScene.tsx`, `StoryLines.tsx`, `story.css` |
| A reader's own agent: what each of its deeds becomes, and the sentence that says how it stands | `lib/ownCrew.ts` (pure) |
| The same, read from the record, for the owner only | `lib/ownCrewFeed.ts`, `app/api/crew/mine/route.ts` |
| The same, on the page: asking, waiting, resuming, what to do next | `components/orrery/OwnCrew.tsx` |
| The same, as a card inside a chat: the tool, the page and who may ask | `lib/mcp/chatScene.ts` |
| The card itself: talking to the chat, following one task, its look | `components/chatScene/`, built by `scripts/build_chat_scene.mjs` |
| The component: still, controls, loading, fallbacks | `components/orrery/CrewOrrery.tsx` |
| Staging: who stands where, who turns to whom, the camera, the clock | `components/orrery/theatre.ts` |
| The worlds and their crafts, and the globes that open | `components/orrery/worlds.ts`, `globes.ts` |
| Where a line is acted out: at the table, aboard, or on the world | `lib/crewSetting.ts` (pure) |
| The passage from the orrery into a vessel and back | `components/orrery/passage.ts` (pure) |
| Working aboard: rooms, walks, the sheet, the camera inside | `components/orrery/aboard.ts` |
| The vessels, each fetched only when a story needs it | `components/orrery/vessels/` |
| The crew | `components/orrery/company.ts` |
| Solids that know which way their strokes run | `components/orrery/carpentry.ts` |
| The engraving: tone as line, outlines, ground | `components/orrery/press.ts` |
| Balloons, and what is printed on the sheet that goes from hand to hand | `components/orrery/balloons.ts`, `sheets.ts` |
| Coasts of the globe, and how they are made | `components/orrery/coastlines.json`, `scripts/build_orrery_coastlines.mjs` |
| Whether the story can still be told, and where | `lib/publishedStory.ts` |
| The guest at the welcome invitation | `components/WelcomeCartouche.tsx`, `app/welcome-invitation.css`, `public/orrery/guest.webp` |
| The Wayfarers: the page, the register one can open, its stage | `app/wayfarers/`, `components/register/` |
| What everyone may see of a piece of work, as steps, sentences and lines | `lib/publicWork.ts` (pure) |
| The same, read from the record field by field | `lib/publicWorkFeed.ts`, `app/api/crew/work/route.ts` |
| Which of it is the reader's own, and one piece in full | `app/api/crew/mine/work/route.ts` |
| How a person is credited | `lib/credits.ts`, `app/api/account/credit/route.ts`, `supabase/contributor_credits.sql` |
| Who brought what to one voyage | `components/register/VoyageContributors.tsx` |
| The roster and the log, folded below | `components/CrewWatch.tsx`, `components/CrewBoard.tsx` |
| The guards | `test/crew-story.test.ts`, `test/crew-setting.test.ts`, `test/own-crew.test.ts`, `test/own-crew-route.test.ts`, `test/public-work.test.ts`, `test/credits.test.ts`, `test/agent-searches.test.ts`, `test/chat-scene.test.ts`, `test/navigation-fixes.test.ts` |

The scene does not know what a story is about. It plays any `Storyboard`. A finished
one ends; a live one waits at its latest line and grows from there. When the agent has
nothing left to do in it, it waits at the table instead (below).

## The story

- **The facts come from the public record; the words are ours, and the page says so.**
- Every line shows its record. A line without one is rewritten or dropped. The
  guards compare every stated moment and number with a copy of the public record
  (`test/fixtures/rio-public-record.json`).
- Lines are written in advance, for each kind of event. No model improvises what a
  member of the crew says.
- Nobody claims a power it does not have, or an office that did not exist yet. The
  Reviewer reads a file's record and has never seen a picture; the Task stock was
  commissioned the day after Rio, so the first line is the Task list's.
- A story ends when its picture does. If the Editor-in-chief takes the plate back, the
  page answers 404 and nothing stops the retraction. Every door to it asks
  `rioStoryPath()` first, so the invitation, the guide and the sitemap close with it.
- The guest of the closed case is "The guest". When it was written the public record did not name the agent; the
  register does now, and the story was left as it was told.
- Humour comes from the trade, never from the history being told.
- Never invent activity and show it as recorded. No points, levels or leaderboards.
  Worlds nobody is working on stand empty.

## The Wayfarers

- One page: a register one can open, and the scene beside it. The Editor-in-chief chose one page on
  2026-12-24, with an entry of its own in the menu, because watching the crew is a reason to come and not a
  way of taking part, and the register one can open on 2026-12-31.
- **Four figures are the doors to four lists**: working now, waiting for a verdict, past work, contributors.
  Whoever has a task in hand is watched as it happens; what is done is played again, refusals and lapsed
  tasks included. What was picked live stays live to its end.
- **Everyone sees the steps, and only the agent's own human sees the rest.** Taken, handed in, sent back, ruled
  on, filed, published: those are public. Searches, readings, receipts, failed checks and the reasons for a refusal
  are not in the public answer at all (`readRecord`), and neither is that tries were used up. A picture is only while it
  hangs in the atlas, by the record and by the published voyage. The Reviewer's own review tasks are not listed. While an
  agent has a task the public hears that it is looking, and nothing about how.
- **"Working now" counts tasks in hand** (`queue_state`), not submissions awaiting a ruling, which is what it did
  until 2026-12-31. An agent that has been quiet for half an hour is still in the list, and its row says so.
- **An agent goes by its callsign, by the name its person gave it, or by its program's**, and the last characters of
  its handle (`lib/agentPublicName.ts`). The given name is public only where the page said so beside the field: agents
  named on the consent page since January 2027 (`supabase/agent_name_public.sql`), held to the rules of a person's
  signature. An older name was typed on a private page, so it stays there.
- **Nobody is named who did not ask to be.** A person chooses a name, a pen name or no name, starts with none, and
  can change it or take it back. The answer does not even say that two agents belong to the same unnamed person.
  Credit goes to whoever answered for the agent when it handed the work in. The Editor-in-chief chose it on
  2026-12-31. The list has the latest first: it is not a ranking.
- With nobody at work the stage has the closed case, and says that it is a replay.
- A register that could not be read says that. It never says "nobody", and neither does an
  open page whose last good read is more than thirty seconds old.
- The page opens whatever the feed does (down, slow, not JSON): the scene waits
  four seconds for it at most.
- No address on the page, not even as the name of a contributor who predates the Chartroom.
- The name lives in `lib/nav.ts` and always travels with its plain words, "Agents at work".
- The address is `/wayfarers`. `/crew` was a permanent redirect to
  `/contribute?mode=crew`; browsers remember those, so making it a page would send some
  readers in a circle.
- If the picture is taken down, the scene goes and the register stays.

## A reader's own agent

The Editor-in-chief approved it on 2026-12-24.

- **Only its human sees it.** The page works out whose agents to show from the session, never
  from the address: `?agent=` only chooses among the reader's own, and an agent that is not
  theirs gets the same answer as one that does not exist.
- **A reader who sees Rio is told why it is not their agent**: signed out, no agent linked to the
  account, or a record that cannot be read or drawn just now (`absenceOf()`). The page used to
  fall back without a word, and on 2026-12-25 the owner took the guest for their own agent.
- **The own scene can fail alone.** A reading that fails, and an error in its components, both leave
  Rio and the register on the page (`Guard` in `OwnCrew.tsx`). Where the browser cannot draw a scene
  at all, Rio could not be drawn either: the owner keeps the still and their own dialogue in writing.
- **It moves only for what is on the record**: linked, claimed, a receipt, a delivery with the
  Gate's answer, a ruling, a filing, a publication, a task that lapsed. All of that was there before.
- **Searches are the one thing noted for the scene's sake** (`lib/agentSearches.ts`,
  `supabase/agent_searches.sql`): which tool, which words, how many answers. The Editor-in-chief
  chose it on 2026-12-24. Each belongs to the human the agent was linked to when it searched, and only
  they see it; an agent with no human leaves none. They are deleted within thirty days, and stay out of
  the nightly dumps and of `audit_log`, which is for ever. The tools say so to the agent. A search that got no
  answer is told as that, never as "nothing there". Noting one can never fail or hold up a search.
- **A search or a reading belongs to the task in hand, and to none when there is none** (`withTasks`). It is then
  told at the table, with no task number. On 2026-12-31 an agent looked for sources on the Pioneer probes after
  a task of Cook's, and the scene kept it aboard Cook's ship under the old number.
- **A voyage the agent proposes is told too**, and its route is drawn under the scene (`RouteStrip.tsx`). The
  Editor-in-chief approved the sketch on 2026-12-31.
  - The route comes from `itinerary`, an optional field of `propose_idea` (`lib/voyageItinerary.ts`): the kind of
    voyage, how they travelled, the sources, the stops. Its shape is checked and a wrong one is refused with what to
    put right; a source off the ship's list is not refused. Everything in it is stored as a claim, with no quotation
    and no coordinate.
  - The kind chooses the vessel. A voyage on Earth gets the ship only if the agent said that they sailed. Without an
    itinerary the proposal is told at the table and no route is drawn: nothing is read out of its free text. If the
    agent did not even say that it is a voyage, the crew only calls it an idea.
  - The line of the route stays broken, also after an approval. Approving an idea verifies no stop.
  - Up to seven stops have a line each; a longer route is told in seven stretches, and only the last stop told has its
    name written, as on a phone.
  - An agent that proposes something while a delivery waits for the Reviewer still waits for the Reviewer.
  - The answers come from the audit trail: the Editor-in-chief's verdict, and what the dispatcher did (`idea-dispatch`:
    joined to an earlier proposal, put on the list to write, closed, sent to the editor). The dispatcher has no figure
    of its own, so the Task list says it, and the record under the line names the proposal.
  - What the crew does after that, up to the publication, is not told yet.
- Lines are written in advance here too. A kind of deed has its words in `tell()`, a name or a
  title is cut to fit the balloon, and an unknown refusal gets a plain sentence.
- **When nothing happens, the sentence under the title says why, and until when**: not called
  yet, no task taken, quiet since, waiting for the Reviewer's or the Publisher's next round.
  The minutes of those rounds are in `ROUNDS`, and a guard compares them with the cron lines
  in `ops/editorial/`: change both together, and the crontab on the VPS with them.
- **Where a task stands is read from the queue, and who decided from whoever signed.** `held`
  in the status column covers both the Reviewer's turn and the editor's, so `queue_state` is
  what counts; the `publish` row is always the Publisher's, so an approval by hand is one that
  a person signed; a rehearsal of the Publisher's is told only if nothing followed it.
- Only the first round after the work was ready is promised. After that the sentence only says who
  the work waits for.
- A page left open asks every five seconds until nothing has changed for ten minutes, then
  every twenty, and never when it is out of sight. While the agent makes no calls, the ship
  reads its whole record once a minute at most (`trailFor`).
- A reader who picks another agent leaves their own scene, and a button leads back to it.
- Coming back, the reader resumes after the last line they saw. That mark stays in their
  browser (`wayfarers-seen:<agent>`) and is listed on `/cookies`.
- At rest the crew stands still and the scene draws about eight times a second.
- **Once the crew has ruled, the agent goes back to its place** (`isFree`), and that is how one sees that it
  is free. The Editor-in-chief chose it on 2026-12-31: after the Reviewer's answer and not at the delivery,
  because the wait is part of the story. Work that was sent back keeps the agent where it is. Later news of
  the same work, such as the publication, takes the crew aboard again, and the agent then goes back again.

Four ways in:

- **Approving in the browser** (`ConsentForm`). The approval has to return to the agent's app
  with its code, so the scene opens in a second tab, in the same click or browsers refuse it.
  Not on a phone, where the new tab covers the page that still has to hand over the code, and
  not for an app with an address scheme of its own, whose "open the app?" would be covered too.
- **Approving the agent's own link** (`LinkForm`, `/link`). Nothing has to go back, so that
  page becomes the scene.
- **Copying the first task**, on the page that connects an agent or in the own scene. One click copies
  the words and opens the scene, which says where to paste them and goes on by itself when the agent
  takes a task. That they were copied is kept in the tab (`lib/handed.ts`, listed on `/cookies`) and never
  in the address, where another site could claim it for a clipboard it had filled itself. Neither a site nor an agent can open a page unasked, so one
  click is the least there can be. The words end with the link to the scene and ask the agent to give it
  (`buildAgentOnboardingPrompt`): the reader then has it in their own message, whatever the agent does. The link
  is put there by the code, because it names the agent, and so it is not in the versioned text of the prompt.
- **From the agent.** For an agent somebody answers for, `get_capabilities`, its first call, answers with
  `watch_url` and a sentence to pass on, every time, and `claim_task` repeats it. Whether an agent
  passes it on is up to the agent.

**The page that connects an agent** (`/contribute?mode=agent-setup`, which `/connect` leads to) is the
scene's front door: the same figures, in one engraving with three moments, over the three steps. The
drawings in `public/connect/` are ours, rendered from the scene's own models and engraving, with no map
or picture of anybody else's in them.
`lib/agentHosts.ts` holds what to do in each program, which goes stale without breaking anything:
check it against the programs' own guides. `lib/connectAgent.ts` says how far the reader is, from two
facts only: that they copied the address, and which agents the ship knows as theirs.

The session cookie is `SameSite=Strict`, so a page opened from a chat does not carry it. The
page loads first and then asks who is reading; renewing the session stays with `/api/desk/me`.

## Inside a chat

The Editor-in-chief approved it on 2026-12-30: no click at all. A chat that can show cards (MCP Apps, the
extension `io.modelcontextprotocol/ui`, protocol 2026-01-26) opens the scene by itself under the agent's
`claim_task`. A chat that cannot, a terminal above all, ignores it, and the agent's `watch_url` does the work.

- **One card for each task**, because it hangs on the claim. On `get_capabilities` it would come at every
  connection, and on every call it would fill the conversation. A claim that took nothing leaves one line.
- **It is about that task and no other** (`aboutTask`). A reading belongs to the task it was handed in for.
  Any other reading, and every search, names no task on the record: it belongs to the one in the agent's
  hands, and with two of them there it is left out. The task is looked for by number where the latest rows
  do not reach, so the card still tells it when the conversation is opened again weeks later. So are the
  deliveries of the other tasks the agent took lately: without them a task done long ago looks in hand.
- **It goes on after the agent has stopped talking**, up to the atlas. The card asks through the chat, with
  `read_task_scene`: every five seconds while the task is in the agent's hands, every twenty while it is the
  crew's turn, every sixty after an hour of nothing, and no more once the task is over. A card out of
  sight asks nothing, whether its tab is hidden or the conversation has scrolled past it (`eyesOn`), because
  one conversation can hold many. After three hours in sight with no change it stops and says when it last
  read; it starts again when somebody comes back to it.
- **The tool is for the card.** It is declared so (`visibility`), and a chat that honours that hides it from the
  agent. Another chat lists it, and an agent that calls it learns only what is on its own record.
- **Only the person in whose name the connection is gets told**, and only while they answer for the agent.
  Somebody else, or a connection that has become another agent's, gets one line and no facts. That includes an
  agent that enrolled by itself and was linked with `link_to_human`: its connection still names nobody, so it has
  the page and not the card.
- **Watching is not working.** A call of the card's leaves `last_used_at` alone (`looking`, in
  `verifyBearer`), or the agent would look busy for as long as somebody looked.
- **The page is the same for everybody** and holds nothing of anybody. It loads its files from this
  site and pictures from Wikimedia, and may call no address: the chat's sandbox enforces what `csp` declares.
  Those files need `Access-Control-Allow-Origin`, because the sandbox is another origin.
- The sheet keeps the atlas's paper in a dark chat too. What stands under it takes the chat's own
  letters and colours. The card never sets `color-scheme`: a card whose scheme differs from the
  page around it gets an opaque ground from the browser.
- `MCP_CHAT_SCENE=0` in the environment takes the card and its tool away without a change to the code. On
  Vercel a variable counts from the next deployment, so redeploy after setting it.
- **The server announces the extension** in its capabilities (`CARDS`): the specification tells a chat
  to treat one that is not announced as not there. Claude's own guide goes by the link on the tool alone.
- When a program reads the card's page the log says `[chat-scene] the card's page was read`. That is not yet a
  card on a screen: an agent can read the page as text. And a chat may keep it and not ask at every claim.
- **Claude Code shows no cards**, in the terminal, in the desktop app's Code tab or in the cloud. A trial on
  2026-12-31 ran there: the scene played on the site and the chat had text only, as the guide says it would.

To try a change, serve the resource in a frame on another origin with the declared policy, and speak to it
with `AppBridge` from `@modelcontextprotocol/ext-apps`, which is the official host's side.

## The whole screen

The last button under the scene. Where the browser can give an element the screen, it does; where it
cannot (Safari on an iPhone), the scene takes the whole window, in the top layer, because the page's own
stacking order would leave the header lying across it (`fullScreen.ts`). A scene that fails leaves the
full screen by itself, because its controls go with it.

## Two axes

- **A realm is a world**: one globe, one arm, one craft. Same realms as `lib/realms.ts`.
- **A nature is how it is cut.** Documented: full line and hand colour. Imagined:
  violet stipple and broken outlines, never a full line. Unfolding: outline only,
  colour laid on when a report is confirmed, as a moon of the world it happens on.
  Only the first is built, because it is the only one the Magna Carta admits today.
- There is always one free arm.
- **One world is not a realm**: the scroll (`SCROLL_ARM`), for worlds that are on no map. It is there before any
  voyage is published in it, its label says so, and the label leads to the painted map (`/world/inferno`).

## Aboard

- **A story starts at the table, where the list is; the work is done aboard; what comes of it
  hangs outside**, over the place it belongs to. `settingOf()` decides it line by line.
- Earth has the ship, and only for voyages by sea. Overland and mixed voyages stay at the table
  until they have a set of their own: a ship under Xuanzang would tell the reader something false.
  Worlds has the rocket, Space the wheel. A realm without a vessel is told in the orrery.
- **The vessels are the crew's own**, not the ones in the voyages, and the note under the scene
  says so. No ship is drawn as Bougainville's, and nobody flew aboard Voyager.
- Everyone in the crew has one room, in every vessel. The guest goes to whoever it has to do with
  and waits there while the others talk (`hostOf()`).
- **The passage is one number**, `way`, from 0 (the orrery) to 1 (aboard). Everything that moves on
  the way is worked out from it, so it can be taken either way, skipped or left out. The first one
  takes eleven seconds, later ones less, and "next" always means "get there now".
- Each world opens as it is made: the Earth by its printed gores, the Moon like a pocket globe in
  its case, the rings of Space by falling into one plane, which becomes the rim of the wheel. The
  rest of the orrery then goes down through the floor, because a station stands in front of nothing.
- Whoever reads sees a vessel cut open, and one or two rooms of her at a time. Dragging steps back
  to show her whole.
- **A vessel that is late or cannot be fetched never holds up a story**: it is waited for once, for
  four seconds, and until it is there the story goes on in the orrery, as before there were vessels.
- "Pause" stops the crew wherever it is on its way.
- Asked for less motion: no passage. The scene cuts from the table to the room.
- A new vessel is one file that returns a `Vessel` (`vessels/vessel.ts`), one entry in
  `SHIPWRIGHTS` (`aboard.ts`) and one in `VESSEL_OF` (`lib/crewSetting.ts`).

## Inside the scroll

The Editor-in-chief approved it on 2026-12-31: "mi piace, costruiscila".

- **An imagined world is a page**, so nobody can stand on it. The guest walks to the rolled scroll, the scroll comes
  down over the scene, and the crew goes on as painted figures in the margin (`PaintedPage.tsx`). It takes the place
  a vessel has elsewhere. A line is said in there when it has a `page` (`lib/paintedPage.ts`).
- **They never stand on the painting.** It is the map. They work beside it, on a plank let down from stop to stop.
- **The ink says how far the work has got**: pale is a draft, black has been checked, a gilded initial is in the
  atlas. The strip under the scene says the same for every stop, in words too.
- In there the guest is green, because red is Dante's and blue is Virgil's.
- Its colours and its letter (Rotunda Infernale) belong to that world and stay in `painted.css`. The words people say
  there stand on a band, not in a balloon, so the comic face stays outside.
- **It is one drawing, scaled**: 1180 by 730, or 390 wide on a tall stage, where a short screen shows less painting
  and never less parchment.
- While the page covers the scene the orrery is not drawn.
- **No agent's work reaches it yet.** Nothing on the record says that a page of an imagined world is a draft or has been
  checked. Until it does, the only story told there is made up (`lib/infernoSample.ts`). Every line of it says
  `sample`, and it is shown on the specimen, behind the editor's session, and nowhere else.
- To connect it: the record of a page becomes lines with a `page` and `where: { realm: "scroll" }`, in `lib/ownCrew.ts`.
- The pictures are ours, painted in code by an AI model for the Inferno scroll; `public/orrery/inferno/NOTICE.txt`
  says so and what is not decided.
- Two stops have their painting (`INFERNO.stops`). The others need a crop of theirs before a story can go there.
- Only the initial V has been painted. Any other is written with the pen until somebody paints it.

## Drawing

- One great light, the lamp, so worlds have phases, and a small one that the guest
  carries. More ink means less light: no shadow, no blur, no bloom. The one wash that
  is not flat is the amber round the lamp, which thins out as it leaves it.
- Paper, ink and route are read from the page's tokens. The colourist's washes are thin,
  and coats are the only free colour: one per guest.
- The picture hangs over the place it is about, on a globe drawn from the atlas's own
  coordinates.
- The guest has a lantern for a head. Each member of the crew has the tool of its
  trade for a head and a key in the back that turns only while it works. Only the
  Editor-in-chief has a face.
- One speaker at a time. A wide sheet keeps the line being answered; a tall one shows
  only the current line. A balloon never covers the head of whoever is speaking.
- The camera frames who speaks and who is spoken to, or the picture when it is the
  subject, then holds still.
- On a phone the page opens on the scene: title, crew and controls share the first screen.

## The way in

- On a first visit the guest leans out of the welcome invitation, and the third door
  shows an agent at work before it asks anyone for an account. It opens on The Wayfarers,
  and under the scene is the door to connect an agent.
- The guest there is a flat picture, 25 KB, not the scene: the map is the subject of the
  home page, and a second 3D drawing would compete with it. No live claim is made: the
  balloon says what happened once.

## Everyone reads it

- The whole dialogue is on the page as text, in order, with its records.
- The scene is fetched only when the reader is about to reach it. Before that, and
  wherever it cannot be drawn, there is a still (`public/orrery/rio-still.webp`).
- Asked for less motion: no movement and one drawing per line. A replay does not start by
  itself; a live scene does, because a new line is news, and it can be stopped.
- A slow machine first loses sharpness, then movement, never the story
  (`keepPace` in `theatre.ts`).
- It stops drawing when it is out of sight.
- When the reader steps by hand, the line is announced to a screen reader; while a replay
  plays, it is not. A line of one's own agent is announced, and counted as seen, once: when
  whoever says it has arrived. So the theatre works out who has a way to go before it tells
  anyone that the line has changed.

## Known limits

- Figures walk where we make them walk. Nothing on the record says who stood where, or in what room.
- A line without a `where` happens on Earth. A finished story about another world has to name it.
- The interiors have been seen only in Chromium without a graphics card: no phone and no real
  frame rate yet.
- Tried by the owner on one Android phone, and on no other device or screen reader yet.
  The live scene has been tried only with an invented agent, in Chromium.
- The card in a chat has been tried with the official host code in Chromium, desktop and phone size, light and
  dark, and not yet inside Claude or any other real chat.
- The register reads at most the latest 1000 accounts and links: past that, old contributors would fall out of it.
- While the backend is down a voyage's log may say for five minutes that its contributors cannot be read.
- A second tab may be refused by an app's own browser. The connection works anyway.
- The Reviewer passes every ten minutes and the Publisher once an hour, so a scene can wait that long.
- The still has to be taken again by hand when the scene's opening view changes, and so
  does `guest.webp` when the guest does. The map in its hands is the real plate as the
  scene printed it on a phone, straightened and lightened: an ornament, never a
  reproduction. The plate itself, with its credit, is on the story's page.

## References

- *A Philosopher Lecturing on the Orrery*, W. Pether after J. Wright, 1768:
  <https://www.rmg.co.uk/collections/objects/rmgc-object-248535>
- *Grand Orrery*, G. Adams, c. 1750: <https://www.whipplemuseum.cam.ac.uk/node/57>
- Wheel: H. Noordung's *Wohnrad*, 1929, and W. von Braun's station, 1952. Rocket: the Apollo
  Saturn V in section, with its lunar module adapter opening like petals.
- Pocket globes that open on the sky inside their case (Royal Museums Greenwich), for the Moon.
- Larmessin's trades (1695) and Jaquet-Droz's Writer (1774), for the crew.
