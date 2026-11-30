// The copy-brief checklist (section 3.1 of the expert guide, CP-08), read as
// data. guides/expert/section-3-1.md is copied by script from the port map;
// this module parses its rows and never writes a row. Section 2.8 points at
// this list.
//
// Every row has exactly one owner at run time, named in OWNERS below:
//   code   a named check function in check.ts that runs on every draft;
//   judge  a row the scorer answers (score.ts), the claims judge, the rubric
//          rows of section 2.11, or the headline judge (judge.ts);
//   skip   the row is outside a copy draft (a measure, a channel size) or on
//          the image side; the reason is recorded here.
// A row the file gains with no owner, or an owner for a row the file lost,
// fails at startup. A quality row is a hint for the member; only the claims
// judge and the fact checks withhold.

import type { Purpose } from '../contract.js';
import { expertSection } from './expert.js';

export const COPY_CHECKLIST_VERSION = 'copy-checklist-v1';

export type CodeCheck =
  | 'shape'
  | 'proposition'
  | 'brief'
  | 'facts'
  | 'vocabulary'
  | 'labels'
  | 'quote'
  | 'fields'
  | 'ctaVerb'
  | 'priceTalk'
  | 'pack'
  | 'note'
  | 'revision';
export type Judge = 'scorer' | 'claims' | 'rubric' | 'headline';
type Owner = { code?: readonly CodeCheck[]; judge?: Judge; skip?: string };

export type RowScope = 'shared' | Purpose | 'image';

export interface ChecklistRow {
  id: string;
  text: string;
  scope: RowScope;
  // The kind column of the guide table; empty for the purpose rows.
  kind: string;
  code: readonly CodeCheck[];
  judge?: Judge | undefined;
  skip?: string | undefined;
}

const OWNERS: Readonly<Record<string, Owner>> = {
  S1: { code: ['shape'] },
  S2: { judge: 'scorer' },
  S3: { judge: 'scorer' },
  S4: { skip: 'a draft holds no temperature' },
  S5: { code: ['proposition'] },
  S6: { code: ['facts', 'brief'] },
  S7: { judge: 'scorer' },
  S8: { judge: 'scorer' },
  S9: { code: ['pack'], judge: 'scorer' },
  S10: { code: ['pack'] },
  S11: { code: ['pack'] },
  S12: { code: ['fields'] },
  S13: { code: ['shape'] },
  S14: { code: ['facts'], judge: 'scorer' },
  S15: { code: ['ctaVerb'] },
  S17: { skip: 'a draft holds no measure' },
  S18: { skip: 'a draft holds no channel size' },
  S19: { code: ['facts'], judge: 'scorer' },
  S20: { judge: 'headline' },
  G1: { code: ['vocabulary'] },
  G2: { code: ['labels'], judge: 'scorer' },
  G3: { code: ['facts'] },
  G4: { code: ['quote'] },
  G5: { code: ['fields'], judge: 'scorer' },
  G6: { code: ['note'] },
  G7: { judge: 'scorer' },
  G8: { judge: 'scorer' },
  G9: { judge: 'claims' },
  G10: { judge: 'rubric' },
  G11: { code: ['fields'] },
  G12: { judge: 'scorer' },
  G13: { code: ['facts'] },
  G14: { code: ['revision'] },
  K1: { judge: 'scorer' },
  K2: { judge: 'scorer' },
  K3: { code: ['brief'] },
  K4: { judge: 'claims' },
  K5: { code: ['pack'], judge: 'claims' },
  K6: { skip: 'a draft holds no measure' },
  C1: { code: ['priceTalk'] },
  C2: { code: ['ctaVerb'] },
  C3: { skip: 'the picture brief is the image side' },
  C4: { skip: 'a draft holds no measure' },
  B1: { code: ['priceTalk'] },
  B2: { judge: 'claims' },
  B3: { code: ['ctaVerb'] },
  B4: { skip: 'a draft holds no QR decision' },
  B5: { skip: 'a draft holds no measure' },
  F1: { skip: 'image side' },
  F2: { skip: 'image side' },
};

// Section 2.8 names the section that holds the list; the list is read from
// the file that pointer names.
const pointer = /section (\d)\.(\d)/.exec(expertSection('section-2-8.md'));
if (pointer === null) throw new Error('guides/expert: section 2.8 names no checklist section');
const S31 = expertSection(`section-${pointer[1]}-${pointer[2]}.md`);

const cells = (l: string): string[] => l.split('|').slice(1, -1).map((c) => c.trim());

function parseRows(body: string): ChecklistRow[] {
  const rows: ChecklistRow[] = [];
  for (const l of body.split('\n')) {
    if (l.startsWith('|')) {
      const c = cells(l);
      const id = c[0] ?? '';
      if (!/^[A-Z]\d+$/.test(id)) continue;
      rows.push(rowOf(id, c[1] ?? '', c[2] ?? '', 'shared'));
      continue;
    }
    // "Conversion (CBC K1-K6): K1 text; K2 text; ..."
    const head = /^(Conversion|Social|Brand|Freeze) \([^)]*\): (.*)$/.exec(l);
    if (head === null) continue;
    const scope: RowScope = head[1] === 'Freeze' ? 'image' : (head[1] ?? '').toLowerCase() === 'conversion' ? 'conversion' : (head[1] ?? '').toLowerCase() === 'social' ? 'social' : 'brand';
    for (const part of (head[2] ?? '').split(/;\s+(?=[A-Z]\d\s)/)) {
      const m = /^([A-Z]\d) (.*?)\.?$/s.exec(part.trim());
      if (m === null) throw new Error(`guides/expert: checklist row "${part.slice(0, 30)}" is not readable`);
      rows.push(rowOf(m[1] ?? '', m[2] ?? '', '', scope));
    }
  }
  return rows;
}

function rowOf(id: string, text: string, kind: string, scope: RowScope): ChecklistRow {
  const owner = OWNERS[id];
  if (owner === undefined) throw new Error(`guides/expert: checklist row ${id} has no owner in copychecks.ts`);
  if (kind.includes('judge') && owner.judge === undefined) throw new Error(`guides/expert: checklist row ${id} is a judge row with no judge`);
  if (kind.includes('code') && (owner.code ?? []).length === 0 && owner.skip === undefined) throw new Error(`guides/expert: checklist row ${id} is a code row with no check`);
  return { id, text, scope, kind, code: owner.code ?? [], judge: owner.judge, skip: owner.skip };
}

export const COPY_CHECKLIST: readonly ChecklistRow[] = parseRows(S31);
if (COPY_CHECKLIST.length === 0) throw new Error('guides/expert: the copy checklist is empty');
for (const id of Object.keys(OWNERS)) {
  if (!COPY_CHECKLIST.some((r) => r.id === id)) throw new Error(`guides/expert: checklist owner ${id} names a row the guide does not hold`);
}

// The rows that apply to a job of this purpose: the shared rows and the rows of
// the purpose. Image-side rows belong to the picture zone.
export const checklistFor = (purpose: Purpose): readonly ChecklistRow[] =>
  COPY_CHECKLIST.filter((r) => r.scope === 'shared' || r.scope === purpose);

// The code checks that run for a purpose, and the rows they answer.
export function activeChecks(purpose: Purpose): ReadonlySet<CodeCheck> {
  return new Set(checklistFor(purpose).flatMap((r) => r.code));
}

// The rows the scorer answers one by one (its own judge rows). The claims
// judge, the rubric rows and the headline judge are answered by their own
// calls.
export const scorerRowsFor = (purpose: Purpose): readonly ChecklistRow[] => checklistFor(purpose).filter((r) => r.judge === 'scorer');
