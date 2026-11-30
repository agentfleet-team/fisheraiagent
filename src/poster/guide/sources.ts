// The sources ledger (port map row CP-09): every page behind the guide data,
// with the date it was read and a confidence label. Generic, public
// references only. HIGH = the page was opened and read; LOW = a search
// snippet only; UNVERIFIED = the body was not read, so never state the claim
// as fact. Every row in lf8.ts, frames.ts and blindspots.ts names one of
// these ids in `source`.

import type { Confidence } from './lf8.js';

export const SOURCES_VERSION = 'sources-v3';
export const SOURCES_READ_ON = '2026-10-12';

export interface Source {
  id: string;
  topic: string;
  // A public page, or a plain description when no page was opened.
  ref: string;
  confidence: Confidence;
  note: string;
}

export const SOURCES: readonly Source[] = [
  {
    id: 'src-lf8-list',
    topic: 'Life Force 8 list',
    ref: 'https://www.phoneburner.com/blog/how-to-apply-the-life-force-8-for-better-selling',
    confidence: 'HIGH',
    note: 'Article dated 2025-08-12. The book (Whitman, Cashvertising) was not opened. A different order of the eight in another summary was discarded in favour of this page.',
  },
  {
    id: 'src-learned-wants',
    topic: 'Nine learned wants',
    ref: 'https://marketium.club/foundational-human-desires.html',
    confidence: 'LOW',
    note: 'The page was unavailable. The list is not HIGH. The nine as Whitman\'s own wording are UNVERIFIED; the book was not opened.',
  },
  {
    id: 'src-frames-aida',
    topic: 'AIDA, AIDCA, AIDMA, AISAS',
    ref: 'secondary notes from search results (design-hu.com 2022, zidaiinc.com 2026-04-26) and https://dentsu-ho.com/articles/3100',
    confidence: 'LOW',
    note: 'Not opened. UNVERIFIED: the AIDA origin year and the Lewis attribution, AIDCA\'s inventor, AIDMA as a 1920s formula, AISAS as a 2004 Dentsu model, its trademark year and Dual AISAS.',
  },
  {
    id: 'src-frames-pas',
    topic: 'PAS, BAB, 4U, FAB',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: Dan Kennedy as the source of PAS and any claim that it is the most reliable formula, the origin of BAB, the 4U expansion and its attribution, the primary source of FAB.',
  },
  {
    id: 'src-frames-storybrand',
    topic: 'StoryBrand',
    ref: 'https://storybrand.com/downloads/your-brand-is-not-the-hero.pdf',
    confidence: 'LOW',
    note: 'Found in search results, not opened. UNVERIFIED: the seven-part wording and the 2017 date beyond the snippet.',
  },
  {
    id: 'src-frames-jtbd',
    topic: 'Jobs to be done',
    ref: 'https://www.hbs.edu/faculty/Pages/item.aspx?num=51553',
    confidence: 'HIGH',
    note: 'Abstract only. The journal article was not opened. UNVERIFIED: its issue date.',
  },
  {
    id: 'src-frames-vpc',
    topic: 'Value proposition canvas',
    ref: 'https://www.strategyzer.com',
    confidence: 'LOW',
    note: 'Home page named in search, not opened. UNVERIFIED: the wording beyond the standard secondary description.',
  },
  {
    id: 'src-frames-unity',
    topic: 'Unity (Cialdini)',
    ref: 'https://cialdini.com/principles/unity',
    confidence: 'HIGH',
    note: 'The unity page was read. The six earlier principles were not listed in the part read, so they are LOW.',
  },
  {
    id: 'src-frames-awareness',
    topic: 'Awareness and sophistication levels (Schwartz)',
    ref: 'secondary notes in search results',
    confidence: 'LOW',
    note: 'Not opened. UNVERIFIED: the five awareness levels and five sophistication stages as book text; the book was not opened.',
  },
  {
    id: 'src-frames-funnel',
    topic: 'Funnel labels (top, middle, bottom)',
    ref: 'https://www.hubspot.com/flywheel',
    confidence: 'LOW',
    note: 'The page does not define the funnel labels, so they are used only as a filing system.',
  },
  {
    id: 'src-frames-flywheel',
    topic: 'Flywheel',
    ref: 'https://www.hubspot.com/flywheel',
    confidence: 'HIGH',
    note: 'Attract, engage, delight. UNVERIFIED: the year it was adopted, and any percentage on the page treated as a finding. Customer-photo consent rules are UNVERIFIED.',
  },
  {
    id: 'src-frames-messy-middle',
    topic: 'Messy middle',
    ref: 'https://business.google.com/aunz/think/consumer-insights/navigating-purchase-behavior-and-decision-making/',
    confidence: 'HIGH',
    note: 'July 2020. The linked PDF was not opened.',
  },
  {
    id: 'src-frames-ladders',
    topic: 'Value ladder and brand ladder',
    ref: 'secondary note dated 2026-10-12',
    confidence: 'LOW',
    note: 'Not opened. UNVERIFIED: the rungs of either ladder as quotations.',
  },
  {
    id: 'src-frames-temperature',
    topic: 'Audience temperature (cold, warm, hot)',
    ref: 'skill labels, no page',
    confidence: 'LOW',
    note: 'UNVERIFIED: any day count and any platform\'s official definition of the three words.',
  },
  {
    id: 'src-frames-rfm',
    topic: 'RFM',
    ref: 'search snippets from a trade-press glossary and a restaurant-loyalty glossary (2026-08-23)',
    confidence: 'LOW',
    note: 'Not opened. UNVERIFIED: cutoffs, retention percentages and any one operator\'s score grid.',
  },
  {
    id: 'src-frames-hormozi',
    topic: 'Value equation',
    ref: 'secondary notes in search results',
    confidence: 'LOW',
    note: 'Not opened. The book was not opened. The equation is the secondary-note form. UNVERIFIED: book quotations and its date.',
  },
  {
    id: 'src-gbp-photo',
    topic: 'Business profile photo specification',
    ref: 'https://support.google.com/business/answer/6103862?hl=en',
    confidence: 'HIGH',
    note: 'UNVERIFIED: the post pixel size (1200x900 from practitioner sites, not opened), the post character limit and any posting cadence.',
  },
  {
    id: 'src-geo',
    topic: 'Answer-engine optimisation',
    ref: 'an arXiv paper (2023-11-16) and a search-engine documentation note, neither opened',
    confidence: 'LOW',
    note: 'UNVERIFIED: every statistic, including any click-through claim and any lift percentage.',
  },
  {
    id: 'src-reviews',
    topic: 'Reviews and customer photos',
    ref: 'https://support.google.com/business/answer/6103862?hl=en',
    confidence: 'HIGH',
    note: 'HIGH only for this: customer photos can appear on the Business Profile, and the owner can request removal (the same page as the profile photo specification). UNVERIFIED: a Google policy on asking for reviews was not opened, and customer-photo consent rules. Treat the rule as a standing safety rule.',
  },
  {
    id: 'src-festival-dates',
    topic: 'Festival dates',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: festival dates for any year. Read the official calendar for the year, or have the member supply the date.',
  },
  {
    id: 'src-price-anchoring',
    topic: 'Price anchoring',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: menu-engineering labels and any numeric anchoring rule.',
  },
  {
    id: 'src-video-hooks',
    topic: 'Short video and story placement',
    ref: 'https://en-gb.facebook.com/business/ads-guide/update/image/instagram-story',
    confidence: 'HIGH',
    note: 'The placement is read. UNVERIFIED: short-video hook formulas and watch-time statistics.',
  },
  {
    id: 'src-legibility',
    topic: 'Legibility',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: a minimum type size and a poster contrast ratio.',
  },
  {
    id: 'src-ad-law',
    topic: 'Advertising law: the whole presentation',
    ref: 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0040140',
    confidence: 'HIGH',
    note: 'One jurisdiction\'s food-advertising criteria, amended 2024-05-08, used here only for the mechanism (the whole presentation is judged). The appendices were not opened.',
  },
  {
    id: 'src-platform-text',
    topic: 'Platform text-overlay rule',
    ref: 'https://en-gb.facebook.com/business/help/388369961318508',
    confidence: 'LOW',
    note: 'Search snippet only, not opened. UNVERIFIED: the sentence that the old text-overlay rule is gone.',
  },
  {
    id: 'src-measurement',
    topic: 'One QR and one campaign name per poster',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: the current official campaign-parameter list and any click-through benchmark.',
  },
  {
    id: 'src-print',
    topic: 'Print paper, bleed and resolution',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: in-store print bleed, paper sizes and print resolution.',
  },
  {
    id: 'src-threads-size',
    topic: 'Threads image size',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'UNVERIFIED: every Threads pixel size and any claim that 4:5 improves reach.',
  },
  {
    id: 'src-scarcity',
    topic: 'Scarcity claims',
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'Scarcity is a standing safety rule: a count or a last sitting must be confirmed. Customer-photo consent is UNVERIFIED.',
  },
];

