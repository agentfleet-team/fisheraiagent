// Copy guide v1a (agentfleet-team/fisheraiagent#179): the ported marketing
// knowledge is shared versioned data and the copy prompt carries it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkDraft, checkRevision, driverProblems, memberTextProblem } from '../src/poster/check.js';
import { createCopyModel } from '../src/poster/models.js';
import { CopyJobStore, type CopyJobView } from '../src/poster/jobs.js';
import { parseJudgment, JUDGE_SYSTEM_PROMPT } from '../src/poster/judge.js';
import { SCORE_SYSTEM_PROMPT } from '../src/poster/score.js';
import { INTERNAL_TERMS, frameNames } from '../src/poster/vocabulary.js';
import { fakeProviderFetch, passingScore, pointsOf, type FakeCall } from './fakes-poster.js';
import { COPY_GUIDE_BLOCK, COPY_PROMPT_VERSION, GUIDE_DATA_VERSIONS } from '../src/poster/copyprompt.js';
import { BLIND_SPOTS } from '../src/poster/guide/blindspots.js';
import { FRAME_LIBRARY } from '../src/poster/guide/frames.js';
import { LEARNED_WANTS, LF8_SELECTION_RULES, LIFE_FORCE_8 } from '../src/poster/guide/lf8.js';
import { SOURCE_LEDGER, SOURCES, UNVERIFIED_CLAIMS } from '../src/poster/guide/sources.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE } from '../src/poster/prompt.js';

const GOLDEN = JSON.parse(readFileSync('test/fixtures/poster/golden/tea.json', 'utf8'));
const ORIGINAL = GOLDEN.model_output.versions[0];
const DRAFT_SOURCES = { brief: GOLDEN.brief, brandText: GOLDEN.brand_text, givenPurpose: GOLDEN.purpose };
const draftWith = (patch: Record<string, unknown>): string =>
  JSON.stringify({
    ...GOLDEN.model_output,
    versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)],
  });

const sourceIds = new Set(SOURCES.map((s) => s.id));

test('guide: Life Force 8 holds eight rows with a use and an avoid line, all in the prompt', () => {
  assert.deepEqual(LIFE_FORCE_8.map((f) => f.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const f of LIFE_FORCE_8) {
    assert.ok(f.use_when !== '' && f.avoid_when !== '', String(f.id));
    assert.ok(COPY_GUIDE_BLOCK.includes(`${f.id} = ${f.name}.`), f.name);
    assert.ok(COPY_GUIDE_BLOCK.includes(f.use_when), f.name);
    assert.ok(COPY_GUIDE_BLOCK.includes(f.avoid_when), f.name);
  }
  for (const rule of LF8_SELECTION_RULES) assert.ok(COPY_GUIDE_BLOCK.includes(rule), rule);
});

test('guide: the headline leads with the chosen desire, a discount is no ninth desire, never all eight', () => {
  assert.match(COPY_GUIDE_BLOCK, /the headline leads with that desire rather than with a second one/);
  assert.match(COPY_GUIDE_BLOCK, /first number in "life_forces" is the lead desire/);
  assert.match(COPY_GUIDE_BLOCK, /lf_defaults/);
  assert.match(COPY_GUIDE_BLOCK, /A discount does not add a ninth desire/);
  assert.match(COPY_GUIDE_BLOCK, /Never write toward all eight/);
});

test('guide: nine learned wants are secondary, owner confirmed, and in the prompt', () => {
  assert.equal(LEARNED_WANTS.length, 9);
  for (const w of LEARNED_WANTS) {
    assert.equal(w.confidence, 'OWNER', w.id);
    assert.ok(COPY_GUIDE_BLOCK.includes(w.name), w.name);
    assert.ok(COPY_GUIDE_BLOCK.includes(w.owner.owner_name), w.owner.owner_name);
  }
  assert.match(COPY_GUIDE_BLOCK, /Secondary appeals \(internal, optional, supporting only, never the lead\)/);
  assert.match(COPY_GUIDE_BLOCK, /owner confirmed the list of nine \(OWNER\)/);
  // Nine learned wants stay apart from the confirmed eight: no ninth desire.
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.match(system, /Do not invent a ninth desire as if it were on the list of eight/);
    assert.match(system, /only when the member confirms the booking path is that simple/);
  }
  assert.doesNotMatch(COPY_GUIDE_BLOCK, /tenth desire/);
});

