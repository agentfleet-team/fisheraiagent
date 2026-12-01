// The brand-strategist reply (owner rulings 52-53, port map row CP-25, section
// 2.36). Shared, versioned data for every tenant: the persona, the four-part
// order, the tone defaults, the length bands and the banned list are rows of
// the generated guide file guides/expert/section-2-36.md and are read here,
// never written by hand. The member's own words (brief, brand text, profile)
// are the only tenant input.
//
// This file is the writer half: the static prompt rules, the per-request tone,
// the length bands and the member's words. The code pre-check lives in
// replycheck.ts (it reads check.ts, which this file must not import).

import type { BrandProfile } from '../contract.js';
import { cjkLength, expertSection, isCjkBrief } from './expert.js';

export const REPLY_STYLE_VERSION = 'reply-style-v1';

const S236 = expertSection('section-2-36.md');

export type ReplyLocale = 'zh-TW' | 'zh-CN' | 'en';
export type ReplySliders = readonly [number, number, number, number];

const paragraph = (prefix: string): string => {
  const p = S236.split('\n\n').find((x) => x.startsWith(prefix));
  if (p === undefined) throw new Error(`guides/expert: section 2.36 lost its "${prefix}" paragraph`);
  return p.trim();
};

// --- the numbers the guide sets ------------------------------------------------

const TONE = paragraph('Tone (');
const SLIDERS = /zh-TW formal-casual (\d), serious-funny (\d), respectful-irreverent (\d), matter-of-fact-enthusiastic (\d); zh-CN (\d), (\d), (\d), (\d)[^;]*; en (\d), (\d), (\d), (\d)\./.exec(TONE);
if (SLIDERS === null) throw new Error('guides/expert: section 2.36 lost the locale tone defaults');
const four = (at: number): ReplySliders => [Number(SLIDERS[at]), Number(SLIDERS[at + 1]), Number(SLIDERS[at + 2]), Number(SLIDERS[at + 3])];
export const TONE_DEFAULTS: Readonly<Record<ReplyLocale, ReplySliders>> = { 'zh-TW': four(1), 'zh-CN': four(5), en: four(9) };

const LENGTH = /(\d+)-(\d+) Chinese characters \(en (\d+)-(\d+) words\)/.exec(paragraph('Length:'));
if (LENGTH === null) throw new Error('guides/expert: section 2.36 lost the length bands');
interface Band {
  min: number;
  max: number;
}
export const REPLY_BANDS: { cjk: Band; en: Band } = {
  cjk: { min: Number(LENGTH[1]), max: Number(LENGTH[2]) },
  en: { min: Number(LENGTH[3]), max: Number(LENGTH[4]) },
};

// --- locale and industry -------------------------------------------------------

const SIMPLIFIED = /[们这说吗为请买优业务经开关点样产个对时门体种线单发动会实现问题]/gu;
const TRADITIONAL = /[們這說嗎為請買優業務經開關點樣產個對時門體種線單發動會實現問題]/gu;

// The locale follows the brief: a brief with more simplified than traditional
// marks is zh-CN, any other CJK brief is zh-TW, everything else is en.
export function replyLocale(brief: string): ReplyLocale {
  if (!isCjkBrief(brief)) return 'en';
  const s = brief.match(SIMPLIFIED)?.length ?? 0;
  const t = brief.match(TRADITIONAL)?.length ?? 0;
  return s > t ? 'zh-CN' : 'zh-TW';
}

const WARM_INDUSTRY = /民宿|旅宿|住宿|飯店|旅館|露營|餐|飲|火鍋|咖啡|茶|烘焙|小吃|hotel|guesthouse|lodging|camp|restaurant|cafe|café|food|bakery|tea|hospitality/iu;
const FACT_INDUSTRY = /營造|工程|施工|製造|制造|工廠|裝修|装修|室內|室内|設計|construction|manufactur|factory|interior|engineering|contractor/iu;

const clamp = (n: number): number => Math.min(5, Math.max(1, n));

// Locale defaults, then the industry shift of the guide: hospitality and food
// +1 casual and +1 enthusiastic; construction, manufacturing and interior
// design +1 matter-of-fact (one step less enthusiastic).
export function toneFor(locale: ReplyLocale, industry: string | undefined): ReplySliders {
  const [formal, funny, irreverent, enthusiastic] = TONE_DEFAULTS[locale];
  if (industry !== undefined && WARM_INDUSTRY.test(industry)) return [clamp(formal + 1), funny, irreverent, clamp(enthusiastic + 1)];
  if (industry !== undefined && FACT_INDUSTRY.test(industry)) return [formal, funny, irreverent, clamp(enthusiastic - 1)];
  return [formal, funny, irreverent, enthusiastic];
}

// --- the member's words --------------------------------------------------------

