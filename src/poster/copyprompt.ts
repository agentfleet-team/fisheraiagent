// The copy strategy prompt: one versioned data block shared by every tenant
// (intent rule 22). A brand never forks it; a brand changes the BRIEF and the
// BRAND TEXT, which are the only facts the copy may use.
//
// Change rule: any edit to COPY_STRATEGY_LINES bumps COPY_PROMPT_VERSION. The
// version id is recorded in every draft (`prompt_version`), so a later change
// can be compared and rolled back. test/poster-copy.test.ts pins the hash of
// this block to the version and fails when the text moves without a bump.

export const COPY_PROMPT_VERSION = 'copy-aida-lf8-v1';

// Drew Eric Whitman, Cashvertising: the Life Force 8 core human drives.
export const LIFE_FORCE_NAMES: Readonly<Record<number, string>> = {
  1: 'survival and enjoyment of life',
  2: 'food and drink',
  3: 'freedom from fear and pain',
  4: 'romance',
  5: 'comfortable living',
  6: 'being superior or winning',
  7: 'care for loved ones',
  8: 'social approval',
};

export const COPY_STRATEGY_LINES: readonly string[] = [
  'Build the copy on AIDA: Attention is the headline, Interest is the sub, Desire is the body and the selling points, Action is the CTA.',
  'The CTA is one short action phrase that starts with a verb.',
  'Choose the one or two Life Force 8 drivers that the BRIEF and the BRAND TEXT support, and let them shape the angle and the word choice:',
  ...Object.entries(LIFE_FORCE_NAMES).map(([id, name]) => `${id} = ${name}`),
  'A driver sets the angle only. It never licenses a fact: a driver does not allow a number, a price, a date, an award, a claim, a name or a link that the sources lack.',
  'Name the chosen drivers in the "strategy" object: {"framework": "AIDA", "life_forces": [driver numbers, one or two], "rationale": one or two plain sentences that say why these drivers fit this brief}.',
  'The rationale uses only facts from the sources and names a driver in words, never by its number.',
];

export const COPY_STRATEGY_BLOCK: string = COPY_STRATEGY_LINES.join('\n');
