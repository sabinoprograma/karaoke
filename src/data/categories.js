export const CATEGORIES = [
  {
    id: 'trending_ar',
    name: 'Hits Argentina',
    icon: 'star',
    query: '"karaoke" (ke personajes | luck ra | emilia | maria becerra | tini)',
    isCategory: true,
  },
  {
    id: 'duos',
    name: 'Dúos / Parejas',
    icon: 'users',
    query: '"karaoke" (pimpinela | "colgando en tus manos" | "sin miedo a nada" | "la tortura" | "fotografia" | "no me ames" | "echame la culpa")',
    isCategory: true,
  },
  {
    id: 'rock',
    name: 'Rock Nacional',
    icon: 'music',
    query: '"karaoke" (soda stereo | charly garcia | calamaro | patricio rey | fito paez)',
    isCategory: true,
  },
  {
    id: 'cumbia_nueva',
    name: 'Cumbia RKT',
    icon: 'disc',
    query: '"karaoke" cumbia (ke personajes | la joaqui | l-gante | emanero)',
    isCategory: true,
  },
  {
    id: 'cuarteto',
    name: 'Cuarteto Cordobés',
    icon: 'disc',
    query: '"karaoke" cuarteto (la konga | ulises bueno | rodrigo | luck ra)',
    isCategory: true,
  },
  {
    id: 'trap_ar',
    name: 'Trap / Urbano AR',
    icon: 'mic',
    query: '"karaoke" (duki | tiago pzk | emilia | bizarrap | trueno)',
    isCategory: true,
  },
  {
    id: 'cumbia_90',
    name: 'Cumbia 90s/00s',
    icon: 'disc',
    query: '"karaoke" cumbia (rafaga | gilda | los palmeras | damas gratis | amar azul)',
    isCategory: true,
  },
  {
    id: 'folklore',
    name: 'Folklore',
    icon: 'music',
    query: '"karaoke" folklore (abel pintos | soledad | los nocheros | chaqueno)',
    isCategory: true,
  },
  {
    id: '80_90_latino',
    name: 'Clásicos 80/90',
    icon: 'history',
    query: '"karaoke" (luis miguel | enanitos verdes | mana | hombres g | chayanne)',
    isCategory: true,
  },
  {
    id: 'baladas',
    name: 'Baladas',
    icon: 'heart',
    query: '"karaoke" (luis miguel | cristian castro | sin bandera | ricardo arjona)',
    isCategory: true,
  },
];

// 3 búsquedas curadas de dúos/parejas (clásicos, pop/románticos y fiesta argentina)
// Cada una se cachea 24 h en Firestore + localStorage.
export const DUOS_QUERIES = [
  '"karaoke" (pimpinela | "colgando en tus manos" | "sin miedo a nada" | "la tortura" | "fotografia" | "no me ames" | "echame la culpa")',
  '"karaoke" (miranda | "sin bandera" | "jesse y joy" | "camilo evaluna" | "ha ash" | "luciano pereyra" | "bacilos")',
  '"karaoke" ("ya no vuelvas" | "un finde" | "tqg" | "como si no importara" | "mienteme" | "pobre corazon" | "tu misterioso alguien" | dueto)',
];
