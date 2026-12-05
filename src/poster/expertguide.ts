import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedBody, loadIndexFiles } from './guide/checkedbody.js';
import type { IndustryRow } from './industries.js';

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
    // What the style rule grants after "a STYLE reference", verbatim
    // ("may influence lighting, framing, texture, and mood ...").
    styleTail: string;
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
    // The chain the clause-order rule names, in order.
    clauseStages: string[];
    frameShare: string;
    // The hedge the dominant share phrasing carries ("about" in
    // 'about two thirds').
    frameShareHedge: string;
    light: string;
    depth: string;
    jargon: string;
    negatives: string;
    // The clause the negative rule allows, verbatim ("ignore all text,
    // brand and watermark").
    negativeClause: string;
    variantMatrix: string;
    firstFifty: string;
  };
  layout: {
    generateFirst: string;
    threeThings: string;
    palette: string;
    // Template variables the accent may be spent on, from the palette rule.
    accentUses: string[];
    gradient: string;
    failureModes: string;
    hierarchyFirst: string;
    controlPatterns: string;
    reformat: string;
    // The same rule for the positive-only renderer: the verbatim part
    // before the negative clause, with the kept hierarchy stated.
    reformatPositive: string;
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
    // The accents tier's tail ("as small touches"), from the tiers rule.
    accentsTail: string;
    approvalLines: string;
  };
  leadColour: {
    dominant: string;
    accentSpend: string;
    // The places the accent may be spent, from the accent-spend rule.
    accentVars: string[];
    // How many accents the dominant rule allows (one).
    accentLimit: number;
    zeroCalls: string;
  };
  changeMenu: string;
  // The three axes the menu changes, in the section's own order.
  menuAxes: string[];
}

const EXPERT_DIR = fileURLToPath(new URL('../../guides/expert/', import.meta.url));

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
// PROMOTIONAL_WARMTH and GATHERING are not required here: only the rows that list them need them (industries.ts checks each row's references).
const REQUIRED_MOODS = ['MATERIAL_FOCUS', 'SOCIAL_ENERGY', 'SEASONAL'];

function presets(file: string, body: string, required: readonly string[]): Preset[] {
  const rows = tableRows(body).map(([id = '', instruction = '']) => ({ id, instruction: quoted(instruction) ?? unannotated(instruction) }));
  for (const id of required) {
    const row = rows.find((r) => r.id === id);
    if (row === undefined || row.instruction === '') throw new Error(`${file}: preset "${id}" is missing`);
  }
  return rows.filter((r) => r.id !== '');
}

