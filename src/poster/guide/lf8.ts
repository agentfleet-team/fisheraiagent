// Life Force 8 and the learned wants: shared, versioned guide data (intent
// rules 43-46; port map rows CP-01 and CP-02). Every tenant uses the same
// rows. The member never sees a name, a number or a label from this file.
//
// Confidence labels are the source's own: HIGH = the page was opened,
// LOW = a search snippet only, UNVERIFIED = not read, OWNER = the owner
// confirmed it (port map CP-22). They travel with the
// data. `source` points at a row id in sources.ts.

import { OWNER_LEARNED_WANTS, OWNER_LF8, type OwnerLearnedWant, type OwnerLifeForce } from './expert.js';

export type Confidence = 'HIGH' | 'LOW' | 'UNVERIFIED' | 'OWNER';

export const LF8_VERSION = 'lf8-v3';

export interface LifeForce {
  id: number;
  name: string;
  // The owner's zh-TW name and guide detail (section 2.33, CP-22), read from
  // the generated guide file; the member never sees any of it.
  owner: OwnerLifeForce;
  use_when: string;
  avoid_when: string;
  source: string;
  confidence: Confidence;
}

export const LF8_DEFINITION = 'Eight biological desires a message can lead with.';

const ownerLf = (id: number): OwnerLifeForce => {
  const row = OWNER_LF8.find((r) => r.id === id);
  if (row === undefined) throw new Error(`guides/expert: no owner row for Life Force ${id}`);
  return row;
};

const LF8_ENGLISH: readonly Omit<LifeForce, 'owner'>[] = [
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
    use_when: 'only when the brief is explicitly about a couple or romance; even then prefer the usual desires of the category or social approval for family-oriented brands',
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
  'A brand profile may set the usual three desires for its category (lf_defaults in its industry row; the prompt names them when the row sets them). They are the starting shortlist; the brief can still change it. When the profile sets none, choose the three from the brief.',
];

export const LIFE_FORCE_8: readonly LifeForce[] = LF8_ENGLISH.map((f) => ({ ...f, owner: ownerLf(f.id) }));

export interface LearnedWant {
  id: string;
  name: string;
  // Owner name, brief cue, how to add it and the Life Forces it pairs with
  // (section 2.33, CP-22).
  owner: OwnerLearnedWant;
  source: string;
  confidence: Confidence;
}

export const LEARNED_WANTS_NOTE =
  'The owner confirmed the list of nine (OWNER). A discount sentence or an easy-to-book sentence is a learned want, not a life force. Do not invent a ninth desire as if it were on the list of eight. Example: "booking takes one message" is convenience, and only when the member confirms the booking path is that simple.';

// Whitman's secondary wants, the owner's term for them is the "bonus" drivers.
// Secondary appeals only; never shown to a member.
const LEARNED_ENGLISH: readonly Omit<LearnedWant, 'owner'>[] = [
  { id: 'informed', name: 'to be informed', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'curiosity', name: 'curiosity', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'cleanliness', name: 'cleanliness of body and surroundings', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'efficiency', name: 'efficiency', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'convenience', name: 'convenience', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'dependability', name: 'dependability and quality', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'beauty', name: 'expression of beauty and style', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'economy', name: 'economy and profit', source: 'src-learned-wants', confidence: 'OWNER' },
  { id: 'bargains', name: 'bargains', source: 'src-learned-wants', confidence: 'OWNER' },
];

if (OWNER_LEARNED_WANTS.length !== LEARNED_ENGLISH.length) throw new Error('guides/expert: the learned wants and the owner rows differ in number');

// Each row pairs with its owner row by the want text (section 2.33).
export const LEARNED_WANTS: readonly LearnedWant[] = LEARNED_ENGLISH.map((w) => {
  const owner = OWNER_LEARNED_WANTS.find((r) => r.want === w.name);
  if (owner === undefined) throw new Error(`guides/expert: no owner row for the learned want "${w.name}"`);
  return { ...w, owner };
});
