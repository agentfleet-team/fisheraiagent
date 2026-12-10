import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { BACKING, CTA_FILL, TEXT_FILL } from '../src/poster/compose.js';
import { NOT_INVITED_HTML } from '../src/poster/service.js';
import { isAchromatic, isMemberSafe } from './af-colours.js';

const root = join(import.meta.dirname, '..');
const web = join(root, 'web-poster');
// Unchanged recognizer from allen-ai-os PR 2447: comments are scanned too.
const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\s*\(/gi;
const vendor = 'brand/vendor/';
const read = (path: string) => readFileSync(join(web, path), 'utf8');

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
}

function findings(path: string, source: string): string[] {
  return source.split('\n').flatMap((line, index) => {
    const hits = [...line.matchAll(literal)];
    // These three exceptions own only one specific declaration or meta element.
    // Dated 2026-12-10: theme-color is checked against the token below; error
    // ground and scrim await wwplus/agentfleet issue 6.
    const exception = (path === 'index.html' && /^\s*<meta name="theme-color" content="#[\da-f]{6}">\s*(?:<!--.*-->)?\s*$/i.test(line))
      || (path === 'styles.css' && /^\s*--error-ground: #2f3c55;\s*(?:\/\*.*\*\/)?\s*$/.test(line))
      || (path === 'styles.css' && /^#drawer-backdrop \{ position: fixed; inset: 0; background: rgb\(0 0 0 \/ 0\.5\); \/\* Exception 2026-12-10: wwplus\/agentfleet#6, pending scrim token\. \*\/ \}\s*$/.test(line));
    const colors = exception && hits.length === 1 ? [] : hits.map(hit => `web-poster/${path}:${index + 1}: forbidden color literal ${hit[0]}`);
    const comm = [...line.matchAll(/--af-comm-/g)].map(() => `web-poster/${path}:${index + 1}: forbidden comm token`);
    return [...colors, ...comm];
  });
}

test('color guard catches seeded syntax and reports file and line before scanning clean sources', () => {
  for (const seed of ['#ee886f', '#fff', 'rgb(1,2,3)', 'rgba(1,2,3,1)', 'hsl(1 2% 3%)', 'hsla(1,2%,3%,1)', 'oklch(0.5 0.1 150)', 'var(--af-comm-brand)']) {
    assert.match(findings('styles.css', `\n.seed { color: ${seed}; }`).join('\n'), /web-poster\/styles\.css:2: forbidden/);
  }
  assert.match(findings('styles.css', '--error-ground: #2f3c55; color: #fff;').join('\n'), /forbidden color/);
});

test('site sources contain no unowned colors or comm tokens', () => {
  const failures = files(web).flatMap(file => {
    const path = relative(web, file).split('\\').join('/');
    if (path.startsWith(vendor)) return [];
    const source = readFileSync(file, 'utf8');
    if (path === 'member-palette.js') {
      return source.split('\n').flatMap((line, index) => [...line.matchAll(/--af-comm-/g)].map(() => `web-poster/${path}:${index + 1}: forbidden comm token`));
    }
    return findings(path, source);
  });
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('the not-invited page holds no colour literal and no comm token', () => {
  assert.match(findings('x', `\n<p style="color:#333">`).join('\n'), /forbidden color literal #333/);
  const failures = findings('x', NOT_INVITED_HTML).map(failure => failure.replace('web-poster/x:', 'service.ts:NOT_INVITED_HTML:'));
  assert.deepEqual(failures, [], failures.join('\n'));
  assert.ok(!NOT_INVITED_HTML.includes('--af-comm-'));
});

test('member palette owns exactly five member-brand literals, none an AgentFleet colour', () => {
  const colors = [...read('member-palette.js').matchAll(literal)].map(hit => hit[0].toLowerCase());
  assert.equal(colors.length, 5, 'web-poster/member-palette.js: expected exactly 5 member color literals');
  for (const color of colors) assert.ok(isMemberSafe(color), `web-poster/member-palette.js: ${color} is an AgentFleet colour`);
  const defaultColour = /defaultColour:\s*"(#[\da-f]{6})"/i.exec(read('member-palette.js'));
  assert.ok(defaultColour, 'web-poster/member-palette.js: defaultColour literal');
  assert.notEqual(defaultColour[1]!.toLowerCase(), '#0b2d50');
  assert.ok(!isAchromatic(defaultColour[1]!), 'the default member colour is a colour, not a grey');
});

test('member palette preview fills match the compose neutrals', () => {
  const source = read('member-palette.js');
  assert.match(source, new RegExp(`backing:\\s*"${BACKING}"`));
  assert.match(source, new RegExp(`text:\\s*"${TEXT_FILL}"`));
  assert.match(source, new RegExp(`accent:\\s*"${CTA_FILL}"`));
});

test('the AgentFleet check rejects seeded old literals', () => {
  for (const seed of ['#0b2d50', '#0b1d35', '#f5efe3', '#ee886f', '#e8c07a']) assert.equal(isMemberSafe(seed), false, seed);
});

test('theme-color equals the vendored web background token', () => {
  const theme = [...read('index.html').matchAll(/<meta name="theme-color" content="([^"]+)">/g)];
  assert.equal(theme.length, 1, 'web-poster/index.html: expected one theme-color meta');
  const background = read('brand/vendor/tokens.css').match(/--af-web-bg:\s*([^;]+);/);
  assert.ok(background, 'vendored web background token must exist');
  assert.equal(theme[0]?.[1], background[1].trim(), 'web-poster/index.html: theme-color must equal --af-web-bg');
});

const assets = [
  { file: 'tokens.css', path: 'style-guide/tokens.css', sha256: '3a616b8dd8672912385abf61ee80195582ce16134f9dc8a1f5fc9bb8c484e7fb' },
  { file: 'agentfleet-mark-on-dark.svg', path: 'style-guide/logo/v2/agentfleet-mark-on-dark.svg', sha256: 'eeeb19f26ef0a00796db0a1dd5dc31fcc8ceb18af92a9e720d292e29060532f5' },
];

test('vendored asset bytes match the pinned upstream commit and release 2026.12.09.2', () => {
  const manifest: unknown = JSON.parse(read('brand/vendor/style-guide.json'));
  assert.deepEqual(manifest, {
    repo: 'wwplus/agentfleet',
    commit: '8c33147bba87387eac31d7dc3964c94e768dd925',
    release: '2026.12.09.2',
    files: assets,
  }, 'web-poster/brand/vendor/style-guide.json: pinned provenance');
  for (const asset of assets) {
    const bytes = readFileSync(join(web, vendor, asset.file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, `web-poster/${vendor}${asset.file}: pinned digest`);
  }
});

function luminance(hex: string): number {
  const channels = hex.slice(1).match(/../g);
  if (!channels || channels.length !== 3) throw new Error(`Invalid token color ${hex}`);
  const linear = channels.map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear.reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (values[1]! + 0.05) / (values[0]! + 0.05);
}

test('web text, control borders and indicators meet contrast thresholds', () => {
  const tokens = new Map([...read('brand/vendor/tokens.css').matchAll(/--af-web-([\w-]+):\s*(#[\da-f]{6});/gi)].map(hit => [hit[1], hit[2]]));
  const token = (name: string) => {
    const value = tokens.get(name);
    if (!value) throw new Error(`Missing web token ${name}`);
    return value;
  };
  for (const background of ['bg', 'panel']) {
    for (const foreground of ['text', 'text-muted', 'brand-text']) {
      assert.ok(contrast(token(foreground), token(background)) >= 4.5, `${foreground} on ${background}: text contrast >= 4.5`);
    }
    for (const foreground of ['border-strong', 'brand-text', 'focus-ring']) {
      assert.ok(contrast(token(foreground), token(background)) >= 3, `${foreground} on ${background}: indicator contrast >= 3`);
    }
  }
  assert.ok(contrast(token('on-brand-solid'), token('brand-solid')) >= 4.5, 'primary button label contrast >= 4.5');
});
