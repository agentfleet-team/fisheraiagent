// Setup guide (agentfleet-team/fisheraiagent#177): the checklist is one
// versioned data file; progress and the one next step come from code over the
// saved brand profile and the recent job log. The modules are the browser
// files themselves, loaded under node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

await import('../web-poster/brand-versions.js');
await import('../web-poster/setup-checklist.js');
await import('../web-poster/setup-guide.js');

interface Item {
  id: string;
  affects: string[];
  title: Record<string, string>;
  reason: Record<string, string>;
  how: Record<string, string[]>;
  keys?: string[];
}
interface Checklist {
  version: string;
  welcome: string[];
  items: Item[];
  later: { id: string; text: Record<string, string> }[];
  gates: { id: string; question: Record<string, string>; suggestion: Record<string, string> }[];
}
interface Photo {
  mime_type: string;
  data: string;
  product?: string;
  description?: string;
}
interface Wire {
  story?: string;
  products?: { name: string; contents: string[] }[];
  audience?: { name: string; cares?: string }[];
  position?: Record<string, unknown>;
  colours?: string[];
  logo?: Photo;
  photos?: Photo[];
}
interface Store {
  versions: unknown[];
}
interface Guide {
  version: string;
  welcome: boolean;
  total: number;
  done: number;
  items: { id: string; done: boolean }[];
  next: { id: string; product?: string } | null;
  gates: { id: string; question: Record<string, string>; answer: string | null; suggestion?: Record<string, string> }[] | null;
}
const g = globalThis as unknown as {
  SetupChecklist: Checklist;
  SetupGuide: { evaluate(store: Store, log: unknown[]): Guide };
  BrandVersions: {
    emptyStore(): Store;
    commit(store: Store, wire: Wire, now: number): number | null;
  };
};
const { SetupChecklist: CHECKLIST, SetupGuide: SG, BrandVersions: BV } = g;

const T0 = Date.UTC(2026, 10, 1);
const png = (n: number, extra: Partial<Photo> = {}): Photo => ({
  mime_type: 'image/png',
  data: Buffer.from(`setup-photo-${n}`).toString('base64'),
  ...extra,
});
const saved = (wire: Wire): Store => {
  const store = BV.emptyStore();
  BV.commit(store, wire, T0);
  return store;
};
const job = (kind: 'copy' | 'image', brief = 'A poster.') => ({ at: '2026-11-01T00:00:00Z', kind, brief });

test('the checklist is one data file with a version id and plain text in both languages', () => {
  assert.match(CHECKLIST.version, /^setup-checklist-v\d+$/);
  assert.equal(new Set(CHECKLIST.items.map((i) => i.id)).size, CHECKLIST.items.length);
  for (const item of CHECKLIST.items) {
    for (const lang of ['en', 'zh']) {
      assert.ok(item.title[lang], `${item.id} title ${lang}`);
      assert.ok(item.reason[lang], `${item.id} reason ${lang}`);
      assert.ok((item.how[lang] ?? []).length > 0, `${item.id} how ${lang}`);
    }
    assert.ok(item.affects.every((k) => k === 'copy' || k === 'image'));
  }
  assert.equal(CHECKLIST.welcome.length, 3);
  for (const id of CHECKLIST.welcome) assert.ok(CHECKLIST.items.some((i) => i.id === id));
});

test('no member-visible string holds a framework or engineering term', () => {
  const banned = /\b(AIDA|PAS|BAB|4Ps?|4U|CTA|LF8|Life Force|hook|funnel|prompt|schema|JSON|API|token|embedding|payload|framework|value[_ ]proposition|reference photo)\b|loved ones|生命原力/i;
  const visible: string[] = [];
  for (const item of CHECKLIST.items) {
    for (const lang of ['en', 'zh']) visible.push(item.title[lang] ?? '', item.reason[lang] ?? '', ...(item.how[lang] ?? []));
  }
  for (const l of CHECKLIST.later) visible.push(l.text.en ?? '', l.text.zh ?? '');
  // The guide and welcome strings in the page, English and Chinese.
  const app = readFileSync(new URL('../web-poster/app.js', import.meta.url), 'utf8');
  for (const m of app.matchAll(/^\s+(?:guide|welcome)\w*: '((?:[^'\\]|\\.)*)',$/gm)) visible.push(m[1] ?? '');
  assert.ok(visible.length > 40);
  for (const text of visible) assert.doesNotMatch(text, banned, text);
  // The term check can fail: a seeded jargon string is caught.
  assert.match('Write a CTA with AIDA', banned);
});

test('an empty profile shows the welcome, no progress and the first checklist item as the next step', () => {
  const guide = SG.evaluate(BV.emptyStore(), []);
  assert.equal(guide.welcome, true);
  assert.equal(guide.version, CHECKLIST.version);
  assert.equal(guide.done, 0);
  assert.equal(guide.total, CHECKLIST.items.length);
  assert.equal(guide.next?.id, CHECKLIST.items[0]?.id);
});