test('guide: every frame has definition, use and guardrail, and the prompt carries them', () => {
  assert.equal(new Set(FRAME_LIBRARY.map((f) => f.id)).size, FRAME_LIBRARY.length);
  assert.equal(FRAME_LIBRARY.length, 20);
  for (const f of FRAME_LIBRARY) {
    assert.ok(f.definition !== '' && f.use_when !== '' && f.guardrail !== '', f.id);
    assert.ok(COPY_GUIDE_BLOCK.includes(`- ${f.id}: ${f.definition}. Use when ${f.use_when}. Guardrail: ${f.guardrail}.`), f.id);
  }
});

test('guide: frame variants and qualifiers from the source are kept, by identifier', () => {
  const byId = new Map(FRAME_LIBRARY.map((f) => [f.id, f]));
  const mustHave: [string, RegExp][] = [
    ['AISAS', /DECAX \(Discovery, Engage, Check, Action, eXperience\)/],
    ['Awareness', /simple claim, enlarge the claim, unique mechanism, enlarge the mechanism, identification/],
    ['Funnel', /TOFU .*MOFU .*BOFU/],
    ['Unity', /unity principle/],
  ];
  for (const [id, re] of mustHave) assert.match(JSON.stringify(byId.get(id)), re, id);
  const notes: [string, RegExp][] = [
    ['Unity', /HIGH for unity only.*scarcity are LOW/],
    ['JTBD', /HIGH for the abstract only/],
    ['Flywheel', /consent rule is unverified/],
    ['4U', /expansion .* unverified/],
    ['AISAS', /both LOW/],
  ];
  for (const [id, re] of notes) {
    assert.match(byId.get(id)?.confidence_note ?? '', re, id);
    const line = COPY_GUIDE_BLOCK.split('\n').find((l) => l.startsWith(`- ${id}: `)) ?? '';
    assert.match(line, re, `${id} reaches the prompt`);
    assert.ok(line.includes('Confidence: '), id);
  }
});

test('guide: each ported frame is defined once; the purpose lines only map fields', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    for (const f of FRAME_LIBRARY) {
      const count = system.split(f.definition).length - 1;
      assert.equal(count, 1, `${f.id} is defined ${count} times`);
    }
    assert.doesNotMatch(system, /Before \(the reader/);
    assert.doesNotMatch(system, /Attention \(the headline\)/);
  }
});

test('guide: copy blind spots reach the prompt, image and setup rules stay out of it', () => {
  for (const b of BLIND_SPOTS) {
    assert.equal(COPY_GUIDE_BLOCK.includes(b.rule), b.applies_to.includes('copy'), b.id);
  }
  assert.ok(BLIND_SPOTS.some((b) => b.applies_to.includes('image') && !b.applies_to.includes('copy')));
  assert.ok(BLIND_SPOTS.some((b) => b.applies_to.includes('setup')));
});

