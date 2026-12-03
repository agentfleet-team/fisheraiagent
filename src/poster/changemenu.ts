import type { ImageJobRequest, ImageSuggestion } from './contract.js';
import { EXPERT_GUIDE, articleless, compositionsFor, fillInstruction, moodsFor } from './expertguide.js';
import { industryRow } from './industries.js';
import type { PhotoRole } from './imagecheck.js';
import { PICTURE_GUIDE } from './pictureguide.js';
import { pictureFor, type Template } from './templates.js';

// The post-delivery change menu (IM-17): exactly three numbered changes,
// each one variable, computed per poster from the variant matrix (angle /
// crop / prop tuples of section 2.24 — here the composition preset, the
// light and the mood); the member's free text sits beside them. Logo, QR and
// approved text are never offered — the model never changes them.

// The scene words a suggestion's preset instruction fills with — the hero
// and the supporting items the member's hierarchy names, generic wording
// otherwise. Kept small: the menu is code-side, not member prose.
function menuFills(request: ImageJobRequest, roles: readonly PhotoRole[]): Record<string, string> {
  const product = roles.find((r) => r.product !== undefined)?.product ?? 'the product';
  const hier = (request.brand_profile?.products ?? []).map((p) => p.hierarchy).find((h) => h !== undefined);
  const hero = hier?.hero ?? product;
  const secondary = hier?.secondary?.join(' and ') ?? 'the supporting items';
  return {
    product: articleless(product),
    hero,
    'the hero': hero,
    "the hero's": `${hero}'s`,
    item: 'the item',
    items: 'items the photos show',
    'supporting items': articleless(secondary),
    'secondary items': articleless(secondary),
    secondary: articleless(secondary),
    'context object': 'the context objects the photos name',
    material: "the product's material",
    detail: 'fine surface detail',
    'hand or utensil': 'hand',
    'at the product': 'at the product',
    set: 'set the photos show',
    setting: 'the setting the brief names',
    category: 'product',
    gathering: 'gathering',
    'ingredient/material': 'material',
  };
}

// The preset after the one the template uses; the menu offers a different
// composition, never the same one.
function nextPreset<T extends { id: string }>(list: readonly T[], current: string | undefined): T | undefined {
  const at = list.findIndex((p) => p.id === current);
  return list[(at + 1) % list.length];
}

// One variable — the light: the named direction flipped, or a softer version
// when the light names no side.
function lightVariant(light: string): string {
  const swapped = light
    .replace(/\bleft\b/g, '')
    .replace(/\bright\b/g, 'left')
    .replace(//g, 'right');
  return swapped === light ? `${light.replace(/\.*$/, '')}, softer and more diffused.` : swapped;
}

export function imageSuggestions(template: Template, formatId: string, request: ImageJobRequest, roles: readonly PhotoRole[]): ImageSuggestion[] {
  const pic = pictureFor(template, formatId);
  const fills = menuFills(request, roles);
  const row = industryRow(request.brand_profile?.industry);
  const compositions = compositionsFor(row);
  const moods = moodsFor(row);
  const moodId = row.mood_for_purpose[template.purpose] ?? 'MATERIAL_FOCUS';
  // The axes and their order come from the generated change-menu section
  // ({light, composition preset, mood}); each axis builds one suggestion in
  // the member's wording. Angle/crop map to the composition axis, prop to
  // the mood axis, when the section's fallback list is the one loaded.
  const builders: Record<string, () => ImageSuggestion | undefined> = {
    composition: () => {
      const preset = nextPreset(compositions, pic.composition);
      return preset === undefined ? undefined : { id: 'composition', comment: `Try another composition: ${fillInstruction(preset.instruction, fills)}` };
    },
    'composition preset': () => builders['composition'](),
    angle: () => builders['composition'](),
    crop: () => builders['composition'](),
    light: () => ({ id: 'light', comment: `Change the light: ${lightVariant(pic.light ?? PICTURE_GUIDE.realism.light_fallback)}` }),
    mood: () => {
      const preset = nextPreset(moods, moodId);
      return preset === undefined ? undefined : { id: 'mood', comment: `Try another mood: ${fillInstruction(preset.instruction, fills)}` };
    },
    prop: () => builders['mood'](),
  };
  const out: ImageSuggestion[] = [];
  for (const axis of EXPERT_GUIDE.menuAxes) {
    const suggestion = builders[axis]?.();
    if (suggestion !== undefined && !out.some((s) => s.id === suggestion.id)) out.push(suggestion);
  }
  return out.slice(0, 3);
}
