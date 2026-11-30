import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The expert guide is versioned shared data (agentfleet-team/fisheraiagent#183):
// the generated files in guides/expert/ are verbatim copies of the expert asset
// port map's sections and the only source of the ported rules. This module
// parses them mechanically — tables become rows, bullets become rules — and
// fails startup when a required row is missing, never a job. Prompt builders
// fill the [placeholders] the source wording carries; the wording itself is
// never written or paraphrased here.

export interface Preset {
  id: string;
  instruction: string;
}

export interface PlacementRow {
  placement: string;
  ratio: string;
  pixels: string;
  other: string;
}

export interface ExpertGuide {
  version: string;
  compositions: Preset[];
  moods: Preset[];
  copyDensity: { id: string; fields: number }[];
  textModes: { model: string; overlay: string };
  reference: {
    priority: string;
    primary: string;
    style: string;
    decoration: string;
    oneRole: string;
    noProduct: string;
    oneJob: string;
  };
  textFidelity: string[];
  // The composited-only text kinds of the fidelity rules (logos, QR, legal,
  // prices, contact): drawn by code, never by the model.
  overlayOnly: string;
  corpus: {
    clauseOrder: string;
    frameShare: string;
    light: string;
    depth: string;
    jargon: string;
    negatives: string;
    variantMatrix: string;
    firstFifty: string;
  };
  layout: {
    generateFirst: string;
    threeThings: string;
    palette: string;
    gradient: string;
    failureModes: string;
    hierarchyFirst: string;
    controlPatterns: string;
    reformat: string;
    smallSubject: string;
  };
  placements: PlacementRow[];
  safeAreaRule: string;
  // Meta's own word for the safe-area fractions; stored with the fractions.
  safeAreaBasis: string;
  hierarchy: {
    principle: string;
    tiers: string;
    stealLight: string;
    judgeQuestion: string;
    approvalLines: string;
  };
  leadColour: {
    dominant: string;
    accentSpend: string;
    zeroCalls: string;
  };
  changeMenu: string;
}

const EXPERT_DIR = fileURLToPath(new URL('../../guides/expert/', import.meta.url));

// The body after the front matter (the second --- line onward).
function sectionBody(file: string): string {
  const parts = file.split(/^---\s*$/m);
  return parts.slice(2).join('---').trim();
}

function tableRows(text: string): string[][] {
  const rows = text
    .split('\n')
    .filter((l) => l.startsWith('|'))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
  return rows.slice(1);
}

const bullets = (text: string): string[] =>
  text
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());

// The verbatim span inside the first pair of double quotes.
const quoted = (s: string): string | undefined => /"([^"]+)"/.exec(s)?.[1];
const quotedAll = (s: string): string[] => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');

// Provenance annotations trail a rule as (...) or [...] groups; they are not
// part of the rule text. Only trailing groups are stripped.
function unannotated(s: string): string {
  let out = s.trim();
  for (;;) {
    const next = out.replace(/\s*\([^()]*\)\s*$/, '').replace(/\s*\[[^\][]*\]\s*$/, '').trim();
    if (next === out) return out;
    out = next;
  }
}

const find = (list: readonly string[], prefix: string, file: string): string => {
  const hit = list.find((l) => l.includes(prefix));
  if (hit === undefined) throw new Error(`${file}: a rule starting "${prefix}" is missing`);
  return hit;
};

const rule = (list: readonly string[], prefix: string, file: string): string =>
  quoted(find(list, prefix, file)) ?? unannotated(find(list, prefix, file));

const REQUIRED_COMPOSITIONS = ['HERO_THREE_QUARTER', 'TOP_DOWN', 'CLOSE_UP', 'ACTION', 'FULL_SET'];
const REQUIRED_MOODS = ['PROMOTIONAL_WARMTH', 'GATHERING', 'MATERIAL_FOCUS', 'SOCIAL_ENERGY', 'SEASONAL'];

function presets(file: string, body: string, required: readonly string[]): Preset[] {
  const rows = tableRows(body).map(([id = '', instruction = '']) => ({ id, instruction: quoted(instruction) ?? unannotated(instruction) }));
  for (const id of required) {
    const row = rows.find((r) => r.id === id);
    if (row === undefined || row.instruction === '') throw new Error(`${file}: preset "${id}" is missing`);
  }
  return rows.filter((r) => r.id !== '');
}

