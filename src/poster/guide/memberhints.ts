// The words a member reads for each failed check row (agentfleet-team/fisheraiagent#207,
// intent rules 43-45). The scorer answers pass or fail per row; the reason text
// it writes is for the service and never reaches the member. A failed row shows
// the one fixed hint below, phrased to the member as something they may adjust,
// in the member's language. Rows that mean the same thing share one hint text,
// so a problem is shown once. This file holds data only; the check at the
// bottom fails at load when a row of the loaded check data has no hint.

import { PURPOSES } from '../contract.js';
import { PACK_FIELDS, RUBRIC_ROW_IDS } from './checks.js';
import { scorerRowsFor } from './copychecks.js';
import type { MemberLanguage } from './menulabels.js';

type Hint = Readonly<Record<MemberLanguage, string>>;

// The scorer's answer on the avoid rule of the version's lead appeal (CP-22).
export const AVOID_ROW_KEY = 'lf:avoid';
// The scorer's answer on the member's one word (CP-23).
export const POSITION_ROW_KEY = 'position:drift';

const ACT_IN_BODY: Hint = {
  zh: '正文已經在請人採取行動；正文可以只寫情境和好處，邀請放在行動按鈕。',
  en: 'The body already asks people to act; you can keep it to the scene and the benefit.',
};
const GROUNDING: Hint = {
  zh: '有些說法在你提供的資料裡找不到依據；可以改成資料裡有的內容。',
  en: 'Some wording is not backed by what you gave us; you can stay with what your details say.',
};
const HEALTH: Hint = {
  zh: '有些字句像在說健康或療效；可以改成描述口感、場景或心情。',
  en: 'Some wording sounds like a health or medical effect; you can describe taste, the scene or the mood instead.',
};
const PROOF: Hint = {
  zh: '證明資料（評價、星等、原價）需要你提供來源；沒有的話可以拿掉。',
  en: 'Proof such as a review, a star rating or a crossed-out price needs your own source; you can leave it out if you have none.',
};
const DATES: Hint = {
  zh: '文案提到節日或日期，但你的資料裡沒有；可以補上日期或拿掉。',
  en: 'The copy names a holiday or date that your details do not hold; you can add the date or take it out.',
};

// Keyed by the row id the scorer answers; a pack field is `pack:<field>`.
const HINTS: Readonly<Record<string, Hint>> = {
  '1.hook': { zh: '標題的開頭可以更抓人，先寫客人最在意的那件事。', en: 'The opening of the headline can grab more attention; start with what your customer cares about most.' },
  '2.lf8-expression': { zh: '標題可以更貼近客人心裡想要的感受。', en: 'The headline can speak more to what your customer wants to feel.' },
  '3.aida': { zh: '文案的先後順序可以更順：先吸引注意，再說好處，最後邀請行動。', en: 'The copy can flow better: catch attention, say the benefit, then invite action.' },
  '4.voice': { zh: '語氣可以更像你和客人平常說話的樣子。', en: 'The tone can sound more like how you talk to your customers.' },
  '5.length': { zh: '某些欄位的長度可以再調整，讓客人一眼讀完。', en: 'Some fields can be shorter or longer so they read at a glance.' },
  '6.grounding': GROUNDING,
  '6.cta': ACT_IN_BODY,
  '6.forbidden': HEALTH,
  'pack:proposition': { zh: '主要賣點可以只留一個，讓客人記得住。', en: 'You can keep one main promise so people remember it.' },
  'pack:body': HEALTH,
  'pack:note': { zh: '備註裡的訂位、地圖或電話可以對照你提供的資料再確認。', en: 'You can check the booking, map or phone detail in the note against what you gave us.' },
  'pack:feeling': HEALTH,
  'pack:selling_points': GROUNDING,
  [AVOID_ROW_KEY]: {
    zh: '文字裡有些說法可能說得比你實際能做到的更多；可以對照你提供的資料，改成實際提供的內容。',
    en: 'Some wording may promise more than you can show; you can check it against what you actually offer.',
  },
  [POSITION_ROW_KEY]: {
    zh: '這個版本偏離了你在客人心中想佔的位置；可以把你想讓客人記住的那個詞帶回標題或副標。',
    en: 'This version drifts from your position; you can bring the one word you want customers to remember back into the headline or sub headline.',
  },
  S2: { zh: '貼文的目的和文字的寫法有點不一致；可以確認目的是否正確。', en: 'The goal of the post and the way it is written do not quite match; you can check the goal.' },
  S3: { zh: '對象可以更具體，寫出是誰、什麼時候來。', en: 'You can make the audience more specific: who comes and when.' },
  S7: PROOF,
  S8: PROOF,
  S9: HEALTH,
  S14: { zh: '品牌名稱可以照你寫的原樣呈現，不加自創的口號。', en: 'You can show the brand name just as you wrote it, without a slogan of our own.' },
  S19: DATES,
  G2: { zh: '三個版本可以再更不一樣一些。', en: 'The three versions can differ more from each other.' },
  G5: ACT_IN_BODY,
  G7: { zh: '你提到的對象或場合，可以在標題或副標裡保留下來。', en: 'The audience or occasion you named can stay in the headline or sub headline.' },
  G8: HEALTH,
  G12: { zh: '標題可以不只重複優惠，先寫一個客人會遇到的情境。', en: 'The headline can do more than repeat the offer; start from a moment your customer knows.' },
  K1: { zh: '目標是請人訂位、傳訊息或兌換時，可以讓這一步更明確。', en: 'When the goal is a booking, a message or a redemption, you can make that step clearer.' },
  K2: { zh: '行動按鈕可以改成你實際提供的方式，例如傳訊息或到店。', en: 'The call to action can match a way you actually offer, such as a message or a visit.' },
};

export const packRowKey = (field: string): string => `pack:${field}`;

const rowKeys = (): string[] => [
  ...RUBRIC_ROW_IDS,
  ...PACK_FIELDS.map(packRowKey),
  AVOID_ROW_KEY,
  POSITION_ROW_KEY,
  ...PURPOSES.flatMap((p) => scorerRowsFor(p).map((r) => r.id)),
];

for (const key of rowKeys()) {
  if (!Object.hasOwn(HINTS, key)) throw new Error(`guide/memberhints: the check row "${key}" has no member hint`);
}

// The member hint of one failed row in the member's language; undefined for a
// row with no hint (the scorer's own text is never a substitute).
export function memberHint(rowKey: string, language: MemberLanguage): string | undefined {
  return HINTS[rowKey]?.[language];
}

export const MEMBER_HINT_ROWS: readonly string[] = Object.keys(HINTS);