test('guide: blind-spot scope and qualifications follow the source rows', () => {
  const byId = new Map(BLIND_SPOTS.map((b) => [b.id, b]));
  assert.deepEqual(
    [...byId.keys()],
    ['B1', 'B2', 'B3', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11', 'B12', 'B13', 'B14', 'B15'],
  );
  assert.match(byId.get('B1')?.rule ?? '', /Google Business Profile photo/);
  assert.equal(byId.get('B3')?.confidence_note, 'HIGH only in part');
  assert.match(COPY_GUIDE_BLOCK, /confirms the rights\..*\(Confidence: HIGH only in part\.\)/);
  assert.match(byId.get('B5')?.rule ?? '', /decide there is no festival and tell the member/);
  assert.match(COPY_GUIDE_BLOCK, /decide there is no festival and tell the member/);
});

test('guide: the member never sees a framework name, a code or a rubric term', () => {
  for (const f of FRAME_LIBRARY.filter((x) => ['AIDA', 'AIDCA', 'AIDMA', 'AISAS', 'BAB', '4U', 'StoryBrand', 'JTBD'].includes(x.id))) {
    assert.ok(memberTextProblem(`A line about ${f.id} for you`) !== undefined, f.id);
  }
  assert.ok(memberTextProblem('Funnel: tofu stage') !== undefined);
  for (const term of ['pas approach', 'vpc step', 'decax', 'rfm cell', 'fab link', 'messy middle', 'learned wants']) {
    assert.ok(memberTextProblem(term) !== undefined, term);
  }
  assert.equal(memberTextProblem('Dinner with friends, booked in one message'), undefined);
  // The prompt tells the model to keep the names internal.
  assert.match(COPY_GUIDE_BLOCK, /never name or number them to the member/);
  assert.match(COPY_GUIDE_BLOCK, /Never ask the member about them and never name them/);
});

test('guide: every data row names a source in the ledger, and the ledger is generic', () => {
  for (const row of [...LIFE_FORCE_8, ...LEARNED_WANTS, ...FRAME_LIBRARY, ...BLIND_SPOTS]) {
    assert.ok(sourceIds.has(row.source), `${row.source} is not in the ledger`);
  }
  assert.equal(sourceIds.size, SOURCES.length);
  for (const s of SOURCES) {
    assert.ok(['HIGH', 'LOW', 'UNVERIFIED'].includes(s.confidence), s.id);
    assert.ok(!/github\.com/.test(s.ref + s.note), `${s.id} links a repository`);
  }
  const used = new Set([...LIFE_FORCE_8, ...LEARNED_WANTS, ...FRAME_LIBRARY, ...BLIND_SPOTS].map((r) => r.source));
  for (const id of sourceIds) assert.ok(used.has(id), `${id} is in the ledger but no row cites it`);
});

test('guide: no repository link or price in the guide data or the prompt', () => {
  // The three public research repositories are ledger references; the
  // ledger is checked below, every other file and the prompt must be clean.
  const text = JSON.stringify([LIFE_FORCE_8, LEARNED_WANTS, FRAME_LIBRARY, BLIND_SPOTS, SOURCES]) + COPY_GUIDE_BLOCK;
  // The leak check proves it can fail first: seeded values are caught.
  const probe = /github\.com|NT\$|\$\d/iu;
  for (const seed of ['see https://github.com/x/y', 'costs NT$ 300', 'costs $5']) {
    assert.ok(probe.test(seed), seed);
  }
  assert.equal(probe.test(text), false);
});

test('guide: the draft and revise prompts carry the ported content, and the version moves with it', () => {
  for (const system of [SYSTEM_PROMPT, SYSTEM_PROMPT_REVISE]) {
    assert.ok(system.includes(COPY_GUIDE_BLOCK));
  }
  assert.equal(COPY_PROMPT_VERSION, 'copy-guide-v1g');
  assert.deepEqual(Object.keys(GUIDE_DATA_VERSIONS).sort(), ['blindspots', 'checklist', 'checks', 'expert', 'frames', 'latin', 'lf8', 'position', 'procedures', 'reply']);
  for (const v of Object.values(GUIDE_DATA_VERSIONS)) assert.match(v, /-v\d/);
});

test('guide: the output contract still asks for exactly the same keys', () => {
  for (const key of ['headline', 'sub', 'body', 'selling_points', 'cta', 'angle', 'feeling', 'life_forces']) {
    assert.ok(SYSTEM_PROMPT.includes(`"${key}"`), key);
  }
  assert.match(SYSTEM_PROMPT, /exactly 3 objects/);
});

// The source ledger (port map CP-09): fixed counts and URLs from the pinned
// original, asserted by value and not by array length alone.
const LEDGER_HIGH_URLS = [
  'phoneburner.com/blog/how-to-apply-the-life-force-8-for-better-selling',
  'cialdini.com/principles/unity',
  'hubspot.com/flywheel',
  'hbs.edu/faculty/Pages/item.aspx?num=51553',
  'business.google.com/aunz/think/consumer-insights/navigating-purchase-behavior-and-decision-making/',
  'law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=L0040001&flno=28',
  'law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0040140',
  'law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=L0040001&flno=45',
  'law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=J0150002&flno=21',
  'developers.line.biz/en/docs/messaging-api/using-rich-menus/',
  'developers.line.biz/en/reference/messaging-api/',
  'developers.openai.com/api/docs/guides/image-prompting.md',
  'en-gb.facebook.com/business/ads-guide/update/image',
  'en-gb.facebook.com/business/ads-guide/update/image/instagram-feed',
  'en-gb.facebook.com/business/ads-guide/update/image/instagram-story',
  'en-gb.facebook.com/business/ads-guide/update/image/instagram-reels',
  'support.google.com/business/answer/6103862?hl=en',
  'github.com/EvoLinkAI/awesome-gpt-image-2-API-and-Prompts',
  'github.com/robonuggets/fantastic-posters',
  'github.com/youart-open-source/awesome-gpt-image-2-5-prompts',
];
const LEDGER_LOW_URLS = [
  'dentsu-ho.com/articles/3100',
  'storybrand.com/downloads/your-brand-is-not-the-hero.pdf',
  'strategyzer.com',
  'en-gb.facebook.com/business/help/388369961318508',
  'en-gb.facebook.com/business/help/469767027114079',
  'openai.com/academy/image-generation/',
];

test('guide: the ledger holds every pinned HIGH, no-body, LOW and UNVERIFIED entry', () => {
  const refs = (g: string) => SOURCE_LEDGER.filter((e) => e.group === g);
  assert.equal(refs('opened').length, 20);
  assert.equal(refs('no_body').length, 2);
  assert.equal(refs('search_only').length, 19);
  for (const url of LEDGER_HIGH_URLS) {
    assert.ok(refs('opened').some((e) => e.ref.includes(url) && e.confidence === 'HIGH'), url);
  }
  for (const url of LEDGER_LOW_URLS) {
    assert.ok(refs('search_only').some((e) => e.ref.includes(url) && e.confidence === 'LOW'), url);
  }
  assert.ok(refs('no_body').some((e) => e.ref.includes('privacy-violations-personal-attributes')));
  assert.ok(refs('no_body').some((e) => e.ref.includes('foundational-human-desires')));
  assert.equal(UNVERIFIED_CLAIMS.length, 48);
  for (const claim of ['Google review-solicitation rules', 'LINE rich-menu file caps', 'DECAX 2015', 'Food-styling rules']) {
    assert.ok(UNVERIFIED_CLAIMS.some((c) => c.includes(claim)), claim);
  }
  const allowedRepos = /github\.com\/(EvoLinkAI|robonuggets|youart-open-source)\//;
  const repoLinks = SOURCE_LEDGER.filter((e) => /github\.com/.test(e.ref + e.note));
  assert.equal(repoLinks.length, 3);
  for (const e of repoLinks) assert.match(e.ref, allowedRepos);
});

// S20: the lead driver is one of the three considered, and the headline
// leads with it. Controls prove the check can fail before it can pass.
test('S20: a considered, aligned lead passes; an out-of-shortlist or secondary lead fails', () => {
  const ok = (patch: Record<string, unknown>) => checkDraft(draftWith(patch), DRAFT_SOURCES).ok;
  assert.equal(ok({}), true);
  assert.equal(ok({ life_forces: [4, 5], considered: [5, 2, 7], headline_leads: 4 }), false, 'digit outside the three');
  assert.equal(ok({ life_forces: [5, 2], considered: [5, 2, 7], headline_leads: 2 }), false, 'headline leads with the second');
  assert.equal(ok({ life_forces: [5, 2], considered: [5, 2, 7], headline_leads: 5 }), true);
  assert.equal(ok({ considered: [5, 5, 7] }), false, 'the three must differ');
  assert.equal(ok({ considered: undefined }), false, 'the shortlist is required');
  assert.deepEqual(driverProblems({ life_forces: [4], considered: [1, 2, 3], headline_leads: 4 }).length, 1);
  assert.deepEqual(driverProblems({ life_forces: [1], considered: [1, 2, 3], headline_leads: 1 }), []);
});

test('S20: a revision that names drivers is held to the same check', () => {
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hkprevious, formula: _fmprevious, selling_points: _spprevious, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const revise = (patch: Record<string, unknown>) =>
    checkRevision(JSON.stringify({ changes: { cta: 'Order a tin today' }, ...patch }), {
      ...DRAFT_SOURCES,
      previous,
      angle,
      feeling,
      assumptions: ['purpose', 'audience', 'platform'].reduce(
        (a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }),
        {} as never,
      ),
      comment: 'Change the call to action',
      questions: GOLDEN.model_output.questions,
      lockedFields: new Set(),
      replacements: {},
    }).ok;
  assert.equal(revise({}), true);
  assert.equal(revise({ life_forces: [5], considered: [5, 2, 7], headline_leads: 5 }), true);
  assert.equal(revise({ life_forces: [4], considered: [5, 2, 7], headline_leads: 4 }), false);
  assert.equal(revise({ life_forces: [5, 2], considered: [5, 2, 7], headline_leads: 2 }), false);
});

