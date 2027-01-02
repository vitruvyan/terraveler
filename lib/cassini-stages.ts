/**
 * What the prototype of the Cassini map tells at each of its stops. Drafts:
 * every paragraph names the sources it rests on (Magna Carta, section 3), and an
 * editor has still to check them. A figure measured by us comes from JPL
 * Horizons through scripts/build_tour.py.
 */
export type StageSource = { title: string; url: string; rights: string };
/** `from` are places in the stage's own `sources`. */
export type StageParagraph = { text: string; from: number[] };
/** What opens one meeting: the button, and the line under it. */
export type StageDoor = { label: string; how: string };
export type ToldStage = {
  title: string;
  /** The first line, before the figures. */
  told: string;
  /** By the key of the meeting in lib/tours.ts: two, where the stage tells two. */
  doors: Record<string, StageDoor>;
  account: StageParagraph[];
  lost?: StageParagraph;
  sources: StageSource[];
};

const WIKIPEDIA = "CC BY-SA 4.0";
const wikipedia = (title: string, page: string): StageSource => ({
  title: `Wikipedia, ${title}`,
  url: `https://en.wikipedia.org/wiki/${page}`,
  rights: WIKIPEDIA,
});
const nasa = (title: string, url: string): StageSource => ({ title: `NASA, ${title}`, url, rights: "linked, not quoted" });
const MISSION = wikipedia("Cassini–Huygens", "Cassini%E2%80%93Huygens");
const TIMELINE = wikipedia("Timeline of Cassini–Huygens", "Timeline_of_Cassini%E2%80%93Huygens");
const QUICK_FACTS = nasa("Quick Facts", "https://science.nasa.gov/mission/cassini/quick-facts/");
const HOUR_BY_HOUR = "Hour by hour, on the true path";
const HORIZONS: StageSource = {
  title: "JPL Horizons",
  url: "https://ssd.jpl.nasa.gov/horizons/",
  rights: "measured for this map",
};

