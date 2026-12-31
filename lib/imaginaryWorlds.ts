/**
 * What the "Imaginary worlds" section shows (app/worlds). The stops are Dante's own words and places, copied from the
 * map package of the Inferno; the pictures under public/worlds/previews are small copies of its fourteen paintings.
 */
export interface StripStop { picture: string; name: string; where: string; locus: string; lines: string[] }

export const INFERNO_STOPS: readonly StripStop[] = [
  {"picture":"s01_selva.webp","name":"La selva","where":"Before hell","locus":"I 1–3","lines":["Nel mezzo del cammin di nostra vita","mi ritrovai per una selva oscura,","ché la diritta via era smarrita."]},
  {"picture":"s02_porta.webp","name":"La porta","where":"The threshold","locus":"III 7–9","lines":["Dinanzi a me non fur cose create","se non eterne, e io eterna duro:","lasciate ogni speranza, voi ch’entrate."]},
  {"picture":"s03_acheronte.webp","name":"Acheronte","where":"The river","locus":"III 82–84","lines":["Ed ecco verso noi venir per nave","un vecchio, bianco per antico pelo,","gridando: «Guai a voi, anime prave!"]},
  {"picture":"s04_limbo.webp","name":"Il Limbo","where":"First circle","locus":"IV 100–102","lines":["e piú d’onore ancor assai mi fenno,","ch’e’ sí mi fecer de la loro schiera,","sí ch’io fui sesto tra cotanto senno."]},
  {"picture":"s05_minos.webp","name":"Minosse","where":"Second circle","locus":"V 11–12","lines":["cignesi con la coda tante volte","quantunque gradi vuol che giú sia messa."]},
  {"picture":"s06_francesca.webp","name":"Francesca","where":"Second circle","locus":"V 73–75","lines":["I’ cominciai: «Poeta, volentieri","parlerei a quei due che ’nsieme vanno,","e paion sí al vento esser leggieri»."]},
  {"picture":"s07_cerbero.webp","name":"Cerbero","where":"Third circle","locus":"VI 13–15","lines":["Cerbero, fiera crudele e diversa,","con tre gole caninamente latra","sopra la gente che quivi è sommersa."]},
  {"picture":"s08_dite.webp","name":"La città di Dite","where":"Fifth and sixth circles","locus":"X 35–36","lines":["ed el s’ergea col petto e con la fronte","com’avesse l’inferno in gran dispitto."]},
  {"picture":"s09_suicidi.webp","name":"La selva dei suicidi","where":"Seventh circle","locus":"XIII 37–39","lines":["Uomini fummo, e or siam fatti sterpi:","ben dovrebb’esser la tua man piú pia,","se state fossimo anime di serpi."]},
  {"picture":"s10_volo.webp","name":"Gerione","where":"From the seventh to the eighth","locus":"XVII 115–117","lines":["Ella sen va notando lenta lenta,","rota e discende, ma non me n’accorgo","se non ch’al viso e di sotto mi venta."]},
  {"picture":"s11_malebolge.webp","name":"Malebolge","where":"Eighth circle","locus":"XVIII 1–3","lines":["Luogo è in inferno detto Malebolge,","tutto di pietra di color ferrigno,","come la cerchia che dintorno il volge."]},
  {"picture":"s12_cocito.webp","name":"Cocito","where":"Ninth circle","locus":"XXXII 22–24","lines":["Per ch’io mi volsi, e vidimi davante","e sotto i piedi un lago, che per gelo","avea di vetro e non d’acqua sembiante."]},
  {"picture":"s13_lucifero.webp","name":"Lucifero","where":"The centre of the Earth","locus":"XXXIV 28–29","lines":["Lo ’mperador del doloroso regno","da mezzo il petto uscía fuor de la ghiaccia;"]},
  {"picture":"s14_ascesa.webp","name":"Le stelle","where":"The shore of Purgatory","locus":"XXXIV 139","lines":["e quindi uscimmo a riveder le stelle."]},
];

/** Works out of copyright that tell a journey through a world nobody has drawn here yet. */
export const NOT_DRAWN: readonly { title: string; by: string; line: string }[] = [
  { title: "Utopia", by: "Thomas More, 1516", line: "One island, shaped like a crescent moon, with fifty-four cities." },
  { title: "Gulliver’s Travels", by: "Jonathan Swift, 1726", line: "Four voyages, to people too small, too large, too clever and too good." },
  { title: "The Blazing World", by: "Margaret Cavendish, 1666", line: "A lady sails past the North Pole into another world, and becomes its empress." },
  { title: "A True Story", by: "Lucian of Samosata, 2nd century", line: "A ship is blown to the Moon, then swallowed by a whale with a country inside." },
];

/** One stop taken apart for the guide: the city of Dis, as its manifest describes it. */
export const EXAMPLE_STOP = {
  picture: "/worlds/previews/stop-example.webp",
  width: 1072, height: 1780,
  alt: "The burning walls of Dis. Three Furies stand on a tower, an angel opens the gate, and below Farinata rises from a tomb in flames.",
  figures: [
    {"id":"furies","name":"The Furies","subtitle":"Three women with snakes for hair","locus":"IX 37–39","areas":[{"x":465,"y":150,"w":340,"h":275}],"pointer":{"x":850,"y":190}},
    {"id":"angel","name":"The messenger","subtitle":"The angel who opens the gate","locus":"IX 89–90","areas":[{"x":245,"y":575,"w":335,"h":260}],"pointer":{"x":320,"y":850}},
    {"id":"farinata","name":"Farinata","subtitle":"Manente degli Uberti, 1212 to 1264, of Florence","locus":"X 35–36","areas":[{"x":400,"y":1060,"w":330,"h":335},{"x":395,"y":1395,"w":510,"h":170}],"pointer":{"x":350,"y":1160}},
    {"id":"cavalcante","name":"Cavalcante","subtitle":"A father, in the same tomb","locus":"X 58–60","areas":[{"x":730,"y":1285,"w":130,"h":112}],"pointer":{"x":810,"y":1225}},
  ],
};
