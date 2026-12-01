// The fixed fallbacks of the copy node (owner rule 55, loops.md): when the
// writer's reply stays unusable after the one repair, code ships a fixed
// result instead of failing the job. The model never decides this.
//
// A draft falls back to one version built from the member's own brief words;
// a revision falls back to the previous version unchanged. Each carries one
// plain hint in the member's language, and passes the same version schema
// every model-written version passes.
import { isCjkBrief } from './guide/expert.js';
import { versionSchema, type CopyDraft, type CopyRequest, type CopyVersion } from './contract.js';
import { PosterError } from './errors.js';

const DRAFT_HINT_EN = 'The writer could not produce new copy this time, so this version is built from your own brief. Edit it, or send a comment to try again.';
const DRAFT_HINT_ZH = '這次無法產出新的文案，這個版本直接取自你的簡述；請自行修改，或留言後再試一次。';
const REVISE_HINT_EN = 'This change could not be made this time, so the previous version stays as it was. Try wording your comment differently.';
const REVISE_HINT_ZH = '這次無法完成這項修改，所以保留上一版不變；請換個說法再留言一次。';

const DRAFT_CTA: Readonly<Record<'en' | 'zh', string>> = { en: 'Learn more', zh: '了解更多' };
const DRAFT_ANGLE: Readonly<Record<'en' | 'zh', string>> = { en: 'your own words', zh: '你的原話' };
const SEGMENT_BREAK = /[\n。！？!?]+|[.]\s+/;

const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('').trim();

function gate(version: CopyVersion): CopyVersion {
  const parsed = versionSchema.safeParse(version);
  if (!parsed.success) throw new PosterError('internal_error');
  return parsed.data;
}

// One version from the member's brief: the first sentence is the headline,
// the second the sub headline, the whole brief the body. No word of it is the
// model's.
export function draftFallbackVersion(request: Pick<CopyRequest, 'brief' | 'brand_profile'>): CopyVersion {
  const zh = isCjkBrief(request.brief);
  const text = request.brief.replace(/\s+/g, ' ').trim();
  const segments = request.brief.split(SEGMENT_BREAK).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s !== '');
  const headline = clip(segments[0] ?? text, 120);
  const sub = clip(segments[1] ?? request.brand_profile?.name ?? headline, 240);
  const lang = zh ? 'zh' : 'en';
  return gate({
    headline,
    sub,
    body: clip(text, 2000),
    selling_points: [],
    cta: DRAFT_CTA[lang],
    angle: DRAFT_ANGLE[lang],
    hints: [zh ? DRAFT_HINT_ZH : DRAFT_HINT_EN],
  });
}

// The previous version, unchanged, with its labels and the one plain hint.
export function reviseFallbackVersion(brief: string, previous: CopyDraft, angle: string, feeling: string | undefined): CopyVersion {
  return gate({
    ...previous,
    angle,
    ...(feeling === undefined ? {} : { feeling }),
    hints: [isCjkBrief(brief) ? REVISE_HINT_ZH : REVISE_HINT_EN],
  });
}
