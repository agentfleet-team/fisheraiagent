// The sources ledger (port map row CP-09): every page behind the guide data,
// with the date it was read and a confidence label. Generic, public
// references only. HIGH = the page was opened and read; LOW = a search
// snippet only; UNVERIFIED = the body was not read, so never state the claim
// as fact. Every row in lf8.ts, frames.ts and blindspots.ts names one of
// these ids in `source`.

import type { Confidence } from './lf8.js';

export const SOURCES_VERSION = 'sources-v1';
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
    ref: 'no page opened',
    confidence: 'UNVERIFIED',
    note: 'Treat the rule as a standing safety rule. UNVERIFIED: the platform review-solicitation rules and customer-photo consent rules.',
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
