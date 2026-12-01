import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { checkDraft } from '../src/poster/check.js';
import { decodeRaster, renderPoster } from '../src/poster/compose.js';
import { FORMATS } from '../src/poster/formats.js';
import { joinReplyParts, replyProblems, type ReplyCheckInput, type ReplyParts } from '../src/poster/guide/replycheck.js';
import { memberWords } from '../src/poster/guide/replystyle.js';
import { rivalNamedIn } from '../src/poster/guide/procedures.js';
import { MIN_QR_WIDTH, TEMPLATES } from '../src/poster/templates.js';
import { TEST_LOGO } from './poster-image-helpers.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const SOURCES = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, givenPurpose: GOLDEN.purpose };
const POSITION = {
  category: 'smoked tea tin',
  compared: 'supermarket tea bags',
  alternatives: ['Corner Mart', 'Big Leaf'],
  word: 'smoky',
};
const draftWith = (patch: Record<string, unknown>): string =>
  JSON.stringify({ ...GOLDEN.model_output, versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)] });

test('lock: a seeded rival name is caught; a fact contrast on recorded copy passes', () => {
  assert.deepEqual(rivalNamedIn('Better than Corner Mart tea', POSITION), ['Corner Mart']);
  const named = checkDraft(draftWith({ sub: 'Smoked tea, unlike supermarket tea bags' }), { ...SOURCES, position: POSITION });
  assert.equal(!named.ok && named.kind, 'unsupported');
  const clean = checkDraft(draftWith({ sub: 'Smoked tea with orange peel, in a tin you can refill' }), { ...SOURCES, position: POSITION });
  assert.doesNotMatch(!clean.ok ? clean.problems.join('\n') : '', /rival/);
});

function darkSymbolWidth(pngBuf: Buffer): number {
  const out = decodeRaster(pngBuf, 'image/png');
  let x0 = out.width;
  let x1 = 0;
  for (let y = 0; y < out.height; y += 1) {
    for (let x = 0; x < out.width; x += 1) {
      const i = (y * out.width + x) * 4;
      if ((out.pixels[i] ?? 255) < 60 && (out.pixels[i + 1] ?? 255) < 60 && (out.pixels[i + 2] ?? 255) < 60) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
  }
  return x1 - x0 + 1;
}

test('lock: a seeded undersize QR is caught; template 1.4 on ig-4x5 stays at least 0.22 of width', async () => {
  const format = FORMATS['ig-4x5'];
  assert.ok(format);
  const min = Math.ceil(MIN_QR_WIDTH * format.canvas.width);
  const smallPng = Buffer.from(
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${format.canvas.width}" height="${format.canvas.height}">` +
        `<rect width="${format.canvas.width}" height="${format.canvas.height}" fill="#ffffff"/>` +
        `<rect x="40" y="40" width="80" height="80" fill="#000000"/>` +
        '</svg>',
    )
      .render()
      .asPng(),
  );
  const seeded = darkSymbolWidth(smallPng);
  assert.ok(seeded < min, `the seed must sit under the lock (${seeded} < ${min})`);

  const template = TEMPLATES['split-panel-join-qr'];
  assert.ok(template);
  const poster = renderPoster({
    picture: {
      data: Buffer.from(
        new Resvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#c8ad8c"/></svg>',
        )
          .render()
          .asPng(),
      ),
      mime_type: 'image/png',
    },
    copy: { headline: '加入我們的頻道', sub: '', body: '', selling_points: ['新品先知道', '會員專屬優惠', '生日小禮'], cta: '掃碼加入' },
    logo: { data: TEST_LOGO, mime_type: 'image/png' },
    join_link: 'https://line.me/R/ti/p/@example-shop',
    values: { shop_name: '招牌小館' },
    text_mode: 'compose',
    format,
    template,
    colours: ['#b5452f', '#e8b04a'],
  });
  const qr = template.formats['ig-4x5']?.zones.find((z) => z.id === 'qr');
  assert.ok(qr);
  const out = decodeRaster(poster.png, 'image/png');
  const rx0 = Math.ceil(qr.box[0] * out.width);
  const rx1 = Math.floor((qr.box[0] + qr.box[2]) * out.width);
  const ry0 = Math.ceil(qr.box[1] * out.height);
  const ry1 = Math.floor((qr.box[1] + qr.box[3]) * out.height);
  let x0 = rx1;
  let x1 = rx0;
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const i = (y * out.width + x) * 4;
      if ((out.pixels[i] ?? 255) < 60 && (out.pixels[i + 1] ?? 255) < 60 && (out.pixels[i + 2] ?? 255) < 60) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
  }
  const symW = x1 - x0 + 1;
  assert.ok(symW >= min, `template 1.4 symbol is ${symW} px of ${format.canvas.width}`);
});

test('lock: a seeded reversed reply field order is caught; recorded four-part order passes', () => {
  const parts: ReplyParts = {
    reflect: 'You asked for the winter tin of Tidewater Tea, and the smoked black tea tin is clearly the hero of your story.',
    insight: 'The regulars have a reason to pause because the first cup is a quiet moment before work and the rest of the day can wait.',
    action: 'I changed the headline to open with the quiet first cup and placed the brand underneath in a smaller line.',
    next: 'Would you like me to try a shorter headline?',
  };
  const input: ReplyCheckInput = {
    locale: 'en',
    words: memberWords(GOLDEN.brief, { name: 'Tidewater Tea', products: [{ name: 'smoked black tea tin', contents: ['12 tea bags'] }] }),
    profile: { name: 'Tidewater Tea' },
    memberSource: `${GOLDEN.brief}\n${GOLDEN.brand_text}`,
    versionText: '',
  };
  const ordered = joinReplyParts(parts, 'en');
  const reversed = [parts.reflect, parts.action, parts.insight, parts.next].join(' ');
  assert.deepEqual(
    replyProblems(reversed, input).map((p) => p.id),
    ['shape'],
  );
  assert.deepEqual(
    replyProblems(ordered, input).map((p) => p.id),
    [],
  );
});
