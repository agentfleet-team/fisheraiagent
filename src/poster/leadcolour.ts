import { EXPERT_GUIDE } from './expertguide.js';

// The one place the lead-colour rule (IM-13, section 2.29) picks colours: the
// template's dominant slot names the lead, and the loaded accent limit bounds
// the one permitted accent. The compositor and every picture prompt read this
// result, so the picture is asked for the colour the poster will carry.
const SLOT: Readonly<Record<string, number>> = { 'brand.primary': 0, 'brand.secondary': 1, 'brand.third': 2 };
const HEX = /^#[0-9a-fA-F]{6}$/;

export interface LeadColours {
  lead: string;
  slot: number;
  // The member's own accent: the first other colour within the limit; absent
  // when the list carries none (the compositor then derives a complement).
  accent?: string;
}

export function selectLeadColours(colours: readonly string[], dominant: string | undefined): LeadColours | undefined {
  if (colours.length === 0) return undefined;
  const slot = SLOT[dominant ?? 'brand.primary'] ?? 0;
  const lead = colours[slot] ?? colours[0];
  if (lead === undefined || !HEX.test(lead)) return undefined;
  const accent = colours
    .filter((_c, i) => i !== slot)
    .slice(0, EXPERT_GUIDE.leadColour.accentLimit)
    .find((c) => HEX.test(c));
  return { lead, slot, ...(accent === undefined ? {} : { accent }) };
}
