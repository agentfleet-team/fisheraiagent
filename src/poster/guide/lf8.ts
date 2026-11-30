// Life Force 8 and the learned wants: shared, versioned guide data (intent
// rules 43-46; port map rows CP-01 and CP-02). Every tenant uses the same
// rows. The member never sees a name, a number or a label from this file.
//
// Confidence labels are the source's own: HIGH = the page was opened,
// LOW = a search snippet only, UNVERIFIED = not read. They travel with the
// data. `source` points at a row id in sources.ts.

export type Confidence = 'HIGH' | 'LOW' | 'UNVERIFIED';

export const LF8_VERSION = 'lf8-v2';

export interface LifeForce {
  id: number;
  name: string;
  use_when: string;
  avoid_when: string;
  source: string;
  confidence: Confidence;
}

export const LF8_DEFINITION = 'Eight biological desires a message can lead with.';

export const LIFE_FORCE_8: readonly LifeForce[] = [
  {
    id: 1,
    name: 'survival, enjoyment of life, life extension',
    use_when: 'the brief is about living well, energy, or the longevity of an experience',
    avoid_when: 'never as a health or efficacy claim without a source the member supplied',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 2,
    name: 'enjoyment of food and beverages',
    use_when: 'the brief is about a dish, a drink, a taste or a meal',
    avoid_when: 'the brief is not about something to eat or drink',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 3,
    name: 'freedom from fear, pain, and danger',
    use_when: 'only when the sentence is about safety',
    avoid_when: 'do not agitate a fear the brief did not name',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 4,
    name: 'sexual companionship',
    use_when: 'only when the brief is explicitly about a couple or romance; even then prefer food or social approval for family-oriented brands',
    avoid_when: 'any family or child-oriented brief',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 5,
    name: 'comfortable living conditions',
    use_when: 'comfort, ease, home, rest, or convenience of use',
    avoid_when: 'the brief names no comfort or ease',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 6,
    name: 'to be superior, winning, keeping up with the Joneses',
    use_when: 'status, a premium choice, or being first to try',
    avoid_when: 'never a ranking claim (first, strongest, only) without evidence in the sources',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 7,
    name: 'care and protection of loved ones',
    use_when: 'family, parents, children, or treating someone',
    avoid_when: 'the brief names no loved one',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
  {
    id: 8,
    name: 'social approval',
    use_when: 'friends, a team, the person who must pick the place, or sharing',
    avoid_when: 'the brief names no group or audience of peers',
    source: 'src-lf8-list',
    confidence: 'HIGH',
  },
];

// Selection rules for the engine. The engine decides and records the pick in
// `life_forces`; it never shows the names or asks the member about them.
export const LF8_SELECTION_RULES: readonly string[] = [
  'Every poster leads with one desire.',
  'Weigh the three best-fitting desires for the sentence, each with a one-line reason, then lead with one. Never write toward all eight.',
  'Decide it yourself when the sentence can only be one of the three. When two fit, pick the one the brief and the brand text support more directly.',
  'A discount does not add a ninth desire. A product detail is the proof for the desire, not a second desire.',
  'The feature is the fact, the advantage is what the fact does, the benefit is the desire it serves.',
  'Check (S20): the lead number is one of the three you weighed, and the headline leads with that desire rather than with a second one. Send the three in "considered" and the lead in "headline_leads"; the first number in "life_forces" is the lead desire.',
  'A brand profile may set the usual three desires for its category (lf_defaults, for example a food brand: 2, 7, 8). They are the starting shortlist; the brief can still change it. When the profile sets none, choose the three from the brief.',
];

export interface LearnedWant {
  id: string;
  name: string;
  source: string;
  confidence: Confidence;
}

export const LEARNED_WANTS_NOTE =
  'The list is unconfirmed (LOW). A discount sentence or an easy-to-book sentence may be a learned want rather than a life force. Do not invent a ninth desire as if it were on the confirmed list of eight. Example: "booking takes one message" is convenience, and only when the member confirms the booking path is that simple.';

// Whitman's secondary wants, the owner's term for them is the "bonus" drivers.
// Secondary appeals only; never shown to a member.
export const LEARNED_WANTS: readonly LearnedWant[] = [
  { id: 'informed', name: 'to be informed', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'curiosity', name: 'curiosity', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'cleanliness', name: 'cleanliness of body and surroundings', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'efficiency', name: 'efficiency', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'convenience', name: 'convenience', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'dependability', name: 'dependability and quality', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'beauty', name: 'expression of beauty and style', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'economy', name: 'economy and profit', source: 'src-learned-wants', confidence: 'LOW' },
  { id: 'bargains', name: 'bargains', source: 'src-learned-wants', confidence: 'LOW' },
];