// Member-visible copy: internal vocabulary is refused in every field, unless
// the member wrote the term themselves.
test('member output: internal terms in generated copy are refused, the member\'s own words are kept', () => {
  const ok = (patch: Record<string, unknown>) => checkDraft(draftWith(patch), DRAFT_SOURCES).ok;
  assert.equal(ok({}), true, 'ordinary copy passes');
  for (const [field, value] of [
    ['angle', 'pas approach'],
    ['feeling', 'vpc step'],
    ['headline', 'Aida for everyone'],
    ['body', 'Use rubric wording'],
    ['cta', 'Try the funnel'.replace('funnel', 'bofu')],
  ] as const) {
    assert.equal(ok({ [field]: value }), false, field);
  }
  const own = checkDraft(draftWith({ headline: 'Aida for everyone' }), {
    ...DRAFT_SOURCES,
    brief: `${GOLDEN.brief} Our shop is called Aida.`,
  });
  assert.equal(own.ok, true, 'a term the member wrote in the brief stays');
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hkprevious, formula: _fmprevious, selling_points: _spprevious, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const revise = (changes: Record<string, string>, replacements = {}) =>
    checkRevision(JSON.stringify({ changes }), {
      ...DRAFT_SOURCES,
      previous,
      angle,
      feeling,
      assumptions: ['purpose', 'audience', 'platform'].reduce(
        (a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }),
        {} as never,
      ),
      comment: 'Write a shorter headline',
      questions: GOLDEN.model_output.questions,
      lockedFields: new Set(),
      replacements,
    }).ok;
  assert.equal(revise({ headline: 'A warm tin for winter' }), true);
  assert.equal(revise({ headline: 'Aida for everyone' }), false);
  assert.equal(revise({ headline: 'A warm tin for winter' }, { cta: 'Aida night out' }), true, 'literal member edit');
});