const STOP = new Set(['我們', '你們', '他們', '可以', '這個', '那個', '想要', '希望', '需要', '因為', '所以', '如果', '還有', '以及', '已經', '一個', '自己', '什麼', '怎麼', '這樣', '但是', '就是', '或是', '還是', '一下', '現在', '今天', '明天', '我想', '我要', '幫我', '請幫', '我们', '你们', '这个', '想要', '什么', '怎么', '这样', '但是', '还是', '现在', 'please', 'poster', 'highlight', 'each', 'tone', 'write', 'make', 'create', '文案', '海報', '海报', '推廣', '推广', '主打', 'would', 'could', 'should', 'about', 'there', 'their', 'which', 'these', 'those', 'with', 'from', 'that', 'this', 'have', 'want', 'need']);

const wordsOf = (text: string): string[] => {
  const out: string[] = [];
  for (const { segment, isWordLike } of new Intl.Segmenter('zh-TW', { granularity: 'word' }).segment(text)) {
    if (isWordLike !== true) continue;
    const w = segment.trim();
    const han = (w.match(/\p{Script=Han}/gu) ?? []).length;
    if ((han >= 2 || (han === 0 && w.length >= 4)) && !STOP.has(w.toLowerCase())) out.push(w);
  }
  return out;
};

const profileTerms = (profile: BrandProfile | undefined): string[] => [
  ...(profile?.name === undefined ? [] : [profile.name]),
  ...(profile?.products ?? []).map((p) => p.name),
  ...(profile?.audience ?? []).map((a) => a.name),
  ...(profile?.position?.alternatives ?? []),
  ...(profile?.position?.compared === undefined ? [] : [profile.position.compared]),
  ...(profile?.position?.category === undefined ? [] : [profile.position.category]),
  ...(profile?.position?.word === undefined ? [] : [profile.position.word]),
];

// Product, customer and competitor words from the profile first, then the
// content words of the brief. The writer must reuse at least one of them.
export function memberWords(brief: string, profile: BrandProfile | undefined): string[] {
  return [...new Set([...profileTerms(profile), ...wordsOf(brief)].map((w) => w.trim()).filter((w) => w !== ''))].slice(0, 24);
}

// --- the writer prompt ---------------------------------------------------------

const lineStarting = (prefix: string): string => {
  const l = S236.split('\n').find((x) => x.startsWith(prefix));
  if (l === undefined) throw new Error(`guides/expert: section 2.36 lost its "${prefix}" row`);
  return l.trim();
};

const ORDER = ['1. Reflect', '2. One insight', '3. What I did', '4. One clear next step'].map(lineStarting);
const STATE_ROWS = TONE.slice(TONE.indexOf('Member state:'));
if (!TONE.includes('Member state:')) throw new Error('guides/expert: section 2.36 lost the member state rows');

// The static rules every writer call reads (part of the shared guide block).
export const REPLY_GUIDE_LINES: readonly string[] = [
  'Conversational reply (internal rules; the member reads only the joined reply text, returned as the "reply" object with four keys: "reflect", "insight", "action", "next"):',
  lineStarting('Persona:'),
  'Put the four parts into their four keys in this order, as plain natural sentences without labels or numbers:',
  ...ORDER,
  lineStarting('Questions:'),
  lineStarting('Uncertainty:'),
  lineStarting('Mirroring:'),
  lineStarting('Banned:'),
  STATE_ROWS,
];

export interface ReplyContext {
  locale: ReplyLocale;
  sliders: ReplySliders;
  words: readonly string[];
}

const SLIDER_NAMES: readonly string[] = ['formal (1) to casual (5)', 'serious (1) to funny (5)', 'respectful (1) to irreverent (5)', 'matter-of-fact (1) to enthusiastic (5)'];

// The per-request lines: the locale tone, the length band and the member's own
// words to reuse.
export function replyPromptLines(ctx: ReplyContext): string[] {
  const cjk = ctx.locale !== 'en';
  const band = cjk ? REPLY_BANDS.cjk : REPLY_BANDS.en;
  return [
    `The "reply" object ({"reflect", "insight", "action", "next"}) is required. Voice sliders for this member (${ctx.locale}): ${SLIDER_NAMES.map((n, i) => `${n} = ${ctx.sliders[i]}`).join('; ')}.${ctx.locale === 'zh-CN' ? ' Use the polite 您 and simplified characters.' : ctx.locale === 'zh-TW' ? ' Use Taiwan vocabulary and traditional characters.' : ''}`,
    `The joined reply is ${band.min} to ${band.max} ${cjk ? 'Chinese characters' : 'words'}: "reflect" reuses a member word, "insight" is exactly one sentence with its reason, "action" states what changed in plain words, and "next" holds one question or two options.`,
    ...(ctx.words.length === 0 ? [] : [`Member words you can reuse in "reflect" (product, customer, competitor): ${ctx.words.join(', ')}. Reuse at least one of them as written.`]),
  ];
}
