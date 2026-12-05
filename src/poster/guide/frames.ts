// The frame library (port map row CP-03): one row per copy frame with its
// definition, when to use it and the guardrail that keeps it honest. Shared
// by every tenant; frame names are internal and never reach a member.
//
// `confidence` is the source's own label (HIGH = page opened, LOW = snippet
// only, UNVERIFIED = the expansion or origin is not verified).

import type { Confidence } from './lf8.js';

export const FRAMES_VERSION = 'frames-v3';

export interface Frame {
  id: string;
  definition: string;
  use_when: string;
  guardrail: string;
  source: string;
  confidence: Confidence;
  // The source's own qualification of the label, when one part of the row
  // differs from the rest (rendered into the prompt as it stands).
  confidence_note?: string;
  // Words that name this frame (or its author) in plain text. A member-visible
  // string never holds one; the leak check is built from these rows.
  hidden: readonly string[];
  // Codes of this frame that are also plain words. A member-visible string
  // never holds one written as a code — a bracketed tag like "（warm）" hung
  // on a value — while the plain word ("a warm cup") is ordinary copy.
  codes?: readonly string[];
}

export const FRAME_LIBRARY: readonly Frame[] = [
  {
    id: 'AIDA',
    definition: 'Attention, Interest, Desire, Action; a linear path',
    use_when: 'a cold reader who must notice, care, want, then do one thing',
    guardrail: 'do not state the origin or the inventor as fact',
    source: 'src-frames-aida',
    confidence: 'LOW',
    hidden: ['aida'],
  },
  {
    id: 'AIDCA',
    definition: 'AIDA plus Conviction',
    use_when: 'the reader wants the product but does not yet believe the offer',
    guardrail: 'conviction is a proof line the member supplied (a real price, a real review), not an adjective',
    source: 'src-frames-aida',
    confidence: 'LOW',
    hidden: ['aidca'],
  },
  {
    id: 'AIDMA',
    definition: 'AIDA plus Memory',
    use_when: 'a poster seen in passing that must be remembered later',
    guardrail: 'one memory line, not five slogans',
    source: 'src-frames-aida',
    confidence: 'LOW',
    hidden: ['aidma'],
  },
  {
    id: 'AISAS',
    definition: 'Attention, Interest, Search, Action, Share; DECAX (Discovery, Engage, Check, Action, eXperience) is the same class of note',
    use_when: 'the reader will search the brand name before they act',
    guardrail: 'the poster must leave a searchable name, not only a mood; do not state the origin of AISAS or DECAX as fact',
    source: 'src-frames-aida',
    confidence: 'LOW',
    confidence_note: 'AISAS and DECAX are both LOW: secondary notes, pages not opened',
    hidden: ['aisas', 'decax'],
  },
  {
    id: 'PAS',
    definition: 'Problem, Agitate, Solution',
    use_when: 'a real friction the member named',
    guardrail: 'do not invent a pain; do not agitate health',
    source: 'src-frames-pas',
    confidence: 'LOW',
    hidden: ['pas'],
  },
  {
    id: 'BAB',
    definition: 'Before, After, Bridge',
    use_when: 'a social or brand poster about a feeling; softer than PAS',
    guardrail: 'the bridge names the brand and a searchable place',
    source: 'src-frames-pas',
    confidence: 'LOW',
    hidden: ['bab'],
  },
  {
    id: '4U',
    definition: 'Useful, Urgent, Unique, Ultra-specific (a headline test)',
    use_when: 'the one headline on a conversion poster',
    guardrail: 'urgent only if the deadline is real; specific only with facts the member supplied',
    source: 'src-frames-pas',
    confidence: 'UNVERIFIED',
    confidence_note: 'the expansion of the letters is unverified',
    hidden: ['4u'],
  },
  {
    id: 'FAB',
    definition: 'Feature, Advantage, Benefit',
    use_when: 'a product or a format needs translating into what it does for the reader',
    guardrail: 'the benefit is the desire the poster leads with, and only if true',
    source: 'src-frames-pas',
    confidence: 'LOW',
    hidden: ['fab'],
  },
  {
    id: 'StoryBrand',
    definition: 'the customer is the hero and the brand is the guide (empathy and authority); a plan, a call to action, the failure to avoid, the success to reach',
    use_when: 'brand spirit or a social story',
    guardrail: 'the customer is the hero, the brand is the guide',
    source: 'src-frames-storybrand',
    confidence: 'LOW',
    hidden: ['storybrand'],
  },
  {
    id: 'JTBD',
    definition: 'people hire a product to make progress in a circumstance (functional, social and emotional jobs)',
    use_when: 'before writing, name the job in the member\'s sentence',
    guardrail: 'do not write for "awareness" with no circumstance',
    source: 'src-frames-jtbd',
    confidence: 'HIGH',
    confidence_note: 'HIGH for the abstract only',
    hidden: ['jtbd', 'jobs to be done'],
  },
  {
    id: 'VPC',
    definition: 'jobs, pains, gains; pain relievers, gain creators',
    use_when: 'the brief is vague',
    guardrail: 'force one job, one pain and one gain before copy',
    source: 'src-frames-vpc',
    confidence: 'LOW',
    hidden: ['vpc', 'value proposition canvas'],
  },
  {
    id: 'Unity',
    definition: 'Cialdini\'s unity principle: a shared identity ("we"), distinct from liking',
    use_when: 'brand identity lines',
    guardrail:
      'social proof only with a real review; scarcity only with a real quantity or time limit; reciprocity only with a real gift. Fake scarcity is a legal problem, not a tactic',
    source: 'src-frames-unity',
    confidence: 'HIGH',
    confidence_note: 'HIGH for unity only; reciprocity, commitment, social proof, authority, liking and scarcity are LOW (search snippets)',
    hidden: ['cialdini'],
  },
  {
    id: 'Awareness',
    definition: 'reader awareness: most aware, product aware, solution aware, problem aware, unaware; market sophistication: simple claim, enlarge the claim, unique mechanism, enlarge the mechanism, identification',
    use_when: 'hot readers: say the offer. Cold strangers: name the problem before the offer',
    guardrail: 'a bare "best" claim is a late-stage sophistication error and also a legal risk',
    source: 'src-frames-awareness',
    confidence: 'LOW',
    hidden: ['schwartz', 'awareness level', 'market sophistication', 'sophistication level'],
  },
  {
    id: 'Funnel',
    definition: 'TOFU (top, awareness), MOFU (middle, consideration) and BOFU (bottom, conversion) labels; the labels themselves are LOW',
    use_when: 'use the labels as a filing system for the poster purpose',
    guardrail: 'do not tell the member that people move down a funnel in order',
    source: 'src-frames-funnel',
    confidence: 'LOW',
    hidden: ['funnel', 'tofu', 'mofu', 'bofu'],
  },
  {
    id: 'Flywheel',
    definition: 'attract, engage, delight; momentum comes from the customer experience',
    use_when: 'after a good experience, the next poster can be a real customer scene (with permission)',
    guardrail: 'consent rules are unverified; reduce friction: one tap, one map',
    source: 'src-frames-flywheel',
    confidence: 'HIGH',
    confidence_note: 'HIGH for the flywheel; the consent rule is unverified',
    hidden: ['flywheel'],
  },
  {
    id: 'MessyMiddle',
    definition: 'exploration and evaluation loops with six biases: category heuristics, power of now, social proof, scarcity, authority, power of free',
    use_when: 'social posters',
    guardrail: 'use the biases only with true claims; give a true reason to stop the loop',
    source: 'src-frames-messy-middle',
    confidence: 'HIGH',
    hidden: ['messy middle'],
  },
  {
    id: 'Ladders',
    definition: 'value ladder (bait, front-end, middle, back-end) versus brand ladder (attributes, benefits, values, personality)',
    use_when: 'say which ladder you used (internally)',
    guardrail: 'do not merge them; a brand poster names a value, not a discount stack',
    source: 'src-frames-ladders',
    confidence: 'LOW',
    hidden: ['brand ladder', 'value ladder'],
  },
  {
    id: 'Temperature',
    definition: 'audience temperature: cold, warm, hot',
    use_when: 'temperature picks the awareness level and the size of the explanation',
    guardrail: 'do not invent a 7-day or 30-day window as a platform fact',
    source: 'src-frames-temperature',
    confidence: 'LOW',
    hidden: ['audience temperature'],
    codes: ['cold', 'warm', 'hot'],
  },
  {
    id: 'RFM',
    definition: 'recency, frequency, monetary',
    use_when: 'returning-customer or lapsed-customer briefs: ask which group the poster is for',
    guardrail: 'the poster for a loyal customer is not the poster for a lapsed one; state no retention percentage',
    source: 'src-frames-rfm',
    confidence: 'LOW',
    hidden: ['rfm'],
  },
  {
    id: 'ValueEquation',
    definition: 'Value = (Dream Outcome x Perceived Likelihood) / (Time Delay x Effort)',
    use_when: 'conversion',
    guardrail: 'raise the dream and the likelihood with true proof; cut delay and effort in the CTA; each piece must be true',
    source: 'src-frames-hormozi',
    confidence: 'LOW',
    hidden: ['hormozi', 'value equation'],
  },
];