export const CASSINI_STAGES: Record<string, ToldStage> = {
  phoebe: {
    title: "Phoebe, the first moon",
    told: "On its way in, Cassini passes a dark moon that goes round the wrong way. It is the only time.",
    doors: { phoebe: { label: "Ride past Phoebe", how: HOUR_BY_HOUR } },
    account: [
      {
        text: "Nineteen days before it reached Saturn, Cassini passed its first moon. Phoebe is dark and small, 213 kilometres across. It circles almost four times farther out than Iapetus, and it goes round backwards. It was the first moon ever found by photography, on plates exposed in Peru in 1898. Voyager 2 had seen it in 1981 from more than two million kilometres, as a patch about eleven pixels wide.",
        from: [0],
      },
      {
        text: "There would be no second chance, because none of Cassini’s later orbits could bring it back here. The route and the date of arrival had been chosen to pass here. On 11 June 2004 the craft went by at about 2,070 kilometres, a thousand times closer than Voyager. It could not look and speak at once. All its cameras faced the moon, and only hours later did it turn to Earth and send what it had seen.",
        from: [0, 1],
      },
      {
        text: "The pictures showed a battered ball, with one crater almost half as wide as the moon itself. In places the craters were bright: under a blanket of dark material a few hundred metres thick there is ice. Phoebe had been taken for a captured asteroid. Scientists now tend to think that it came from much farther away, from among the icy bodies beyond Neptune, and that Saturn caught it.",
        from: [0],
      },
    ],
    sources: [
      wikipedia("Phoebe", "Phoebe_%28moon%29"),
      nasa("Significant Event Report for Week Ending 6/18/2004", "https://science.nasa.gov/missions/cassini/significant-event-report-for-week-ending-6182004/"),
    ],
  },
  arrival: {
    title: "Into orbit",
    told: "Cassini crosses the plane of the rings, turns its engine forward and lets Saturn catch it.",
    doors: { arrival: { label: "Ride into orbit", how: "Hour by hour, with the engine on" } },
    account: [
      {
        text: "To be caught by Saturn, Cassini had to lose some 620 metres a second at the right moment and in the right place. Nobody could help. A radio signal took more than an hour to cross the distance to Earth, and as long again to come back. The craft had to do it alone.",
        from: [0, 1],
      },
      {
        text: "First it crossed the plane of the rings, through the gap between the F ring and the G ring, with its great dish turned forward as a shield. About 700 specks of dust struck it every second. Then it turned its engine to face the way it was going, and fired for ninety-six minutes, passing some 20,000 kilometres above the clouds. In California it was still the evening of 30 June when word came that the burn was over. After almost seven years, Cassini was the first craft ever to orbit Saturn.",
        from: [0, 1, 2],
      },
      {
        text: "As soon as the engine stopped, it photographed the rings from close by. No picture had ever shown them in such detail: waves spreading through the ice, and edges cut into scallops. The next day Cassini passed Titan, at 339,000 kilometres. It would come back to that moon more than a hundred times.",
        from: [0, 2, 3],
      },
    ],
    sources: [
      MISSION,
      TIMELINE,
      nasa("At the Edge of an Alien World: Cassini Arrives at Saturn", "https://science.nasa.gov/missions/cassini/at-the-edge-of-an-alien-world-cassini-arrives-at-saturn/"),
      QUICK_FACTS,
    ],
  },
  huygens: {
    title: "Huygens comes down on Titan",
    told: "The lander goes ahead and drops into the haze. Cassini passes sixty thousand kilometres off, and keeps going.",
    doors: { huygens: { label: "Ride down to Titan", how: HOUR_BY_HOUR } },
    account: [
      {
        text: "For twenty-two days Huygens had coasted alone, with nothing awake aboard but a timer. At 09:06 on 14 January 2005 it met the top of Titan’s atmosphere, and its parachutes took it down through the haze for two hours and twenty-eight minutes. When the mission was planned, nobody could say whether it would come down on mountains, on a plain or in an ocean. It had been built to survive a splash.",
        from: [0, 1],
      },
      {
        text: "From above, its camera had shown what looked like drainage channels running across bright land into a dark sea. Huygens came down in the dark, and the sea was dry. It struck at about 4.5 metres a second, dug a hole twelve centimetres deep, bounced, slid a little way and rocked to a stop. Around it lay rounded pebbles, probably of water ice, on a ground like sand made of ice grains. The cold was 179 degrees below zero, and the light was that of Earth ten minutes after sunset. No craft has ever landed farther from home.",
        from: [0, 1],
      },
      {
        text: "Huygens was too small to speak to Earth. It spoke to Cassini, passing sixty thousand kilometres away, and Cassini heard it for an hour and ten minutes from the ground. That it heard anything is owed to a few engineers who distrusted the radio link. In 2000, with the craft already on their way, Boris Smeds of ESA won leave to test it from Earth, and the test failed: Cassini could not read a signal shifted by the probe’s own motion. The receiver could not be reprogrammed, so the flight path was changed instead.",
        from: [0, 1, 2],
      },
    ],
    lost: {
      text: "Huygens sent its pictures on two radio channels, half on each. The command to switch on Cassini’s receiver for one of them was missing, an error ESA acknowledged as its own. Some 350 pictures of Titan were sent and never received, and so were the wind measurements that only that channel carried. Radio telescopes on Earth, following the probe’s faint signal, recovered part of the wind. The pictures are gone.",
      from: [0, 1],
    },
    sources: [
      wikipedia("Huygens", "Huygens_(spacecraft)"),
      TIMELINE,
      HORIZONS,
    ],
  },
  "enceladus-south": {
    title: "Low over the south of Enceladus",
    told: "Cassini goes by closer to the ground than the moon is wide.",
    doors: { "enceladus-south": { label: "Ride past Enceladus", how: HOUR_BY_HOUR } },
    account: [
      {
        text: "Enceladus is a moon five hundred kilometres across. Cassini had passed it twice that winter, and both times its magnetometer had felt Saturn’s magnetic field bend, as if so small a moon had air. The next pass was to be at a thousand kilometres. The navigators brought it down, and on 14 July 2005 Cassini crossed the southern hemisphere less than 170 kilometres above the ice, closer than any spacecraft had been.",
        from: [0, 1, 2],
      },
      {
        text: "The south pole should have been the coldest place on the moon. It was warm, far too warm for sunlight to explain. The land around it was broken into ridges and fractures, strewn in places with blocks of ice ten to a hundred metres across, and almost without craters, which means that it is young. Four long fractures run near its centre. They are called the tiger stripes.",
        from: [0, 3],
      },
      {
        text: "Cassini had also flown through a cloud of gas, and only later was it clear what the cloud was. In November 2005 the cameras caught jets of ice rising from the south. The cloud was the plume they feed, thrown out from vents near the pole, and its ice supplies Saturn’s E ring. Ten years after this pass, NASA announced what lies under the ice: an ocean, all the way round.",
        from: [3, 4],
      },
    ],
    sources: [
      nasa("The Moon with the Plume", "https://science.nasa.gov/missions/cassini/the-moon-with-the-plume/"),
      HORIZONS,
      {
        title: "Waite and others, Science, 2006 (abstract)",
        url: "https://doi.org/10.1126/science.1121290",
        rights: "linked, not quoted",
      },
      wikipedia("Enceladus", "Enceladus"),
      MISSION,
    ],
  },
  "titan-lakes": {
    title: "The lakes of Titan",
    told: "Radar looks through the haze at a country in winter night, and finds it full of black patches.",
    doors: { "titan-lakes": { label: "Ride over the north of Titan", how: HOUR_BY_HOUR } },
    account: [
      {
        text: "Huygens had come down on dry ground. Yet Titan’s air is rich in methane, and near the poles it is cold enough for methane to lie on the ground as a liquid. Since the Voyagers, scientists had thought that there might be lakes there, or even oceans. Cassini had looked for the glint of the Sun on them, and at first saw none.",
        from: [0],
      },
      {
        text: "On 22 July 2006 it passed 950 kilometres above the far north. It was winter there, and the Sun had not risen for years. Radar needs no light, and it sees through haze. It found dozens of black patches, the smallest a kilometre across and some nearly thirty, and a few had channels running in or out. On a radar image black means that almost nothing comes back. The ground there had to be extremely smooth, as a still liquid is.",
        from: [0, 1, 2, 3],
      },
      {
        text: "They were the first lasting lakes known anywhere but on Earth, and they hold methane and ethane where ours hold water. Seas followed. Ligeia Mare, found in 2007, is a little larger than Lakes Michigan and Huron together, and Kraken Mare is about three times as large. They are strangely calm. Over a lake in the south, radar measured a surface flat to within three millimetres, and the waves later found on the northern seas were about a centimetre high.",
        from: [0],
      },
    ],
    sources: [
      wikipedia("Lakes of Titan", "Lakes_of_Titan"),
      nasa("Lakes on Titan", "https://science.nasa.gov/resource/lakes-on-titan/"),
      nasa("Timeline", "https://science.nasa.gov/mission/cassini/the-journey/timeline/"),
      HORIZONS,
    ],
  },
  iapetus: {
    title: "Iapetus, bright and dark",
    told: "Cassini the craft comes to the moon that Cassini the astronomer could see on one side only.",
    doors: { iapetus: { label: "Ride past Iapetus", how: HOUR_BY_HOUR } },
    account: [
      {
        text: "In October 1671 Giovanni Domenico Cassini found a moon to the west of Saturn. Some months later he looked for it on the eastern side, and could not see it. The next year it was the same. He understood why. One half of Iapetus is bright and the other dark, and it keeps the same face to Saturn, so that from Earth the bright half shows on one side and the dark half on the other. He saw it in the east at last in 1705, with a better telescope.",
        from: [0],
      },
      {
        text: "The craft that bears his name passed on 10 September 2007, some 1,600 kilometres up. The dark ground proved to be a skin, in places only tens of centimetres thick, and small meteorites had punched through it to the bright ice beneath. The first dark dust probably came from outside, perhaps from Phoebe. The Sun did the rest. Dark ground grows warmer and loses its ice, and the ice settles again where it is bright and cold. The dark half darkens, and the bright half brightens.",
        from: [0, 1],
      },
      {
        text: "Along the equator of the dark half runs a ridge some 1,300 kilometres long. Its peaks rise as much as twenty kilometres above the plains, among the tallest mountains known. Cassini had discovered it on the last day of 2004, and nobody is sure how it was made. While the craft was sending its new pictures home, a cosmic ray struck it and put it into safe mode. All the data were recovered.",
        from: [0, 1],
      },
    ],
    sources: [wikipedia("Iapetus", "Iapetus_%28moon%29"), MISSION],
  },
  plume: {
    title: "Through the plume of Enceladus",
    told: "Twice, seven years apart, Cassini flies through what Enceladus throws out into space.",
    doors: {
      "plume/2008": { label: "Ride the pass of 2008", how: "The nearest it ever came to a moon" },
      "plume/2015": { label: "Ride the pass of 2015", how: "The deepest it went into the plume" },
    },
    account: [
      {
        text: "Cassini was not designed to fly through a plume. After it found one at Enceladus, its flight plan was changed so that it could pass closer. On 9 October 2008 it went by 25 kilometres above the ice, at almost eighteen kilometres a second. It never came closer to any moon of Saturn.",
        from: [0, 1, 2, 3, 4],
      },
      {
        text: "On 28 October 2015 it went deeper into the plume than ever before, 49 kilometres above the south pole. Pass after pass, its instruments had found water vapour, carbon dioxide, ammonia and simple organic compounds. Salt in the grains showed that they come from a salty sea under the ice. This time they found hydrogen. After months of work, in April 2017, NASA announced that it is most likely made on the floor of that sea, where hot water meets rock.",
        from: [0, 5],
      },
      {
        text: "On Earth there are microbes that live by joining hydrogen to carbon dioxide. That does not mean that anything lives in Enceladus, and Cassini carried no instrument that could tell. It showed that water, energy and the right materials are there together, under the ice of a moon five hundred kilometres across.",
        from: [0, 2],
      },
    ],
    lost: {
      text: "On 12 March 2008 Cassini had already flown through the plume, about fifty kilometres up, and its dust analyser recorded nothing. The software had failed. What the grains of that day were made of was never measured.",
      from: [5],
    },
    sources: [
      wikipedia("Enceladus", "Enceladus"),
      TIMELINE,
      nasa("Enceladus Flyby 21 (E-21): Deepest Dive Through the Plume", "https://science.nasa.gov/missions/cassini/enceladus-flyby-21-e-21-deepest-dive-through-the-plume/"),
      nasa("Timeline", "https://science.nasa.gov/mission/cassini/the-journey/timeline/"),
      HORIZONS,
      MISSION,
    ],
  },
  earth: {
    title: "Earth, from the shadow of Saturn",
    told: "With the Sun hidden behind the planet, Cassini looks back the way it came.",
    doors: { earth: { label: "Look from where Cassini was", how: "A night in the shadow, hour by hour" } },
    account: [
      {
        text: "On 19 July 2013 Cassini was in the shadow of Saturn, 1.2 million kilometres from the planet. With the Sun hidden, it could turn its cameras that way without harm, and photograph the rings lit from behind. In just over four hours it took 323 pictures. In some of them there is a pale point with a fainter one beside it. They are Earth and the Moon, 1.45 billion kilometres away.",
        from: [0, 1, 2],
      },
      {
        text: "The light in that point had left Earth eighty minutes earlier. Carolyn Porco, who led the camera team, had wanted people to know in advance, and at that hour to look up and smile. Earth had been photographed from the outer solar system twice before. This was the first time that those in the picture had been told.",
        from: [0, 1, 2],
      },
      {
        text: "It took about two months to fit 141 of the pictures into one view, more than 640,000 kilometres wide. Venus and Mars are in it too, and seven of Saturn’s moons. It was published on 12 November 2013, and Porco dedicated it to the astronomer Carl Sagan. To make Earth easier to find, it was brightened eight and a half times.",
        from: [0, 1],
      },
    ],
    sources: [
      wikipedia("The Day the Earth Smiled", "The_Day_the_Earth_Smiled"),
      nasa("The Day the Earth Smiled", "https://science.nasa.gov/photojournal/the-day-the-earth-smiled/"),
      HORIZONS,
    ],
  },
  finale: {
    title: "The grand finale",
    told: "With its fuel almost gone, Cassini flies between Saturn and its rings, and the last time it goes in.",
    doors: {
      "finale/dive": { label: "Ride the first dive", how: "Between the rings and the clouds" },
      "finale/end": { label: "Ride the last hours", how: "To the last signal it sent" },
    },
    account: [
      {
        text: "By 2017 Cassini was running out of fuel. Once it could no longer be steered, it might one day have struck Enceladus or Titan, and carried there some microbe from Earth. In 2010 NASA had chosen another end for it: Saturn itself.",
        from: [0, 1],
      },
      {
        text: "On 22 April 2017 it passed close to Titan for the last time, 980 kilometres up, and the pull of Titan moved its path inside the rings. Four days later it flew between the rings and the planet, through a gap 2,400 kilometres wide, at thirty-four kilometres a second. No craft had ever been there. It went through twenty-two times. Those passes suggested that the rings are young, between ten and a hundred million years old. The rings also gave the length of Saturn’s day, read in the waves that the planet raises in them: ten hours, thirty-three minutes and thirty-eight seconds.",
        from: [0, 1, 2],
      },
      {
        text: "On 15 September it did not come out again. It entered the atmosphere with its antenna towards Earth and its thrusters firing to hold it there, and sent home what eight of its instruments were measuring. The last signal was received at 11:55:46, half a minute later than foreseen. It had been eighty-three minutes on the way. Cassini had burned up long before it arrived, after thirteen years and almost three hundred turns round Saturn.",
        from: [0, 3, 4, 5],
      },
    ],
    lost: {
      text: "One instrument was silent at the end. The plasma spectrometer, which had sampled the charged particles around Saturn, Titan and Enceladus, had been shut down for good in 2012 after repeated short circuits. Cassini went into Saturn without it.",
      from: [0],
    },
    sources: [
      MISSION,
      nasa("Cassini Mission Prepares for ‘Grand Finale’ at Saturn", "https://www.nasa.gov/news-release/nasas-cassini-mission-prepares-for-grand-finale-at-saturn/"),
      HORIZONS,
      nasa("Cassini Spacecraft Ends Its Historic Exploration of Saturn", "https://www.nasa.gov/news-release/nasas-cassini-spacecraft-ends-its-historic-exploration-of-saturn/"),
      nasa("End of Mission Timeline", "https://science.nasa.gov/mission/cassini/grand-finale/cassini-end-of-mission-timeline/"),
      QUICK_FACTS,
    ],
  },
};
