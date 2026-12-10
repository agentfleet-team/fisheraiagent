import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKING, contrastRatio, CTA_FILL, CTA_INK, paintOf, posterSvg, TEXT_FILL } from '../src/poster/compose.js';
import { getFormat } from '../src/poster/formats.js';
import { selectLeadColours } from '../src/poster/leadcolour.js';
import { activeTemplates } from '../src/poster/templates.js';
import { hueGap, isAchromatic, isMemberSafe, nearestAfDistance, AF_SET } from './af-colours.js';
import { TEST_DRAFT, TEST_PICTURE } from './poster-image-helpers.js';

// Member posters keep the member brand and never use AgentFleet colours
// (agentfleet-team/fisheraiagent#307). Every test asserts unconditionally.
const OLD_FILLS = ['#0b1d35', '#f5efe3', '#ee886f'];
const CHROMATIC: Readonly<Record<string, string[]>> = {
  'red and white': ['#cc2222', '#ffffff'],
  pastel: ['#f4c2d7', '#c2e3f4', '#fff3c2'],
  'single colour': ['#2a6f97'],
  yellow: ['#ffd400'],
  'three colours': ['#336699', '#cc9944', '#44cc99'],
};
const GREY: Readonly<Record<string, string[]>> = { white: ['#ffffff'], black: ['#000000'] };
const NONE: Readonly<Record<string, string[] | undefined>> = { 'colours absent': undefined, 'empty list': [] };
const templates = activeTemplates();
const format = getFormat('ig-4x5');

const svgFor = (template: (typeof templates)[number], colours: string[] | undefined): string => {
  assert.ok(format);
  return posterSvg({
    picture: { data: TEST_PICTURE, mime_type: 'image/png' },
    copy: TEST_DRAFT,
    overlay: ['Open 10:00-21:00'],
    text_mode: 'compose',
    format,
    template,
    ...(colours === undefined ? {} : { colours }),
  });
};
const fills = (svg: string): string[] => [...svg.matchAll(/(?:fill|stop-color)="(#[\da-f]{6})"/gi)].map(hit => hit[1]!.toLowerCase());
const textFills = (svg: string): string[] => [...svg.matchAll(/<text\b[^>]*\sfill="(#[\da-f]{6})"/gi)].map(hit => hit[1]!.toLowerCase());
const paintFor = (template: (typeof templates)[number], colours: string[] | undefined) =>
  paintOf({ template, ...(colours === undefined ? {} : { colours }) } as Parameters<typeof paintOf>[0]);

test('the template set is not empty and the guards can fail', () => {
  assert.ok(templates.length >= 3);
  // Seeded values: the AgentFleet check must reject each old literal and accept a member colour.
  for (const old of OLD_FILLS) assert.equal(isMemberSafe(old), false, `${old} is in the AgentFleet set`);
  assert.equal(isMemberSafe('#7a2e4d'), true);
  assert.equal(isMemberSafe('#808080'), true);
  assert.ok(AF_SET.length > 20);
  // Near values are caught too: a near-ink of the old ivory is not exact.
  assert.equal(isMemberSafe('#f4eee2'), false);
});

test('neutral paint constants are achromatic and never an old AgentFleet colour', () => {
  for (const [name, value] of Object.entries({ BACKING, TEXT_FILL, CTA_FILL, CTA_INK })) {
    assert.ok(isAchromatic(value), `${name} ${value} is achromatic`);
    assert.ok(!OLD_FILLS.includes(value), `${name} ${value} is an old AgentFleet fill`);
  }
  assert.ok(BACKING >= '#1c1c1c', 'the neutral backing is #1c1c1c or lighter');
  assert.notEqual(BACKING, '#111111');
  assert.notEqual(BACKING, '#000000');
});

for (const template of templates) {
  for (const [name, colours] of Object.entries(CHROMATIC)) {
    test(`A1 ${template.id} / ${name}: surfaces keep the lead hue, text and chip text read at 4.5:1`, () => {
      const paint = paintFor(template, colours);
      const picked = selectLeadColours(colours, template.picture.dominant);
      assert.ok(picked);
      assert.ok(hueGap(paint.backing, picked.lead) <= 3, `backing ${paint.backing} hue vs lead ${picked.lead}`);
      assert.ok(hueGap(paint.panel, picked.lead) <= 3, `panel ${paint.panel} hue vs lead ${picked.lead}`);
      assert.ok(contrastRatio(paint.text, paint.backing) >= 4.5, `text on backing ${paint.backing}`);
      assert.ok(contrastRatio(paint.text, paint.panel) >= 4.5, `text on panel ${paint.panel}`);
    });
  }

  for (const [name, colours] of Object.entries(GREY)) {
    test(`A1 ${template.id} / ${name}: grey leads keep readable text and a grey backing`, () => {
      const paint = paintFor(template, colours);
      assert.ok(isAchromatic(paint.backing), `backing ${paint.backing}`);
      assert.ok(isAchromatic(paint.panel), `panel ${paint.panel}`);
      assert.ok(contrastRatio(paint.text, paint.backing) >= 4.5);
      assert.ok(contrastRatio(paint.text, paint.panel) >= 4.5);
    });
  }

  for (const [name, colours] of Object.entries(NONE)) {
    test(`A2 ${template.id} / ${name}: every fill and stop-color is achromatic and none is an old AgentFleet fill`, () => {
      const paint = paintFor(template, colours);
      assert.deepEqual(paint, { backing: BACKING, panel: BACKING, text: TEXT_FILL });
      const found = fills(svgFor(template, colours));
      assert.ok(found.length > 0, 'the poster carries fills');
      for (const hex of found) {
        assert.ok(isAchromatic(hex), `${template.id}: fill ${hex} is not achromatic`);
        assert.ok(!OLD_FILLS.includes(hex), `${template.id}: old fill ${hex}`);
      }
      assert.ok(found.includes(BACKING), `${template.id}: the neutral backing ${BACKING} is drawn`);
      assert.ok(contrastRatio(paint.text, paint.backing) >= 4.5);
    });
  }

  const all: Record<string, string[] | undefined> = { ...CHROMATIC, ...GREY, ...NONE };
  for (const [name, colours] of Object.entries(all)) {
    test(`A3 ${template.id} / ${name}: every text fill is achromatic or outside the AgentFleet set`, () => {
      const found = textFills(svgFor(template, colours));
      assert.ok(found.length > 0, 'the poster carries text');
      for (const hex of found) {
        assert.ok(isMemberSafe(hex), `${template.id}: text fill ${hex} is ${nearestAfDistance(hex).toFixed(1)} from an AgentFleet colour`);
      }
    });
  }
}

