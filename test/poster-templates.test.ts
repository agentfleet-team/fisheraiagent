import { tenantHit } from './tenant-words.js';
// Template library T0 (agentfleet-team/fisheraiagent#136): templates are
// versioned data read by one shared copy and image engine. These tests add a
// fixture template with no code change, render one PNG per template and
// format, and guard the picture box (text never on the product).
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { decodeRaster, renderPoster } from '../src/poster/compose.js';
import { approvedCopyHash, parseImageJobRequest } from '../src/poster/contract.js';
import { FORMATS } from '../src/poster/formats.js';
import { buildImagePrompt } from '../src/poster/imageprompt.js';
import {
  pictureFor,
  activeTemplates,
  defaultTemplateFor,
  loadTemplateDir,
  parseTemplate,
  TEMPLATES,
  type Box,
  type Template,
} from '../src/poster/templates.js';
import { industryRow, subjectFor } from '../src/poster/industries.js';
import { TEST_DRAFT, TEST_LOGO } from './poster-image-helpers.js';

const REAL_DIR = fileURLToPath(new URL('../templates/', import.meta.url));
const FIXTURE_DIR = fileURLToPath(new URL('./fixtures/templates/', import.meta.url));

// The shipped templates plus the fixture, loaded by the same loader.
function withFixture(): Record<string, Template> {
  const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
  try {
    cpSync(REAL_DIR, dir, { recursive: true });
    cpSync(FIXTURE_DIR, dir, { recursive: true });
    return loadTemplateDir(dir).templates;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const GREY = { r: 0x80, g: 0x90, b: 0xa0 };
const PICTURE = Buffer.from(
  new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="rgb(${GREY.r},${GREY.g},${GREY.b})"/></svg>`,
  )
    .render()
    .asPng(),
);

// Pixels inside a canvas-fraction box that differ from the plain picture:
// text, backing or logo ink. Zero means the box is untouched.
function inkIn(png: Buffer, box: Box): number {
  const out = decodeRaster(png, 'image/png');
  let ink = 0;
  for (let y = Math.ceil(box[1] * out.height); y < Math.floor((box[1] + box[3]) * out.height); y++) {
    for (let x = Math.ceil(box[0] * out.width); x < Math.floor((box[0] + box[2]) * out.width); x++) {
      const i = (y * out.width + x) * 4;
      if (
        Math.abs((out.pixels[i] ?? 0) - GREY.r) > 2 ||
        Math.abs((out.pixels[i + 1] ?? 0) - GREY.g) > 2 ||
        Math.abs((out.pixels[i + 2] ?? 0) - GREY.b) > 2
      )
        ink += 1;
    }
  }
  return ink;
}

const VALUES = { date: '12 月 20 日 18:30', place: '三樓會議室' };

function render(t: Template, formatId: string, over: Record<string, unknown> = {}) {
  const format = FORMATS[formatId];
  assert.ok(format, formatId);
  return renderPoster({ picture: { data: PICTURE, mime_type: 'image/png' }, copy: TEST_DRAFT, values: VALUES, text_mode: 'compose', format, template: t, ...over });
}

test('adding a template is a data change only: the fixture file renders with no code change', () => {
  const all = withFixture();
  const fixture = all['fixture-notice-date-place'];
  assert.ok(fixture);
  assert.equal(TEMPLATES['fixture-notice-date-place'], undefined, 'the fixture is not in the shipped folder');
  const poster = render(fixture, 'ig-4x5');
  assert.deepEqual([poster.width, poster.height], [1080, 1350]);
  assert.deepEqual(poster.gaps, []);
  assert.equal(defaultTemplateFor('notice', all).id, 'fixture-notice-date-place');
});

test('render regression: every template and format keeps its text off the product box and inside its limits', () => {
  const all = Object.values(withFixture());
  assert.ok(all.length >= 3);
  for (const t of all) {
    for (const formatId of Object.keys(t.formats)) {
      const zones = t.formats[formatId];
      assert.ok(zones);
      const picture = zones.zones.find((z) => z.kind === 'picture');
      assert.ok(picture);
      const poster = render(t, formatId);
      assert.deepEqual([poster.width, poster.height], [FORMATS[formatId]?.canvas.width, FORMATS[formatId]?.canvas.height]);
      // A treated picture (template 1.4 Story: blurred, dimmed, no backing) is
      // changed on purpose; its own test pins the treatment and the clear bands.
      const treated = zones.treatment !== undefined;
      // The product area holds no text, backing or fade.
      // A treated picture is dimmed, so its product area differs from the grey fixture.
      assert.equal(inkIn(poster.png, picture.box) === 0, !treated, `${t.id} ${formatId}: ink on the product area (treated ${treated})`);
      // Geometry: each text zone is outside the picture box or on its backing.
      for (const z of zones.zones) {
        if (z.kind !== 'text') continue;
        const apart = z.box[1] >= picture.box[1] + picture.box[3] || z.box[1] + z.box[3] <= picture.box[1] || z.box[0] >= picture.box[0] + picture.box[2] || z.box[0] + z.box[2] <= picture.box[0];
        assert.ok(apart || z.backing !== null, `${t.id} ${formatId} ${z.id}`);
      }
      // Normal copy fits every zone's limits: nothing flagged as cut or too long.
      assert.deepEqual(poster.flags.filter((f) => !f.startsWith('too_many:')), [], `${t.id} ${formatId}`);
      // The text really is drawn (the band has ink).
      const band = treated ? { box: zones.zones.find((z) => z.kind === 'text')?.box ?? picture.box } : Object.values(zones.backings)[0];
      assert.ok(band && inkIn(poster.png, band.box) > 1000, `${t.id} ${formatId}: band is empty`);
    }
  }
});

test('render regression negative control: the ink check fails when the box covers the band', () => {
  const t = TEMPLATES['full-bleed-bottom-band'];
  assert.ok(t);
  const poster = render(t, 'ig-4x5');
  const band = t.formats['ig-4x5']?.backings.band;
  assert.ok(band);
  assert.ok(inkIn(poster.png, band.box) > 0, 'a seeded box over the band must report ink');
});

test('limits: over-long copy is fitted or cut and flagged, never drawn outside its zone', () => {
  const t = TEMPLATES['full-bleed-bottom-band'];
  assert.ok(t);
  const long = '很長的標題'.repeat(30);
  const copy = { ...TEST_DRAFT, headline: long, sub: long, cta: long, selling_points: [long, long, long, long, long] };
  for (const formatId of Object.keys(t.formats)) {
    const poster = render(t, formatId, { copy });
    assert.ok(poster.flags.includes('too_long:headline'), formatId);
    assert.ok(poster.flags.includes('cut:headline'), formatId);
    assert.ok(poster.flags.includes('too_many:points'), formatId);
    const picture = t.formats[formatId]?.zones.find((z) => z.kind === 'picture');
    assert.ok(picture);
    assert.equal(inkIn(poster.png, picture.box), 0, `${formatId}: overflow reached the product area`);
    const band = t.formats[formatId]?.backings.band;
    assert.ok(band);
    // Nothing is drawn below the canvas or above the band's fade: the strip between the picture box and the fade is clean.
    const gap: Box = [0, picture.box[1] + picture.box[3], 1, band.box[1] - band.feather - picture.box[1] - picture.box[3] - 0.002];
    assert.equal(inkIn(poster.png, gap), 0, `${formatId}: ink above the band`);
  }
});

test('missing tenant data keeps the zone reserved empty and lists the gap; the template stays', () => {
  const fixture = withFixture()['fixture-notice-date-place'];
  assert.ok(fixture);
  const full = render(fixture, 'ig-4x5');
  const noPlace = render(fixture, 'ig-4x5', { values: { date: VALUES.date } });
  assert.deepEqual(noPlace.gaps, ['place']);
  const zone = fixture.formats['ig-4x5']?.zones.find((z) => z.id === 'where');
  assert.ok(zone);
  assert.ok(inkIn(full.png, zone.box) > 100, 'the zone has text when data is present');
  // Only the backing shows in the empty zone: no glyph pixels (light) inside it.
  const out = decodeRaster(noPlace.png, 'image/png');
  let light = 0;
  for (let y = Math.ceil(zone.box[1] * out.height); y < Math.floor((zone.box[1] + zone.box[3]) * out.height); y++) {
    for (let x = Math.ceil(zone.box[0] * out.width); x < Math.floor((zone.box[0] + zone.box[2]) * out.width); x++) {
      if ((out.pixels[(y * out.width + x) * 4] ?? 0) > 200) light += 1;
    }
  }
  assert.equal(light, 0);
  // A missing logo is listed too, and a given logo is not.
  assert.ok(render(TEMPLATES['hero-top-band'] as Template, 'ig-4x5').gaps.includes('logo'));
  assert.ok(!render(TEMPLATES['hero-top-band'] as Template, 'ig-4x5', { logo: { data: TEST_LOGO, mime_type: 'image/png' } }).gaps.includes('logo'));
});

test('picture prompt: each template states its subject, frame share, position and empty area, in every format', () => {
  const request = parseImageJobRequest({ copy: TEST_DRAFT, approved_hash: approvedCopyHash(TEST_DRAFT), brand_text: '', provider: 'gemini', brand_profile: { industry: 'food' } });
  assert.ok(request);
  const prompts = new Set<string>();
  for (const t of Object.values(withFixture())) {
    for (const formatId of Object.keys(t.formats)) {
      const prompt = buildImagePrompt({ request, provider: 'openai', format: FORMATS[formatId] as never, template: t, textMode: 'compose', hasPrevious: false, photoCount: 0 });
      const p = pictureFor(t, formatId);
      assert.ok(prompt.includes(subjectFor(industryRow('food'), t.id)));
      assert.ok(prompt.includes(`${Math.round(p.frame_share * 100)} percent of the frame height, placed in the ${p.position} part`));
      assert.ok(prompt.includes(`The ${p.empty_area.position} ${Math.round(p.empty_area.share * 100)} percent of the frame is an empty`));
      assert.ok(prompt.includes('No extra text, no watermark, no logo, no QR code'));
      prompts.add(prompt.split('\n').filter((l) => l.startsWith('Composition') || l.startsWith('Text area')).join('|'));
    }
  }
  assert.ok(prompts.size >= 3, 'templates give different composition wording');
});

const SAMPLE_WORDS = /hotpot|火鍋|麻辣|牛肉|burger|pizza|latte|coffee|tea\b/i;

test('templates hold no sample product names or client brand content', () => {
  const files = [...readdirSync(REAL_DIR).map((f) => join(REAL_DIR, f)), ...readdirSync(FIXTURE_DIR).map((f) => join(FIXTURE_DIR, f))];
  assert.ok(files.length >= 3);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!SAMPLE_WORDS.test(text), f);
    assert.equal(tenantHit(text), undefined, f);
  }
  // The check must be able to fail: a seeded sample name is caught.
  assert.ok(SAMPLE_WORDS.test('{"subject":"a bowl of Hotpot"}'));
});

test('the loader refuses a template that breaks its own promises', () => {
  const base = (): any => structuredClone(TEMPLATES['full-bleed-bottom-band']);
  assert.ok(parseTemplate(base()));
  const cases: [string, (t: any) => void, RegExp][] = [
    ['text on the product', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'headline').box = [0.1, 0.2, 0.8, 0.1]), /overlaps the picture box|outside the empty area/],
    ['backing over the product', (t) => (t.formats['ig-4x5'].backings.band.box = [0, 0.3, 1, 0.7]), /paints over the picture box/],
    ['undeclared variable', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'sub').var = 'price'), /undeclared variable/],
    ['unknown format', (t) => (t.formats['a3-poster'] = t.formats['ig-4x5']), /unknown format/],
    ['picture sample text allowed', (t) => (t.picture.text_in_picture = true), /./],
    ['text not on a backing', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'sub').backing = null), /names no backing/],
    ['no picture zone', (t) => (t.formats['ig-4x5'].zones = t.formats['ig-4x5'].zones.filter((z: any) => z.kind !== 'picture')), /exactly one picture zone/],
    ['min above size', (t) => (t.formats['ig-4x5'].zones.find((z: any) => z.id === 'sub').min_pt = 99), /min_pt is above size_pt/],
    ['extra key', (t) => (t.client_brand = 'x'), /./],
  ];
  for (const [name, mutate, message] of cases) {
    const t = base();
    mutate(t);
    assert.throws(() => parseTemplate(t), message, name);
  }
});

test('the loader refuses a wrong file name and two defaults for one purpose', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tpl-'));
  try {
    cpSync(REAL_DIR, dir, { recursive: true });
    const other = JSON.parse(readFileSync(join(REAL_DIR, 'hero-top-band.json'), 'utf8'));
    writeFileSync(join(dir, 'wrong-name.json'), JSON.stringify(other));
    assert.throws(() => loadTemplateDir(dir), /file name must equal/);
    rmSync(join(dir, 'wrong-name.json'));
    other.default_for_purpose = true;
    writeFileSync(join(dir, 'hero-top-band.json'), JSON.stringify(other));
    assert.throws(() => loadTemplateDir(dir), /both the default for purpose conversion/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the active templates carry all five formats; the two required slots exist and the default for conversion is the legacy layout', () => {
  const ids = activeTemplates().map((t) => t.id);
  for (const required of ['full-bleed-bottom-band', 'hero-top-band']) assert.ok(ids.includes(required), required);
  for (const id of ['full-bleed-bottom-band', 'hero-top-band'])
    assert.deepEqual(Object.keys(TEMPLATES[id]?.formats ?? {}).sort(), ['gbp-square', 'ig-4x5', 'line-landscape', 'square-1x1', 'story-9x16']);
  for (const t of activeTemplates()) assert.ok(Object.keys(t.formats).length >= 1, t.id);
  assert.equal(defaultTemplateFor('conversion').id, 'full-bleed-bottom-band');
});

test('headline: the widest Latin glyphs at the zone limit paint inside the box in every template and format', () => {
  for (const t of Object.values(withFixture())) {
    for (const [formatId, spec] of Object.entries(t.formats)) {
      const z = spec.zones.find((x) => x.kind === 'text' && x.id === 'headline');
      if (z === undefined || z.kind !== 'text') continue;
      const wide = decodeRaster(render(t, formatId, { copy: { ...TEST_DRAFT, headline: 'W'.repeat(z.max_chars) } }).png, 'image/png');
      const base = decodeRaster(render(t, formatId, { copy: { ...TEST_DRAFT, headline: 'W' } }).png, 'image/png');
      const right = Math.ceil((z.box[0] + z.box[2]) * wide.width);
      let spill = 0;
      for (let y = 0; y < wide.height; y += 1) {
        for (let x = right; x < wide.width; x += 1) {
          const i = (y * wide.width + x) * 4;
          if (wide.pixels[i] !== base.pixels[i]) spill += 1;
        }
      }
      assert.equal(spill, 0, `${t.id} ${formatId}: headline pixels past the right edge`);
    }
  }
});

test('optional field: the selected template decides whether the image job may omit it', () => {
  const fixture = withFixture()['fixture-notice-date-place'];
  assert.ok(fixture?.optional_fields.includes('sub'));
  const saved = { ...TEMPLATES };
  (TEMPLATES as Record<string, Template>)['fixture-notice-date-place'] = fixture;
  try {
    const { sub: _sub, ...noSub } = TEST_DRAFT;
    const parse = (template: string, copy: object) =>
      parseImageJobRequest({ template, copy, approved_hash: approvedCopyHash(copy as typeof TEST_DRAFT), provider: 'gemini', brand_text: '' });
    assert.ok(parse('fixture-notice-date-place', TEST_DRAFT));
    for (const copy of [noSub, { ...TEST_DRAFT, sub: '' }]) {
      const request = parse('fixture-notice-date-place', copy);
      assert.ok(request, 'optional sub may be absent or empty');
      assert.equal(request.copy.sub, '');
      const poster = render(fixture, 'ig-4x5', { copy: request.copy });
      assert.deepEqual(poster.gaps, ['sub']);
    }
    // Required fields and the other templates are unchanged.
    assert.equal(parse('full-bleed-bottom-band', noSub), undefined);
    assert.equal(parse('fixture-notice-date-place', { ...noSub, headline: '' }), undefined);
    assert.equal(parseImageJobRequest({ template: 'fixture-notice-date-place', copy: noSub, approved_hash: 'f'.repeat(64), provider: 'gemini', brand_text: '' })?.copy.sub, '');
  } finally {
    for (const k of Object.keys(TEMPLATES)) delete (TEMPLATES as Record<string, Template>)[k];
    Object.assign(TEMPLATES, saved);
  }
});
