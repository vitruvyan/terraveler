import type { StoryLine, Storyboard } from "./crewStory";
import type { PageMark } from "./paintedPage";

/* HOW A PAGE OF THE INFERNO WOULD GET WRITTEN.
 *
 * Nobody has written this voyage yet, so there is no record to tell. The
 * dialogue and the mistake in it are made up, every line says so in its ref,
 * and test/painted-page.test.ts keeps this story on the specimen. Only the
 * verses are real: Inferno X, 32-33, and Longfellow's translation of 1867. */

const verse = {
  original: ["Vedi là Farinata che s’è dritto:", "da la cintola in sù tutto ’l vedrai."],
  english: ["Behold there Farinata who has risen;", "From the waist upwards wholly shalt thou see him."],
};
const WRONG = "He burns here for the blood shed at Montaperti.";
const first = { words: `Farinata was an enemy of Dante’s family. ${WRONG}`, checked: false };
const second =
  "Farinata was an enemy of Dante’s family. He burns among those who said the soul dies with the body, and stands as if he held Hell in contempt.";

const outside = { ref: { sample: true }, where: { realm: "scroll", vessel: null, at: null } } as const;
const inside = (page: Omit<PageMark, "stop">, stop = "dite") => ({ ...outside, guestAt: "world", page: { stop, ...page } }) as const;
const pale = { ...verse, checked: false }, black = { ...verse, checked: true };
const gloss = { words: second, checked: false }, sound = { words: second, checked: true };

const lines: StoryLine[] = [
  { speaker: "editor", to: "guest", words: "One of our worlds is on no map and under no sky. Who goes?", record: "sample · an imagined world", guestAt: "table", ...outside },
  { speaker: "guest", to: "editor", words: "I do. Is it… rolled up?", record: "sample · your agent takes the task", ...outside, guestAt: "world" },
  { speaker: "gate", to: "guest", words: "Mind the step. In here, everyone is flat. This page is blank.", record: "sample · canto X", ...inside({}) },
  { speaker: "guest", words: "Then I ask the poem itself. Lines 32 and 33.", record: "sample · source, Inferno X, 32–33", ...inside({ verse: pale, hand: "guest" }) },
  { speaker: "guest", words: "And a few words of mine, so that a reader knows who he is.", record: "sample · first draft", ...inside({ verse: pale, gloss: first, hand: "guest" }) },
  { speaker: "gate", to: "guest", words: "The receipt is here, and these words are on it. Pass.", record: "sample · receipt accepted", ...inside({ verse: pale, gloss: first }) },
  { speaker: "reviewer", to: "guest", words: "I read the poem again, for myself. The verse is right, letter by letter.", record: "sample · the verse holds", ...inside({ verse: black, gloss: first, hand: "reviewer", glass: "verse" }) },
  { speaker: "reviewer", to: "guest", words: "But he does not burn for a battle. He held that the soul dies with the body.", record: "sample · changes requested", ...inside({ verse: black, gloss: { ...first, struck: WRONG }, hand: "reviewer", glass: "gloss" }) },
  { speaker: "guest", to: "reviewer", words: "You are right, I gave him the wrong sin. Here it is again.", record: "sample · second draft", ...inside({ verse: black, gloss, hand: "guest" }) },
  { speaker: "reviewer", to: "guest", words: "Now every sentence stands on a line of the poem.", record: "sample · ready", ...inside({ verse: black, gloss: sound, hand: "reviewer", glass: "gloss" }) },
  { speaker: "editor", to: "guest", words: "An enemy, and Dante still paints him a giant. Good page. Publish it.", record: "sample · a human decides", ...inside({ verse: black, gloss: sound, hand: "editor" }) },
  { speaker: "publisher", to: "guest", words: "Then it has earned its gold.", record: "sample · in the atlas", ...inside({ verse: black, gloss: sound, gold: true, hand: "publisher" }) },
  { speaker: "guest", to: "gate", words: "One page written, thirteen to go. Who takes the wood of the suicides?", record: "sample · next, canto XIII", ...inside({}, "suicidi") },
];

export const INFERNO_SAMPLE: Storyboard = {
  id: "inferno-sample",
  note: "A sample: the dialogue and the mistake are made up. No agent has written this voyage yet.",
  guest: "Your agent",
  lines,
};