export function loadExpertGuide(dir: string = EXPERT_DIR): ExpertGuide {
  const read = (section: string): { file: string; body: string } => {
    const file = join(dir, `section-${section.replace('.', '-')}.md`);
    return { file, body: sectionBody(readFileSync(file, 'utf8')) };
  };
  const label = (r: { file: string }): string => r.file.split('/').pop() ?? r.file;

  const c20 = read('2.20');
  const compositions = presets(label(c20), c20.body, REQUIRED_COMPOSITIONS);

  const c21 = read('2.21');
  const moods = presets(label(c21), c21.body, REQUIRED_MOODS);
  const densityMatch = /`([^`]*NO_VISIBLE_TEXT[^`]*)`/.exec(c21.body);
  if (densityMatch === null) throw new Error(`${label(c21)}: the copy-density axis is missing`);
  const copyDensity = densityMatch[1]
    .split(',')
    .map((part) => part.trim())
    .map((part) => {
      const m = /^([A-Z_]+)\s+(\d+)(?:\s*\(([^)]*)\))?$/.exec(part);
      return m === null ? undefined : { id: m[1] ?? '', fields: Number(m[2]) };
    })
    .filter((d): d is { id: string; fields: number } => d !== undefined);
  const modelText = /model text "([^"]+)"/.exec(c21.body)?.[1];
  const overlayText = /overlay "([^"]+)"/.exec(c21.body)?.[1];
  if (modelText === undefined || overlayText === undefined) throw new Error(`${label(c21)}: the text-mode instructions are missing`);

  const b22 = bullets(read('2.22').body);
  const f22 = label(read('2.22'));
  const priority = unannotated(find(b22, 'Priority when instructions conflict', f22)).replace(/`([^`]*)`/g, '$1');

  const b23 = bullets(read('2.23').body);
  const f23 = label(read('2.23'));
  const textFidelity = b23.map((l) => quoted(l) ?? unannotated(l));
  const overlaySource = textFidelity.find((l) => l.includes('DETERMINISTIC_OVERLAY'));
  if (overlaySource === undefined) throw new Error(`${f23}: the deterministic-overlay rule is missing`);
  // The object list of the overlay rule, verbatim; code draws these, the model never does.
  const overlayList = /for (logos, QR codes, legal copy, prices, contact details, and other exact brand-critical text)/.exec(overlaySource)?.[1];
  if (overlayList === undefined) throw new Error(`${f23}: the overlay object list is missing`);

  const b24 = bullets(read('2.24').body);
  const f24 = label(read('2.24'));

  const b25 = bullets(read('2.25').body);
  const f25 = label(read('2.25'));
  const controlPatterns = rule(b25, 'Control patterns', f25);
  const reformat = /reformat by extending[^;"]*/.exec(controlPatterns)?.[0]?.trim();
  if (reformat === undefined) throw new Error(`${f25}: the reformat rule is missing`);

  const c27 = read('2.27');
  const placements = tableRows(c27.body).map(([placement = '', ratio = '', pixels = '', other = '']) => ({ placement, ratio, pixels, other }));
  if (placements.length < 4) throw new Error(`${label(c27)}: the placements table is missing`);
  const safeAreaRule = /Rule \(verbatim\):\s*"([^"]+)"/.exec(c27.body)?.[1];
  if (safeAreaRule === undefined) throw new Error(`${label(c27)}: the safe-area rule is missing`);
  const safeAreaBasis = /marked\s+"?roughly"?/i.test(c27.body) ? 'roughly' : '';

  const b28 = bullets(read('2.28').body);
  const f28 = label(read('2.28'));
  const stealAll = quotedAll(find(b28, 'Supporting items', f28));
  if (stealAll.length < 2) throw new Error(`${f28}: the steal-light rule and judge question are missing`);

  const b29 = bullets(read('2.29').body);
  const f29 = label(read('2.29'));
  const dominant = unannotated(find(b29, 'One brand colour', f29)).replace(/;\s*"[^"]*"\s*$/, '');

  const c32 = read('2.32');
  const changeMenu = unannotated(c32.body.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('-')).join(' ').replace(/\s+/g, ' '));
  if (!/three numbered changes/i.test(changeMenu)) throw new Error(`${label(c32)}: the change-menu rule is missing`);

  return {
    version: 'expert-image-v1',
    compositions,
    moods,
    copyDensity,
    textModes: { model: modelText, overlay: overlayText },
    reference: {
      priority,
      primary: rule(b22, 'A `PRIMARY_PRODUCT`', f22),
      style: rule(b22, 'A `STYLE`', f22),
      decoration: rule(b22, 'Campaign decoration', f22),
      oneRole: rule(b22, 'Assign exactly one primary role', f22),
      noProduct: rule(b22, 'If no trustworthy product reference', f22),
      oneJob: rule(b22, 'X research', f22),
    },
    textFidelity,
    overlayOnly: `${overlayList} are composited by code after generation; the model draws none of them.`,
    corpus: {
      clauseOrder: rule(b24, 'Canonical clause order', f24),
      frameShare: rule(b24, 'Frame share', f24),
      light: rule(b24, 'Lighting is always', f24),
      depth: rule(b24, 'Depth is a three-plane', f24),
      jargon: rule(b24, 'No lens-mm', f24),
      negatives: rule(b24, 'Negative clause', f24),
      variantMatrix: rule(b24, 'Within-file variation', f24),
      firstFifty: rule(b24, 'Also from', f24),
    },
    layout: {
      generateFirst: rule(b25, 'Generate the [product] photo first', f25),
      threeThings: rule(b25, 'Each prompt states three things', f25),
      palette: rule(b25, 'Palette is taken', f25),
      gradient: rule(b25, 'Type, price and labels', f25),
      failureModes: rule(b25, 'Failure modes', f25),
      hierarchyFirst: rule(b25, 'hierarchy is decided', f25),
      controlPatterns,
      reformat,
      smallSubject: rule(b25, 'Small-subject variant', f25),
    },
    placements,
    safeAreaRule,
    safeAreaBasis,
    hierarchy: {
      principle: rule(b28, 'Composition is set', f28),
      tiers: rule(b28, 'Three-tier visual hierarchy', f28),
      stealLight: stealAll[0] ?? '',
      judgeQuestion: stealAll[1] ?? '',
      approvalLines: unannotated(find(b28, 'PRD story 40', f28)),
    },
    leadColour: {
      dominant,
      accentSpend: unannotated(find(b29, 'The accent is spent', f29)),
      zeroCalls: rule(b29, '"Changing the colour', f29),
    },
    changeMenu,
  };
}

export const EXPERT_GUIDE: Readonly<ExpertGuide> = loadExpertGuide();

export const COMPOSITION_IDS: readonly string[] = EXPERT_GUIDE.compositions.map((c) => c.id);
export const MOOD_IDS: readonly string[] = EXPERT_GUIDE.moods.map((m) => m.id);

// The purpose's default mood (the port map's pick): conversion -> promotional,
// social -> social energy, brand -> gathering/material; the remaining purposes
// take material focus.
export const MOOD_FOR_PURPOSE: Readonly<Record<string, string>> = {
  conversion: 'PROMOTIONAL_WARMTH',
  social: 'SOCIAL_ENERGY',
  brand: 'MATERIAL_FOCUS',
  campaign: 'SEASONAL',
  notice: 'SEASONAL',
  recruitment: 'SOCIAL_ENERGY',
};

// Industry-neutral wording (rule 41): the source carries a few food-flavoured
// words; this map swaps them for neutral ones when an instruction is filled.
const NEUTRAL_WORDS: Readonly<Record<string, string>> = {
  appetizing: 'inviting',
};

// Fill a preset instruction's [placeholders] from the scene and neutralise the
// residual food words. An unfilled placeholder would be drawn by the model;
// the caller's placeholder guard catches any key the map does not know.
export function fillInstruction(instruction: string, fills: Readonly<Record<string, string>>): string {
  let out = instruction.replace(/\[([^\]]+)\]/g, (whole, key: string) => fills[key.trim().toLowerCase()] ?? whole);
  for (const [food, neutral] of Object.entries(NEUTRAL_WORDS)) out = out.split(food).join(neutral);
  return out;
}