// The full ledger, as the source keeps it: pages opened and used (HIGH),
// pages opened with no usable body, search-only entries (LOW) and the claims
// that stay UNVERIFIED. The rows above anchor each guide row to a topic; this
// list is the complete record, so a later reader can see what was and was not
// read. Public references only.
export type LedgerGroup = 'opened' | 'no_body' | 'search_only';

export interface LedgerEntry {
  group: LedgerGroup;
  ref: string;
  confidence: Confidence;
  note: string;
}

export const SOURCE_LEDGER: readonly LedgerEntry[] = [
  { group: 'opened', ref: 'https://www.phoneburner.com/blog/how-to-apply-the-life-force-8-for-better-selling', confidence: 'HIGH', note: 'Life-Force 8 list. Article date on the page: 2025-08-12. Book not opened.' },
  { group: 'opened', ref: 'https://cialdini.com/principles/unity', confidence: 'HIGH', note: 'unity. Page says updated 11 October 2026. The six earlier principles were not listed in the portion read.' },
  { group: 'opened', ref: 'https://www.hubspot.com/flywheel', confidence: 'HIGH', note: 'flywheel, attract / engage / delight. Does not define TOFU/MOFU/BOFU. Does not state the year 2018.' },
  { group: 'opened', ref: 'https://www.hbs.edu/faculty/Pages/item.aspx?num=51553', confidence: 'HIGH', note: 'jobs-to-be-done abstract only. HBR article not opened.' },
  { group: 'opened', ref: 'https://business.google.com/aunz/think/consumer-insights/navigating-purchase-behavior-and-decision-making/', confidence: 'HIGH', note: 'messy middle, July 2020, including the 310,000 / 28% / 87% figures. Linked PDF not opened.' },
  { group: 'opened', ref: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=L0040001&flno=28', confidence: 'HIGH', note: '食品安全衛生管理法 §28. Compilation stamp 民國115年10月02日.' },
  { group: 'opened', ref: 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0040140', confidence: 'HIGH', note: '食品及相關產品標示宣傳廣告涉及不實誇張易生誤解或醫療效能認定準則. Amended 民國113年05月08日. Appendices not opened.' },
  { group: 'opened', ref: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=L0040001&flno=45', confidence: 'HIGH', note: '食品安全衛生管理法 §45, including the fine amounts quoted in the guide.' },
  { group: 'opened', ref: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=J0150002&flno=21', confidence: 'HIGH', note: '公平交易法 §21. Fine amounts under this Act were not on the section.' },
  { group: 'opened', ref: 'https://developers.line.biz/en/docs/messaging-api/using-rich-menus/', confidence: 'HIGH', note: 'rich-menu example 2500×1686.' },
  { group: 'opened', ref: 'https://developers.line.biz/en/reference/messaging-api/', confidence: 'HIGH', note: 'opened, including the rich-menu image-requirements anchor. The file-type and file-size body did not come through. Those caps are not HIGH.' },
  { group: 'opened', ref: 'https://developers.openai.com/api/docs/guides/image-prompting.md', confidence: 'HIGH', note: 'GPT Image prompt guide, including 2.5 Flare and Sunburst and the size constraints.' },
  { group: 'opened', ref: 'https://en-gb.facebook.com/business/ads-guide/update/image', confidence: 'HIGH', note: 'Facebook Feed image ad.' },
  { group: 'opened', ref: 'https://en-gb.facebook.com/business/ads-guide/update/image/instagram-feed', confidence: 'HIGH', note: 'Instagram Feed image ad.' },
  { group: 'opened', ref: 'https://en-gb.facebook.com/business/ads-guide/update/image/instagram-story', confidence: 'HIGH', note: 'Instagram Stories image ad.' },
  { group: 'opened', ref: 'https://en-gb.facebook.com/business/ads-guide/update/image/instagram-reels', confidence: 'HIGH', note: 'Instagram Reels image ad.' },
  { group: 'opened', ref: 'https://support.google.com/business/answer/6103862?hl=en', confidence: 'HIGH', note: 'Business Profile photo spec.' },
  { group: 'opened', ref: 'https://github.com/EvoLinkAI/awesome-gpt-image-2-API-and-Prompts', confidence: 'HIGH', note: 'about panel (17.3k stars, CC0-1.0). README body did not load.' },
  { group: 'opened', ref: 'https://github.com/robonuggets/fantastic-posters', confidence: 'HIGH', note: 'README read. 46 stars, MIT. Last-commit date not shown.' },
  { group: 'opened', ref: 'https://github.com/youart-open-source/awesome-gpt-image-2-5-prompts', confidence: 'HIGH', note: 'README read. Stars and licence not in the captured portion.' },
  { group: 'no_body', ref: 'https://marketium.club/foundational-human-desires.html', confidence: 'UNVERIFIED', note: '"This page is currently unavailable." Nine learned wants are not HIGH.' },
  { group: 'no_body', ref: 'https://transparency.meta.com/policies/ad-standards/unacceptable-content/privacy-violations-personal-attributes/', confidence: 'UNVERIFIED', note: 'no content returned.' },
  { group: 'search_only', ref: 'https://dentsu-ho.com/articles/3100', confidence: 'LOW', note: 'Dual AISAS. Not opened.' },
  { group: 'search_only', ref: 'https://storybrand.com/downloads/your-brand-is-not-the-hero.pdf', confidence: 'LOW', note: 'StoryBrand PDF in search results. Not opened.' },
  { group: 'search_only', ref: 'https://www.strategyzer.com', confidence: 'LOW', note: 'value-proposition canvas home. Not opened.' },
  { group: 'search_only', ref: 'https://en-gb.facebook.com/business/help/388369961318508', confidence: 'LOW', note: 'text-overlay snippet, including the March 2026 footer note. Not opened.' },
  { group: 'search_only', ref: 'https://en-gb.facebook.com/business/help/469767027114079', confidence: 'LOW', note: 'minimum-pixel snippet. Not opened.' },
  { group: 'search_only', ref: 'https://openai.com/academy/image-generation/', confidence: 'LOW', note: 'short-prompt snippet. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'AIDA / AIDMA / AISAS secondary notes: design-hu.com (2022) and zidaiinc.com (2026-04-26). Full URLs were not retained. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Fourminutebooks Life-Force summary. Not opened. A different order of the eight was discarded in favor of the PhoneBurner page.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'PAS / Kennedy, BAB, 4U / AWAI, FAB, PASTOR: no page opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Schwartz secondary notes, including a March 2026 Meta mapping. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Hormozi secondary notes, including an Entrepreneur article and a 2026-10-11 summary. Not opened. Book not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Brunson value ladder and Keller-style brand ladder. A 2026-10-12 secondary note was not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'RFM: TechTarget and a Loyalist restaurant glossary snippet dated 2026-08-23 in search. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'GEO paper (arXiv, Aggarwal and others, 16 November 2023) and a Google Search Central note described by others as 15 May 2026. Neither opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'GBP "post" size 1200×900: practitioner sites named in search (socialrails, recurpost, sbsdigitals, kapa99, onamae.com 2026-10-01). Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'LINE file-size blogs named in search: WENK MEDIA 2026-06-09, gridlab.tw 2026-06-27, FIRST LINE 2025-05-18, Classmethod 2026-03-05. Not opened.' },
  { group: 'search_only', ref: 'krishna-build/marketing-prompts', confidence: 'LOW', note: 'MIT snippet. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Meta health-and-wellness policy snippet. Not opened.' },
  { group: 'search_only', ref: 'no page URL retained', confidence: 'LOW', note: 'Creative-brief worksheets (IPA, an SDIC "sacred six" PDF, moonb.io). Not opened.' },
];

// Do not state any of these as fact.
export const UNVERIFIED_CLAIMS: readonly string[] = [
  'Nine learned wants, as Whitman\'s own wording. The listing page did not load. The book was not opened.',
  'AIDA origin year 1898 and the Lewis attribution.',
  'AIDCA\'s inventor.',
  'AIDMA as Hall\'s 1920s formula, beyond the secondary snippet.',
  'AISAS as Dentsu 2004, the 2005 trademark year, DECAX 2015, and Dual AISAS. The Dentsu page was not opened.',
  'Dan Kennedy as the source of PAS, and any quotation that PAS is the most reliable formula.',
  'BAB\'s origin.',
  '4U\'s expansion and the AWAI attribution.',
  'FAB\'s primary source.',
  'StoryBrand SB7 wording and the 2017 date, beyond the search snippet. The PDF was not opened.',
  'The fine-dining StoryBrand line "A Meal Everybody Will Remember."',
  'Value-proposition canvas wording, beyond the standard secondary description. strategyzer.com was not opened.',
  'Schwartz\'s five awareness levels and five sophistication stages, as book text. The book was not opened.',
  'The year HubSpot adopted the flywheel (2018 is not on the opened page).',
  'Any percentage in the HubSpot flywheel page chrome, treated as a flywheel finding.',
  'HBR issue date for the jobs-to-be-done article.',
  'Hormozi book quotations and the 2021 date as a page fact. The equation used in the knowledge file is the secondary-note form, marked LOW there.',
  'Brunson\'s ladder rungs and Keller\'s ladder rungs, as quotations.',
  'Cold / warm / hot day-counts and any platform\'s official definition of those words.',
  'RFM cutoffs, retention percentages, and any one operator\'s score grid.',
  'GEO and AEO statistics, including any "58%" CTR claim, survey splits, and Princeton-style lift percentages.',
  'What Google\'s 15 May 2026 Search Central page actually says.',
  'Google review-solicitation rules.',
  'LINE rich-menu file caps, half-size templates, profile size, cover size, and rich-message templates.',
  'LINE penetration in Taiwan.',
  'GBP post pixel size, post character limit, and any posting cadence.',
  'Organic Instagram pixel sizes, including 1080×1440 and 3:4.',
  'Threads pixel sizes and any claim that 4:5 improves Threads reach.',
  'Facebook Stories and Facebook Reels ads-guide pixel specs.',
  'The Meta sentence that the 20% text rule and the text-overlay tool are gone. Snippet only.',
  'The March 2026 Facebook Feed footer change. Snippet only.',
  'The conflicting Instagram Feed 1:1 recommendation on the unopened aspect-ratio page.',
  'Meta health-policy exemptions for ordinary food, and the personal-attributes policy body (the URL returned no content).',
  'The current official UTM parameter list.',
  'Any restaurant or social CTR benchmark.',
  'Menu-engineering labels and any numeric anchoring rule.',
  'Food-styling rules (angles, steam, props) as a standard.',
  'Short-video hook formulas and watch-time statistics.',
  'A minimum Chinese type size or a poster contrast ratio.',
  'Which phrases sit in appendices 1 and 2 of the food-ad criteria.',
  '公平交易法 fine amounts.',
  'Festival dates for 2026 or any later year.',
  'In-store print bleed, paper sizes, and print resolution.',
  'Guest-photo consent rules.',
  'Last-commit dates for the three GitHub repos, youart star count, youart licence text, and the EvoLink README body.',
  'fantastic-posters\' claim that GPT Image 2 maxes at 1536, and that repo\'s prices. The size claim conflicts with the OpenAI guide read the same day.',
  'The OpenAI guide\'s 2026-09-09 publish date (search marker only). The model names and the size rules were on the opened page and are not in this list.',
  'A marketing-prompts repo\'s star count.',
];