// --- S20 independent judge (round 3) ------------------------------------------
// The writer's tags are claims. A separate judge call reads only the headline,
// and code compares its answer with the chosen lead.

const HONEST = [5, 7, 1];
const COMFORT_ROMANCE = { life_forces: [4, 5], considered: [4, 5, 7], headline_leads: 4 };

test('S20 judged: self-consistent romance tags on the comfort headline fail; aligned tags pass', () => {
  const run = (patch: Record<string, unknown>, headlineDesires: number[]) =>
    checkDraft(draftWith(patch), { ...DRAFT_SOURCES, headlineDesires });
  assert.equal(run({}, HONEST).ok, true, 'aligned control');
  const lie = run(COMFORT_ROMANCE, HONEST);
  assert.equal(lie.ok, false, 'the tags agree with each other; the judge reads comfort');
  if (!lie.ok) {
    assert.equal(lie.kind, 'advisory');
    assert.equal(lie.candidate.ok, true, 'S20 is a hint: the candidate rides along');
  }
  assert.equal(run({}, [0, 7, 1]).ok, false, 'a headline that fits none of the eight is not the chosen lead');
  assert.equal(run({}, [2, 7, 1]).ok, false, 'the judge reads the second desire');
  // The pure check without a judge answer does not claim to have run S20.
  assert.equal(checkDraft(draftWith({}), DRAFT_SOURCES).ok, true);
});

