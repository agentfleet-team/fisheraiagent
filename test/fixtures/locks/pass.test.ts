import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CopyJobStore } from '../../../src/poster/jobs.js';

test('fixture pass', async () => {
  const store = new CopyJobStore({
    logSink: () => undefined,
    modelFactory: () => async () => {
      throw new Error('unexpected model call');
    },
  });
  const out = store.submit(
    'm',
    {
      provider: 'gemini',
      brief: 'Poster for Tidewater Tea winter tin.',
      brand_text: 'Tidewater Tea.',
      previous: { headline: 'Old', sub: 'Sub', body: 'Body', selling_points: [], cta: 'Buy' },
      comment: 'headline: New',
    },
    'FIXTURE-KEY',
  );
  assert.equal(out.kind, 'accepted');
  if (out.kind !== 'accepted') return;
  let view = store.get('m', out.jobId);
  for (let i = 0; i < 100 && view && view.status !== 'done' && view.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    view = store.get('m', out.jobId);
  }
  assert.equal(view?.status, 'done');
  assert.equal(view?.result?.versions[0]?.headline, 'New');
});
