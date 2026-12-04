// The one reader of a tenant's stored brand profile (#266). A tenants document
// holds free-text industry words that predate the closed industry ids (#240).
// The industry is mapped to a row id first (aliases are data in
// guides/data/industries.json), then the rest of the profile goes through the
// strict brandProfileSchema unchanged. The service and tools/canary.ts both
// call loadStoredProfile, so they cannot disagree.

import { brandProfileSchema, type BrandProfile } from './contract.js';
import { industryIdOfWord } from './industries.js';
import { MAX_RAW_INDUSTRY_CHARS } from './log.js';

export interface StoredIndustry {
  // The stored value as found (any JSON type).
  raw: unknown;
  // The industry id the profile now holds.
  id: string;
  // False when the stored value already was that exact id.
  changed: boolean;
}

export type StoredProfile =
  | { ok: true; profile: BrandProfile; industry?: StoredIndustry }
  | { ok: false; paths: string[] };

// A string names a row by its id or an alias; every other string and every
// non-string value is the general row.
export function mapStoredIndustry(raw: unknown): string {
  return (typeof raw === 'string' ? industryIdOfWord(raw) : undefined) ?? 'general';
}

// The stored value JSON-escaped and capped, for a log line or the report.
export function escapedRaw(raw: unknown): string {
  return Array.from(JSON.stringify(raw) ?? 'undefined').slice(0, MAX_RAW_INDUSTRY_CHARS).join('');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SEGMENT = /^[A-Za-z0-9_-]{1,40}$/;
const segmentOf = (part: PropertyKey): string => (SEGMENT.test(String(part)) ? String(part) : '?');

export function loadStoredProfile(raw: unknown): StoredProfile {
  let candidate = raw;
  let industry: StoredIndustry | undefined;
  if (isRecord(raw) && Object.hasOwn(raw, 'industry')) {
    const id = mapStoredIndustry(raw.industry);
    industry = { raw: raw.industry, id, changed: raw.industry !== id };
    candidate = { ...raw, industry: id };
  }
  const parsed = brandProfileSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, profile: parsed.data, ...(industry === undefined ? {} : { industry }) };
  const paths = new Set<string>();
  for (const issue of parsed.error.issues) {
    const base = issue.path.map(segmentOf);
    if (issue.code === 'unrecognized_keys') for (const key of issue.keys) paths.add([...base, segmentOf(key)].join('.'));
    else paths.add(base.length === 0 ? '(root)' : base.join('.'));
  }
  return { ok: false, paths: [...paths].sort().slice(0, 10) };
}