test('S20 judged: a revision that declares drivers supplies both claims and passes the judge', () => {
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hkprevious, formula: _fmprevious, selling_points: _spprevious, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const revise = (patch: Record<string, unknown>, headlineDesire?: number) =>
    checkRevision(JSON.stringify(patch), {
      ...DRAFT_SOURCES,
      previous,
      angle,
      feeling,
      assumptions: ['purpose', 'audience', 'platform'].reduce((a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }), {} as never),
      comment: 'Write a shorter headline',
      questions: GOLDEN.model_output.questions,
      lockedFields: new Set(),
      replacements: {},
      headlineDesire,
    });
  const changes = { headline: 'Warm up with tea' };
  assert.equal(revise({ changes }).ok, true, 'ordinary revision');
  assert.equal(revise({ changes, life_forces: [4] }).ok, false, 'drivers without considered and headline_leads');
  assert.equal(revise({ changes, life_forces: [4], considered: [4, 5, 7] }).ok, false, 'headline_leads missing');
  assert.equal(revise({ changes, life_forces: [4], headline_leads: 4 }).ok, false, 'considered missing');
  assert.equal(revise({ changes, life_forces: [5], considered: [5, 2, 7], headline_leads: 5 }, 5).ok, true);
  const lie = revise({ changes, life_forces: [4], considered: [4, 5, 7], headline_leads: 4 }, 5);
  assert.equal(lie.ok, false);
  if (!lie.ok) assert.equal(lie.kind, 'advisory');
});

test('judge reply: only the typed object for exactly these headlines parses', () => {
  const good = JSON.stringify({ judgments: [{ index: 1, desire: 5 }, { index: 2, desire: 0 }] });
  assert.deepEqual(parseJudgment(good, 2), [5, 0]);
  assert.deepEqual(parseJudgment('```json\n' + good + '\n```', 2), [5, 0]);
  for (const bad of [
    'five',
    JSON.stringify({ judgments: [{ index: 1, desire: 5 }] }),
    JSON.stringify({ judgments: [{ index: 1, desire: 5 }, { index: 1, desire: 2 }] }),
    JSON.stringify({ judgments: [{ index: 1, desire: 9 }, { index: 2, desire: 2 }] }),
    JSON.stringify({ judgments: [{ index: 1, desire: 5 }, { index: 3, desire: 2 }] }),
    JSON.stringify({ judgments: [{ index: 1, desire: 5, why: 'x' }, { index: 2, desire: 2 }] }),
    JSON.stringify({ verdict: [5, 2] }),
  ]) {
    assert.equal(parseJudgment(bad, 2), undefined, bad);
  }
  assert.ok(!/life_forces|headline_leads|considered/.test(JUDGE_SYSTEM_PROMPT), 'the judge never sees the writer tags');
});

