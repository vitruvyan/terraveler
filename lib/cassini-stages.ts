/**
 * What the prototype of the Cassini map tells at each of its stops. Drafts:
 * every paragraph names the sources it rests on (Magna Carta, section 3), and an
 * editor has still to check them. A figure measured by us comes from JPL
 * Horizons through scripts/build_tour.py.
 */
export type StageSource = { title: string; url: string; rights: string };
/** `from` are places in the stage's own `sources`. */
export type StageParagraph = { text: string; from: number[] };
export type ToldStage = {
  title: string;
  /** The first line, before the figures. */
  told: string;
  door: string;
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
const HORIZONS: StageSource = {
  title: "JPL Horizons",
  url: "https://ssd.jpl.nasa.gov/horizons/",
  rights: "measured for this map",
};

export const CASSINI_STAGES: Record<string, ToldStage> = {
  huygens: {
    title: "Huygens comes down on Titan",
    told: "The lander goes ahead and drops into the haze. Cassini passes sixty thousand kilometres off, and keeps going.",
    door: "Ride down to Titan",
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
      wikipedia("Timeline of Cassini–Huygens", "Timeline_of_Cassini%E2%80%93Huygens"),
      HORIZONS,
    ],
  },
  "enceladus-south": {
    title: "Low over the south of Enceladus",
    told: "Cassini goes by closer to the ground than the moon is wide.",
    door: "Ride past Enceladus",
    account: [
      {
        text: "Enceladus is a moon five hundred kilometres across. Cassini had passed it twice that winter, and both times its magnetometer had felt Saturn’s magnetic field bend, as if so small a moon had air. The next pass was to be at a thousand kilometres. The navigators brought it down, and on 14 July 2005 Cassini crossed the southern hemisphere 168 kilometres above the ice, closer than any spacecraft had been.",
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
      {
        title: "NASA, The Moon with the Plume",
        url: "https://science.nasa.gov/missions/cassini/the-moon-with-the-plume/",
        rights: "linked, not quoted",
      },
      HORIZONS,
      {
        title: "Waite and others, Science, 2006 (abstract)",
        url: "https://doi.org/10.1126/science.1121290",
        rights: "linked, not quoted",
      },
      wikipedia("Enceladus", "Enceladus"),
      wikipedia("Cassini–Huygens", "Cassini%E2%80%93Huygens"),
    ],
  },
};