test('filling items moves the progress count one item at a time and ends with no next step', () => {
  const wire: Wire = {};
  const counts: number[] = [];
  const steps: Wire[] = [
    { story: 'We bake bread the slow way.' },
    { products: [{ name: 'Sourdough', contents: ['flour', 'water', 'salt'] }] },
    { photos: [png(1, { product: 'Sourdough' })] },
    { photos: [png(1, { product: 'Sourdough', description: 'A round loaf on a board' })] },
    { logo: png(9) },
    { audience: [{ name: 'Neighbours', cares: 'fresh bread' }] },
    { position: { word: 'slow' } },
    { colours: ['#112233'] },
  ];
  for (const step of steps) {
    Object.assign(wire, step);
    const guide = SG.evaluate(saved(wire), []);
    assert.equal(guide.welcome, false);
    counts.push(guide.done);
  }
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(SG.evaluate(saved(wire), []).next, null);
});

test('item rules: a product with no contents, an unlinked photo and one undescribed photo stay open', () => {
  const open = (wire: Wire) => SG.evaluate(saved(wire), []).items.filter((i) => !i.done).map((i) => i.id);
  assert.ok(open({ story: 'x', products: [{ name: 'Tea', contents: [] }] }).includes('products'));
  assert.ok(open({ story: 'x', photos: [png(1)] }).includes('photos'));
  assert.ok(open({ story: 'x', photos: [png(1, { product: 'Tea' })] }).includes('descriptions'));
  const twoPhotos = open({ products: [{ name: 'Tea', contents: ['leaf'] }], photos: [png(1, { product: 'Tea', description: 'a cup' }), png(2, { product: 'Tea' })] });
  assert.ok(twoPhotos.includes('descriptions') && !twoPhotos.includes('photos'));
});

test('item rules: a photo item needs a photo for every product, an audience item needs a stated interest', () => {
  const wire: Wire = {
    products: [{ name: 'Mug', contents: ['ceramic'] }, { name: 'Plate', contents: ['stoneware'] }],
    photos: [png(1, { product: 'Mug', description: 'A blue mug' })],
    audience: [{ name: 'Pottery buyers' }],
  };
  const progress = SG.evaluate(saved(wire), []);
  const flags = Object.fromEntries(progress.items.map((i) => [i.id, i.done]));
  assert.deepEqual({ done: progress.done, photos: flags.photos, audience: flags.audience }, { done: 2, photos: false, audience: false });
  const full = SG.evaluate(saved({ ...wire, photos: [...wire.photos!, png(2, { product: 'plate ', description: 'A plate' })], audience: [{ name: 'Buyers', cares: 'handmade' }] }), []);
  const done = Object.fromEntries(full.items.map((i) => [i.id, i.done]));
  assert.ok(done.photos && done.audience);
});

test('the next step is the missing item that affects most of the last ten jobs', () => {
  const store = saved({ story: 'x' });
  // Nothing in the log: checklist order, so products first.
  assert.equal(SG.evaluate(store, []).next?.id, 'products');
  // Picture jobs with no photo: the photo item outranks the earlier products item.
  const images = [job('image'), job('image'), job('image')];
  assert.equal(SG.evaluate(store, images).next?.id, 'photos');
  // More copy jobs than picture jobs: the copy item wins again.
  const mixed = [job('image'), job('copy'), job('copy'), job('copy')];
  assert.equal(SG.evaluate(store, mixed).next?.id, 'products');
  // Only the last ten jobs count.
  const old = [...Array.from({ length: 5 }, () => job('image')), ...Array.from({ length: 10 }, () => job('copy'))];
  assert.equal(SG.evaluate(store, old).next?.id, 'products');
  // A done item is never the next step, however many jobs it would have helped.
  const withProduct = saved({ story: 'x', products: [{ name: 'Tea', contents: ['leaf'] }] });
  assert.equal(SG.evaluate(withProduct, [job('copy'), job('copy')]).next?.id, 'audience');
});

test('a product named in a recent brief that has no photo comes before the checklist order', () => {
  const store = saved({ story: 'x', products: [{ name: 'Sourdough', contents: ['flour'] }] });
  const guide = SG.evaluate(store, [job('copy', 'A poster for the sourdough launch.')]);
  assert.deepEqual(guide.next, { id: 'photo-of', product: 'Sourdough' });
});