const KEY = 'SEED-GEMINI-KEY-s20r3';
async function runJob(texts: string[], judge: (h: string[]) => number[]) {
  const calls: FakeCall[] = [];
  const judgeCalls: FakeCall[] = [];
  const lines: string[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: (provider, apiKey) =>
      createCopyModel({
        provider,
        apiKey,
        model: 'gem-model',
        fetchImpl: fakeProviderFetch({ provider: 'gemini', apiKey: KEY, texts, calls, judge, judgeCalls }, 'gem-model'),
      }),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  return { view, calls, judgeCalls, lines };
}

test('S20 job: a lying writer is caught by the judge and the hint ships after one writer call', async () => {
  const lying = draftWith(COMFORT_ROMANCE);
  const r = await runJob([lying, draftWith({})], () => HONEST);
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 1, 'no repair call for a hint');
  assert.equal(r.judgeCalls.length, 1, 'the judge ran once');
  for (const c of r.judgeCalls) assert.doesNotMatch(c.body, /life_forces|headline_leads/, 'the judge saw no writer tag');
  assert.ok(r.lines.some((l) => l.includes('"node":"judge"')));
});

test('S20 job: a hint, not a gate: a misread headline ships the candidate after one writer call and logs the count', async () => {
  const lying = draftWith(COMFORT_ROMANCE);
  const r = await runJob([lying, lying], () => HONEST);
  assert.equal(r.view?.status, 'done');
  assert.equal(r.calls.length, 1, 'headline hint skips repair');
  assert.ok(r.lines.some((l) => l.includes('"mismatches":1')), r.lines.join('\n'));
});

