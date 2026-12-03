// The words a member reads for each decision-menu option (issue #204). The
// guide's menu options (section 2.7) are the internal values: they decide the
// purpose, the platform, the call to action and the proof. This one table maps
// each of them to a plain label in the member's language. checks.ts reads every
// option of the loaded menus against this table at startup, so a menu option
// with no label fails at load, not in a job. A platform's own name stays the
// name. This file holds data only.

import { INDUSTRY_ROWS, industryRowOf } from '../industries.js';

export type MemberLanguage = 'zh' | 'en';

export const MENU_FIELDS: readonly string[] = ['purpose', 'platform', 'action', 'proof'];

const LABELS: Readonly<Record<string, Readonly<Record<MemberLanguage, string>>>> = {
  // 1 Purpose
  conversion: { zh: '促銷成交（讓人來買、來店或報名）', en: 'Sell or bring people in' },
  social: { zh: '社群互動（讓人按讚、分享）', en: 'Get likes and shares' },
  'brand spirit': { zh: '傳達品牌精神', en: 'Show what the brand stands for' },
  // 5 CTA destination
  'message/chat': { zh: '傳訊息詢問', en: 'Send a message' },
  'map or profile': { zh: '看地圖或店家頁面', en: 'Open the map or the shop page' },
  'walk in': { zh: '到場', en: 'Visit in person' },
  'group booking': { zh: '團體預約', en: 'Book as a group' },
  save: { zh: '收藏貼文', en: 'Save the post' },
  tag: { zh: '標記朋友', en: 'Tag a friend' },
  comment: { zh: '留言互動', en: 'Leave a comment' },
  'one soft invitation': { zh: '一句輕鬆的邀請', en: 'A soft invitation' },
  'no CTA': { zh: '不特別邀請行動', en: 'No call to action' },
  // 7 Channel: a platform's own name stays the name.
  Facebook: { zh: 'Facebook', en: 'Facebook' },
  Instagram: { zh: 'Instagram', en: 'Instagram' },
  LINE: { zh: 'LINE', en: 'LINE' },
  Threads: { zh: 'Threads', en: 'Threads' },
  'Google Business Profile': { zh: 'Google 商家頁面（地圖上的店家資訊）', en: 'Google business page' },
  'in-store print': { zh: '店內印刷品', en: 'Printed material in the shop' },
  // 8 Proof
  'a product shown as served': { zh: '實際上桌的商品照片', en: 'A photo of the product as served' },
  'a real review sentence, pasted': { zh: '貼上一句真實顧客評價', en: 'A real customer review, pasted in' },
  'real offer facts': { zh: '真實的優惠資訊（品項、價格、期限）', en: 'Real offer facts: item, price, dates' },
  none: { zh: '目前沒有可用的證明', en: 'Nothing to show yet' },
};

// Proper nouns that read the same in every language.
const NAMES: readonly string[] = ['Facebook', 'Instagram', 'LINE', 'Threads'];

export const MENU_OPTION_LABELS = LABELS;

export function hasMenuLabel(raw: string): boolean {
  return Object.hasOwn(LABELS, raw);
}

// The member's label of one menu option. The industry row (industries.json,
// #241) may name its own label for an option; otherwise the neutral label holds.
export function menuLabel(raw: string, language: MemberLanguage, industry?: string): string {
  return industryRowOf(industry)?.menu_labels[raw]?.[language] ?? LABELS[raw]?.[language] ?? raw;
}

// The menu options a member must never read as written: every option whose
// label differs from it, and not a name.
export const RAW_MENU_CODES: readonly string[] = Object.entries(LABELS)
  .filter(([raw]) => !NAMES.includes(raw))
  .map(([raw]) => raw);

// Every label a member may have been shown, base and per industry, maps back to its option.
const RAW_OF = new Map<string, string>();
const ALL_LABELS: [string, Readonly<Record<MemberLanguage, string>>][] = [
  ...Object.entries(LABELS),
  ...INDUSTRY_ROWS.flatMap((r) => Object.entries(r.menu_labels)),
];
for (const [raw, l] of ALL_LABELS) {
  RAW_OF.set(l.zh.toLowerCase(), raw);
  RAW_OF.set(l.en.toLowerCase(), raw);
}

// The internal option a label stands for; undefined when the text is no label.
export function rawMenuOption(label: string): string | undefined {
  return RAW_OF.get(label.trim().toLowerCase());
}