test('position block (agentfleet-team/fisheraiagent#219): saved as part of a version, read back, counted in the history, empty drops out', () => {
  const store = BV.emptyStore();
  assert.equal(BV.commit(store, { story: 'We bake.' }, T0), 1);
  const position = { rejected: ['cheap'], word: 'slow', proof: ['Baked since 1990', ' '], category: 'bakery', ladder: '' };
  assert.equal(BV.commit(store, { story: 'We bake.', position }, T0 + 1), 2);
  const read = BV.read(store, 2) as Wire;
  assert.deepEqual(read.position, { category: 'bakery', word: 'slow', proof: ['Baked since 1990'], rejected: ['cheap'] });
  assert.equal(BV.read(store, 1)?.position, undefined, 'an older version is never touched');
  // The same position again is no new version; an all-empty block is none.
  assert.equal(BV.commit(store, { story: 'We bake.', position: { ...position } }, T0 + 2), 2);
  assert.equal(BV.commit(store, { story: 'We bake.', position: { word: '  ', proof: [] } }, T0 + 3), 3);
  assert.equal(BV.read(store, 3)?.position, undefined);
  const history = BV.history(store) as { version: number; changes: { field: string; delta: number }[] }[];
  assert.deepEqual(history.find((h) => h.version === 2)?.changes, [{ field: 'position', delta: 4 }]);
  assert.deepEqual(history.find((h) => h.version === 3)?.changes, [{ field: 'position', delta: -4 }]);
  assert.equal((BV.summary(store, 2) as { position: { word: string } }).position.word, 'slow');
  assert.equal((BV.summary(store, 3) as { position: unknown }).position, null);
});

test('position item: done only with the one word; an empty block never blocks the guide', () => {
  const done = (wire: Wire) => SG.evaluate(saved(wire), []).items.find((i) => i.id === 'position')?.done;
  assert.equal(done({ story: 'x' }), false);
  assert.equal(done({ story: 'x', position: { category: 'bakery' } }), false);
  assert.equal(done({ story: 'x', position: { word: 'slow' } }), true);
  const copy = SG.evaluate(saved({ story: 'x', products: [{ name: 'Tea', contents: ['leaf'] }], audience: [{ name: 'a', cares: 'b' }] }), [job('copy')]);
  assert.equal(copy.next?.id, 'position', 'the next step reaches the position item for a copy job');
});

test('position block (CP-24): the new fields are saved in a fixed order, read back and counted; empty ones drop out', () => {
  const store = BV.emptyStore();
  const position = {
    word: 'slow',
    compared: ' supermarket bread ',
    alternatives: ['Corner Mart', ' ', 'Big Loaf'],
    wanted: 'yes',
    delivered: 'maybe',
    availability: { order: 'bakery.example', address: '3 Mill Road', hours: ' ' },
    distinctive: { marks: ['red oven', ''], phrase: 'rise slowly' },
  };
  assert.equal(BV.commit(store, { story: 'We bake.', position }, T0), 1);
  const read = BV.read(store, 1) as { position: Record<string, unknown> };
  assert.deepEqual(read.position, {
    word: 'slow',
    compared: ' supermarket bread ',
    alternatives: ['Corner Mart', 'Big Loaf'],
    wanted: 'yes',
    availability: { address: '3 Mill Road', order: 'bakery.example' },
    distinctive: { phrase: 'rise slowly', marks: ['red oven'] },
  });
  // The gate answer is data a version holds; an answer that is neither yes nor no is dropped.
  assert.equal('delivered' in read.position, false);
  assert.equal(BV.commit(store, { story: 'We bake.', position: { word: 'slow', availability: { address: '' }, distinctive: {} } }, T0 + 1), 2);
  assert.deepEqual((BV.read(store, 2) as { position: unknown }).position, { word: 'slow' });
});

test('the two gates of the one word: asked once the word is set, a no shows a plain suggestion, nothing blocks', () => {
  assert.equal(SG.evaluate(BV.emptyStore(), []).gates, null, 'no version saved');
  assert.equal(SG.evaluate(saved({ story: 'x', position: { category: 'bakery' } }), []).gates, null, 'no word, no gates');
  const asked = SG.evaluate(saved({ story: 'x', position: { word: 'slow' } }), []).gates ?? [];
  assert.deepEqual(asked.map((x) => x.id), ['wanted', 'delivered']);
  for (const gate of asked) {
    assert.equal(gate.answer, null);
    assert.equal(gate.suggestion, undefined, 'no suggestion before an answer');
    for (const lang of ['en', 'zh']) assert.ok(gate.question[lang], `${gate.id} ${lang}`);
  }
  const mixed = SG.evaluate(saved({ story: 'x', position: { word: 'slow', wanted: 'yes', delivered: 'no' } }), []);
  const [wanted, delivered] = mixed.gates ?? [];
  assert.equal(wanted?.answer, 'yes');
  assert.equal(wanted?.suggestion, undefined, 'a passed gate shows nothing');
  assert.equal(delivered?.answer, 'no');
  for (const lang of ['en', 'zh']) assert.ok(delivered?.suggestion?.[lang], `suggestion ${lang}`);
  // A failed gate never removes the word or the position item's progress.
  assert.equal(mixed.items.find((i) => i.id === 'position')?.done, true);
  // Every gate is plain words in both languages and names no method.
  for (const gate of CHECKLIST.gates) {
    for (const lang of ['en', 'zh']) assert.doesNotMatch(`${gate.question[lang]} ${gate.suggestion[lang]}`, /positioning|ladder|rung|Sharp|定位|階梯|\b[PS]\d+\b/i, `${gate.id} ${lang}`);
  }
});