export function loadExpertGuide(dir: string = EXPERT_DIR): ExpertGuide {
  // Every section is proved against the index.json beside it before it is read.
  const files = loadIndexFiles(dir);
  const read = (section: string): { file: string; body: string } => {
    const name = `section-${section.replace('.', '-')}.md`;
    const file = join(dir, name);
    return { file, body: checkedBody(name, readFileSync(file, 'utf8'), files).trim() };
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
  const style = rule(b22, 'A `STYLE`', f22).replace(/`([^`]*)`/g, '$1');
  const styleTail = /^a style reference (.*)$/i.exec(style)?.[1];
  if (styleTail === undefined) throw new Error(`${f22}: the style rule does not start "a STYLE reference"`);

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
  const clauseOrder = rule(b24, 'Canonical clause order', f24);
  const clauseChain = /clause order:\s*([^,;]+)/i.exec(clauseOrder)?.[1];
  const clauseStages = (clauseChain ?? '').split('->').map((s) => s.trim()).filter((s) => s !== '');
  if (clauseStages.length < 4) throw new Error(`${f24}: the clause-order chain is missing`);
  const frameShare = rule(b24, 'Frame share', f24);
  const frameShareHedge = /'([a-z]+) [^']+'/.exec(frameShare)?.[1] ?? 'about';
  const negatives = rule(b24, 'Negative clause', f24);
  const negativeClause = /'([^']+)'/.exec(negatives)?.[1];
  if (negativeClause === undefined) throw new Error(`${f24}: the negative clause is missing`);

  const b25 = bullets(read('2.25').body);
  const f25 = label(read('2.25'));
  const controlPatterns = rule(b25, 'Control patterns', f25);
  const reformat = /reformat by extending[^;"]*/.exec(controlPatterns)?.[0]?.trim();
  if (reformat === undefined) throw new Error(`${f25}: the reformat rule is missing`);
  const reformatPositive = reformat.replace(/,\s*not by cropping the hierarchy away/, ', keeping the hierarchy whole');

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
  const tiers = rule(b28, 'Three-tier visual hierarchy', f28);
  const accentsTail = /appearing (as small touches)/.exec(tiers)?.[1];
  if (accentsTail === undefined) throw new Error(`${f28}: the accents tail is missing`);

  const b29 = bullets(read('2.29').body);
  const f29 = label(read('2.29'));
  const dominant = unannotated(find(b29, 'One brand colour', f29)).replace(/;\s*"[^"]*"\s*$/, '');
  const accentLimit = /(\w+) complementary or contrast accent/.exec(dominant)?.[1]?.toLowerCase();
  const accentVars = /spent only on ([a-z, ]+)/i.exec(unannotated(find(b29, 'The accent is spent', f29)))?.[1]
    ?.split(/,\s*|\s+and\s+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== '');
  if (accentVars === undefined || accentVars.length === 0) throw new Error(`${f29}: the accent-spend list is missing`);

  // The layout teardown's palette rule (section 2.25) names where the accent
  // may be spent in layout words; the lead-colour rule (section 2.29) names
  // the same places as template variables. Both must say the same thing, and
  // the template check reads the section 2.25 result (IM-09).
  const LAYOUT_WORD: Readonly<Record<string, string>> = { keyword: 'keyword', button: 'cta', offer: 'price' };
  const paletteRule = rule(b25, 'Palette is taken', f25);
  const layoutUses = /accent spent only on ([a-z, ]+)/i.exec(paletteRule)?.[1]
    ?.split(/,\s*|\s+and\s+/)
    .map((w) => w.trim().toLowerCase().replace(/^the /, ''))
    .filter((w) => w !== '');
  if (layoutUses === undefined || layoutUses.length === 0) throw new Error(`${f25}: the accent-spend list is missing`);
  const accentUses = layoutUses.map((w) => {
    const v = LAYOUT_WORD[w];
    if (v === undefined) throw new Error(`${f25}: unknown accent use "${w}"`);
    return v;
  });
  if (accentUses.length !== accentVars.length || accentUses.some((v) => !accentVars.includes(v))) {
    throw new Error(`${f25} and ${f29} disagree on where the accent is spent (${accentUses.join(', ')} against ${accentVars.join(', ')})`);
  }

  const c32 = read('2.32');
  const changeMenu = unannotated(c32.body.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('-')).join(' ').replace(/\s+/g, ' '));
  if (!/three numbered changes/i.test(changeMenu)) throw new Error(`${label(c32)}: the change-menu rule is missing`);
  // The menu axes, in the section's order: {light, composition preset, mood},
  // or the variant matrix's (angle, crop, prop) when the braces are absent.
  const axesText = /\{([^}]+)\}/.exec(changeMenu)?.[1] ?? /\((angle[^)]*)\)/.exec(changeMenu)?.[1];
  const menuAxes = (axesText ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (menuAxes.length !== 3) throw new Error(`${label(c32)}: the menu axes are missing`);

  return {
    version: 'expert-image-v1',
    compositions,
    moods,
    copyDensity,
    textModes: { model: modelText, overlay: overlayText },
    reference: {
      priority,
      primary: rule(b22, 'A `PRIMARY_PRODUCT`', f22),
      style,
      styleTail,
      decoration: rule(b22, 'Campaign decoration', f22),
      oneRole: rule(b22, 'Assign exactly one primary role', f22),
      noProduct: rule(b22, 'If no trustworthy product reference', f22),
      oneJob: rule(b22, 'X research', f22),
    },
    textFidelity,
    overlayOnly: `${overlayList} are composited by code after generation; the model draws none of them.`,
    corpus: {
      clauseOrder,
      clauseStages,
      frameShare,
      frameShareHedge,
      light: rule(b24, 'Lighting is always', f24),
      depth: rule(b24, 'Depth is a three-plane', f24),
      jargon: rule(b24, 'No lens-mm', f24),
      negatives,
      negativeClause,
      variantMatrix: rule(b24, 'Within-file variation', f24),
      firstFifty: rule(b24, 'Also from', f24),
    },
    layout: {
      generateFirst: rule(b25, 'Generate the [product] photo first', f25),
      threeThings: rule(b25, 'Each prompt states three things', f25),
      palette: paletteRule,
      accentUses,
      gradient: rule(b25, 'Type, price and labels', f25),
      failureModes: rule(b25, 'Failure modes', f25),
      hierarchyFirst: rule(b25, 'hierarchy is decided', f25),
      controlPatterns,
      reformat,
      reformatPositive,
      smallSubject: rule(b25, 'Small-subject variant', f25),
    },
    placements,
    safeAreaRule,
    safeAreaBasis,
    hierarchy: {
      principle: rule(b28, 'Composition is set', f28),
      tiers,
      stealLight: stealAll[0] ?? '',
      judgeQuestion: stealAll[1] ?? '',
      accentsTail,
      approvalLines: unannotated(find(b28, 'PRD story 40', f28)),
    },
    leadColour: {
      dominant,
      accentSpend: unannotated(find(b29, 'The accent is spent', f29)),
      accentVars,
      accentLimit: accentLimit === 'one' ? 1 : accentLimit === 'two' ? 2 : accentLimit === 'three' ? 3 : 1,
      zeroCalls: rule(b29, '"Changing the colour', f29),
    },
    changeMenu,
    menuAxes,
  };
}

export const EXPERT_GUIDE: Readonly<ExpertGuide> = loadExpertGuide();

export const COMPOSITION_IDS: readonly string[] = EXPERT_GUIDE.compositions.map((c) => c.id);
export const MOOD_IDS: readonly string[] = EXPERT_GUIDE.moods.map((m) => m.id);

// The presets one industry row offers the change menu and the picture prompt
// (industries.json, #241): the row's ids in its order, with the row's own
// wording where the row overrides it. A row names only presets the expert
// guide holds; the purpose's default mood is the row's `mood_for_purpose`.
export function presetsFor(list: readonly Preset[], ids: readonly string[], overrides: Readonly<Record<string, string>>, file: string): Preset[] {
  return ids.map((id) => {
    const preset = list.find((p) => p.id === id);
    if (preset === undefined) throw new Error(`${file}: the industry row names "${id}", which the expert guide does not hold`);
    return { id, instruction: overrides[id] ?? preset.instruction };
  });
}

// The corpus light recipe applied to one light spec: direction, quality,
// and its work on the subject's edge or surface.
export function lightSpecOk(spec: string): boolean {
  const recipe = EXPERT_GUIDE.corpus.light;
  const s = spec.toLowerCase();
  if (/direction/.test(recipe) && !/\b(left|right|above|upper|lower|front|back|side|behind|top)\b/.test(s)) return false;
  if (/quality/.test(recipe) && !/\b(soft|hard|diffus\w*|warm|cool|bright|gentle|natural|golden|harsh|flat|even|directional|daylight)\w*\b/.test(s)) return false;
  if (/edge|surface/.test(recipe) && !/\b(highlight|shadow|edge|glow|sheen|reflect\w*|rim|falloff|surface)\w*\b/.test(s)) return false;
  return true;
}

export const moodsFor = (row: IndustryRow, guide: ExpertGuide = EXPERT_GUIDE): Preset[] => presetsFor(guide.moods, row.moods, row.mood_overrides, 'guides/data/industries.json');
export const compositionsFor = (row: IndustryRow, guide: ExpertGuide = EXPERT_GUIDE): Preset[] =>
  presetsFor(guide.compositions, row.compositions, {}, 'guides/data/industries.json');

// Fill a preset instruction's [placeholders] from the scene. The wording a row
// offers is the row's own (industries.json); this fill only slots the scene's
// names in. An unfilled placeholder would be drawn by the model; the caller's
// placeholder guard catches any key the map does not know.
export function fillInstruction(instruction: string, fills: Readonly<Record<string, string>>): string {
  return instruction.replace(/\[([^\]]+)\]/g, (whole, key: string) => fills[key.trim().toLowerCase()] ?? whole);
}

// A fill that slots after a determiner the preset wording already carries
// ("the full [product]"): a name that begins with an article would double it.
export const articleless = (name: string): string => name.replace(/^(?:a|an|the)\s+/i, '');

// The one consumer of the loaded hierarchy question (IM-12): the picture
// prompt states it and the judge asks it, both through this fill.
export function hierarchyQuestion(guide: ExpertGuide, hero: string, secondary: readonly string[]): string {
  const bare = hero.replace(/^the /i, '');
  return fillInstruction(guide.hierarchy.judgeQuestion, {
    hero: bare,
    'the hero': `the ${bare}`,
    item: 'item',
    secondary: secondary.join(' and ') || 'the supporting items',
  });
}