test('S20 job: an unreadable judge reply means not judged: the job ships the candidate without the S20 hint, never on the writer claim', async () => {
  const lines: string[] = [];
  const store = new CopyJobStore({
    logSink: (l) => lines.push(l),
    modelFactory: () => async (req) => (req.system === JUDGE_SYSTEM_PROMPT ? 'not json' : req.system === SCORE_SYSTEM_PROMPT ? JSON.stringify({ scores: [0, 1, 2].map(() => passingScore()) }) : draftWith(COMFORT_ROMANCE)),
  });
  const out = store.submit('m', { brief: GOLDEN.brief, brand_text: GOLDEN.brand_text, provider: 'gemini', purpose: GOLDEN.purpose }, KEY);
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') throw new Error('not accepted');
  let view: CopyJobView | undefined;
  for (let i = 0; i < 400 && view?.status !== 'done' && view?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done', JSON.stringify(view?.error));
  assert.equal(view?.result?.versions.length, 3);
  assert.ok(!lines.some((l) => l.includes('"event":"job_failed"')));
  assert.ok(!lines.some((l) => l.includes('"mismatches":1')), 'no S20 mismatch without a judgment');
  assert.ok((view?.result?.versions ?? []).every((v) => v.hints === undefined), 'no S20 hint without a judgment');
});

test('S20 job: control, the same lying writer with a readable judge gets the S20 hint (the unreadable case above would fail if it fell back to the writer claim)', async () => {
  const r = await runJob([draftWith(COMFORT_ROMANCE)], () => HONEST);
  assert.equal(r.view?.status, 'done');
  assert.ok(r.lines.some((l) => l.includes('"mismatches":1')), 'a readable judge reports the mismatch');
});

// --- leak list from the guide data ---------------------------------------------

test('leak list: built from the guide data, every frame name, alias and Life Force name is refused', () => {
  for (const f of FRAME_LIBRARY) {
    for (const t of [...frameNames(f.id), ...f.hidden]) {
      assert.ok(INTERNAL_TERMS.includes(t), t);
      assert.ok(memberTextProblem(`Use the ${t} approach`) !== undefined, t);
    }
  }
  for (const f of FRAME_LIBRARY) assert.ok(memberTextProblem(`Use the ${f.id} approach`) !== undefined, f.id);
  assert.ok(memberTextProblem('Use the unity principle approach') !== undefined);
  for (const f of LIFE_FORCE_8) assert.ok(memberTextProblem(`About ${f.name} today`) !== undefined, f.name);
  for (const t of ['4Ps', 'Life Force 8', 'LF-3', 'rubric']) assert.ok(memberTextProblem(`A ${t} line`) !== undefined, t);
  for (const ok of ['A warm cup for the cold months', 'Pass the tea', 'Fabric of the evening', 'Wheel of tea']) {
    assert.equal(memberTextProblem(ok), undefined, ok);
  }
});

test('member output: framework names in copy and in assumptions are refused; ordinary and literal text pass', () => {
  const ok = (patch: Record<string, unknown>, top: Record<string, unknown> = {}) =>
    checkDraft(JSON.stringify({ ...GOLDEN.model_output, ...top, versions: [{ ...ORIGINAL, ...patch }, ...GOLDEN.model_output.versions.slice(1)] }), DRAFT_SOURCES).ok;
  assert.equal(ok({}), true);
  assert.equal(ok({ headline: 'Use the flywheel approach' }), false);
  assert.equal(ok({ body: 'Apply the brand ladder technique' }), false);
  assert.equal(ok({}, { audience: { value: 'AIDA evaluation', given: false } }), false);
  assert.equal(ok({}, { platform: { value: 'a funnel page', given: false } }), false);
  assert.equal(
    checkDraft(JSON.stringify({ ...GOLDEN.model_output, audience: { value: 'AIDA evaluation', given: true } }), {
      ...DRAFT_SOURCES,
      brief: `${GOLDEN.brief} The audience is the AIDA evaluation club.`,
    }).ok,
    true,
    'a term the member wrote stays',
  );
  const { angle, feeling, life_forces: _l, considered: _c, headline_leads: _h, hook: _hkprevious, formula: _fmprevious, selling_points: _spprevious, ...previousRest } = ORIGINAL;
  const previous = { ...previousRest, selling_points: pointsOf(ORIGINAL) };
  const revise = (changes: Record<string, string>, extra: Record<string, unknown> = {}, patch: Record<string, unknown> = {}) =>
    checkRevision(JSON.stringify({ changes, ...patch }), {
      ...DRAFT_SOURCES,
      previous,
      angle,
      feeling,
      assumptions: ['purpose', 'audience', 'platform'].reduce((a, k) => ({ ...a, [k]: GOLDEN.model_output[k] }), {} as never),
      comment: 'Write a shorter headline',
      questions: GOLDEN.model_output.questions,
      lockedFields: new Set(),
      replacements: {},
      ...extra,
    }).ok;
  assert.equal(revise({ headline: 'Use the flywheel approach' }), false);
  assert.equal(revise({ headline: 'Warm up with tea' }, {}, { assumptions: { audience: { value: 'AIDA evaluation', given: false } } }), false);
  assert.equal(revise({ headline: 'Warm up with tea' }), true);
  assert.equal(
    revise({ headline: 'Aida for everyone' }, { replacements: { headline: 'Aida for everyone' }, lockedFields: new Set(['headline']) }),
    true,
  );
});

test('CP-06 B3: the linked source states what the opened page supports and keeps the rest UNVERIFIED', () => {
  const entry = SOURCES.find((s) => s.id === 'src-reviews');
  const photo = SOURCES.find((s) => s.id === 'src-gbp-photo');
  assert.ok(entry && photo);
  assert.equal(entry.ref, photo.ref, 'the same opened Google Business Profile page');
  assert.equal(entry.confidence, 'HIGH');
  assert.match(entry.note, /HIGH only for this: customer photos can appear on the Business Profile, and the owner can request removal/);
  assert.match(entry.note, /UNVERIFIED: a Google policy on asking for reviews was not opened/);
  assert.match(entry.note, /customer-photo consent/);
  const b3 = BLIND_SPOTS.find((b) => b.id === 'B3');
  assert.equal(b3?.source, 'src-reviews');
  assert.match(b3?.rule ?? '', /only when the member pastes the real one and confirms the rights/);
});