// The CTA chip edge reads 3:1 against the surface its zone sits on (WCAG
// 1.4.11), and the neutral ink reads 4.5:1 on the chip (WCAG 1.4.3). Every
// template x format x chip zone x palette: the chip fill is read from the
// poster, the surface is the zone's backing paint (lead tone -> panel, else
// backing). Each failure names the template, format and palette.
// agentfleet-team/fisheraiagent#311.
const CHIP_PALETTES: Readonly<Record<string, string[] | undefined>> = {
  ...CHROMATIC,
  ...GREY,
  ...NONE,
  'white and blue': ['#ffffff', '#0000ff'],
  'magenta and blue': ['#ff00ff', '#0000ff'],
};
// A chip is the only rect with a corner radius; its y is the zone's top edge.
const chipFillAt = (svg: string, y: number): string | undefined => {
  const top = Math.round(y * 100) / 100;
  const hit = [...svg.matchAll(/<rect\b[^>]*\sy="([\d.]+)"[^>]*\srx="[\d.]+"[^>]*\sfill="(#[\da-f]{6})"/gi)].find(m => Number(m[1]) === top);
  return hit?.[2]?.toLowerCase();
};

for (const template of templates) {
  for (const formatId of Object.keys(template.formats)) {
    const format = getFormat(formatId);
    assert.ok(format, `${template.id}: format ${formatId} is registered`);
    const zones = template.formats[formatId];
    assert.ok(zones !== undefined);
    const chipZones = zones.zones.filter(zone => zone.kind === 'text' && zone.style === 'chip');
    if (chipZones.length === 0) continue;
    for (const [palette, colours] of Object.entries(CHIP_PALETTES)) {
      test(`A1/A2 ${template.id} ${formatId} / ${palette}: chip edge reads 3:1 on its surface, ink reads 4.5:1 on the chip`, () => {
        const svg = posterSvg({
          picture: { data: TEST_PICTURE, mime_type: 'image/png' },
          copy: TEST_DRAFT,
          overlay: ['Open 10:00-21:00'],
          text_mode: 'compose',
          format,
          template,
          ...(colours === undefined ? {} : { colours }),
        });
        const paint = paintFor(template, colours);
        for (const zone of chipZones) {
          const named = zone.backing === null ? undefined : zones.backings[zone.backing];
          const surface = named?.tone === 'lead' ? paint.panel : paint.backing;
          const fill = chipFillAt(svg, zone.box[1] * format.canvas.height);
          assert.ok(fill, `${template.id} / ${formatId} / ${palette}: chip ${zone.id} is drawn`);
          const edge = contrastRatio(fill, surface);
          assert.ok(edge >= 3, `${template.id} / ${formatId} / ${palette}: chip ${fill} on ${surface} is ${edge.toFixed(2)}:1 (zone ${zone.id})`);
          const inks = ctaInks(svg);
          assert.ok(inks.length > 0, `${template.id} / ${formatId} / ${palette}: the CTA text is drawn`);
          for (const ink of inks) {
            const reads = contrastRatio(ink, fill);
            assert.ok(reads >= 4.5, `${template.id} / ${formatId} / ${palette}: ink ${ink} on chip ${fill} is ${reads.toFixed(2)}:1 (zone ${zone.id})`);
          }
        }
      });
    }
  }
}

// Every text ink is achromatic, including the CTA chip text. The red/white
// fixture must reach a CTA-bearing template, so the check cannot pass vacuously.
const CTA_TEXT = /<text\b[^>]*\sfill="(#[\da-f]{6})"[^>]*>([^<]*)<\/text>/gi;
const ctaInks = (svg: string): string[] => [...svg.matchAll(CTA_TEXT)].filter(hit => hit[2] === TEST_DRAFT.cta).map(hit => hit[1]!.toLowerCase());

test('CTA text uses achromatic ink with readable contrast for each active template', () => {
  const everyColours = { ...CHROMATIC, ...GREY, ...NONE };
  for (const template of templates) {
    for (const [name, colours] of Object.entries(everyColours)) {
      const svg = svgFor(template, colours);
      for (const hex of textFills(svg)) {
        assert.ok(isAchromatic(hex), `${template.id} / ${name}: text fill ${hex} is not achromatic`);
      }
    }
    const redWhite = ctaInks(svgFor(template, CHROMATIC['red and white']));
    for (const hex of redWhite) assert.ok(isAchromatic(hex), `${template.id} / red and white: CTA ink ${hex} is not achromatic`);
  }
  const ctaTemplates = templates.filter(template => ctaInks(svgFor(template, CHROMATIC['red and white'])).length > 0);
  assert.ok(ctaTemplates.length > 0, 'a CTA-bearing template emits CTA text for the red and white fixture');
});
