import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiCaller } from '../src/gemini.js';
import { TranscriptError } from '../src/errors.js';
import { parseVideoId } from '../src/ids.js';

const VIDEO_URL = 'https://www.youtube.com/watch?v=hWe-j78vNpc';

interface CapturedRequest {
  url: string;
  body: {
    contents?: Array<{ role?: string; parts?: Array<Record<string, unknown>> }>;
  };
}

interface StubResponse {
  status?: number;
  body: unknown;
}

function stubbedHttp(respond: (request: CapturedRequest) => StubResponse) {
  const requests: CapturedRequest[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request: CapturedRequest = {
      url: String(input),
      body: init?.body === undefined ? {} : (JSON.parse(String(init.body)) as CapturedRequest['body']),
    };
    requests.push(request);
    const res = respond(request);
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { requests, fetch: fetchImpl };
}

function modelResponse(text: string, finishReason = 'STOP'): StubResponse {
  return {
    body: {
      candidates: [
        {
          content: { role: 'model', parts: [{ text }] },
          finishReason,
        },
      ],
    },
  };
}

function apiError(status: number, message: string): StubResponse {
  return {
    status,
    body: { error: { code: status, message, status: 'INVALID_ARGUMENT' } },
  };
}

function fileUriOf(part: Record<string, unknown>): unknown {
  const fileData = (part.fileData ?? part.file_data) as Record<string, unknown> | undefined;
  return fileData?.fileUri ?? fileData?.file_uri;
}

function videoMetadataOf(part: Record<string, unknown>): Record<string, unknown> | undefined {
  return (part.videoMetadata ?? part.video_metadata) as Record<string, unknown> | undefined;
}

function startOffsetOf(part: Record<string, unknown>): unknown {
  const metadata = videoMetadataOf(part);
  return metadata?.startOffset ?? metadata?.start_offset;
}

function endOffsetOf(part: Record<string, unknown>): unknown {
  const metadata = videoMetadataOf(part);
  return metadata?.endOffset ?? metadata?.end_offset;
}

test('the caller sends generateContent with the YouTube URL as fileData.fileUri and the prompt as a text part', async () => {
  const { requests, fetch } = stubbedHttp(() => modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  const res = await caller({ videoUrl: VIDEO_URL, prompt: 'PROMPT TEXT' });

  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.match(request.url, /:generateContent(\?|$)/);
  assert.doesNotMatch(request.url, /interactions/);

  const parts = request.body.contents?.[0]?.parts ?? [];
  const videoPart = parts.find((p) => fileUriOf(p) !== undefined);
  const textPart = parts.find((p) => typeof p.text === 'string');
  assert.equal(fileUriOf(videoPart ?? {}), VIDEO_URL);
  assert.equal(textPart?.text, 'PROMPT TEXT');
  assert.equal(startOffsetOf(videoPart ?? {}), undefined);
  assert.equal(res.text, 'LANGUAGE: en\n[00:00 - 00:08] hi');
  assert.equal(res.status, 'completed');
});

test('a partial-range rerun carries the start offset in videoMetadata', async () => {
  const { requests, fetch } = stubbedHttp(() => modelResponse('LANGUAGE: en\n[00:40 - 00:48] tail'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await caller({ videoUrl: VIDEO_URL, prompt: 'RANGE PROMPT', startOffsetSeconds: 40 });

  const parts = requests[0].body.contents?.[0]?.parts ?? [];
  const videoPart = parts.find((p) => fileUriOf(p) !== undefined);
  assert.equal(fileUriOf(videoPart ?? {}), VIDEO_URL);
  assert.equal(startOffsetOf(videoPart ?? {}), '40s');
});

test('a clipped window carries both start and end offsets in videoMetadata', async () => {
  const { requests, fetch } = stubbedHttp(() => modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await caller({ videoUrl: VIDEO_URL, prompt: 'CLIP PROMPT', startOffsetSeconds: 40, endOffsetSeconds: 160 });

  const parts = requests[0].body.contents?.[0]?.parts ?? [];
  const videoPart = parts.find((p) => fileUriOf(p) !== undefined);
  assert.equal(startOffsetOf(videoPart ?? {}), '40s');
  assert.equal(endOffsetOf(videoPart ?? {}), '160s');
});

test('a clip that starts at zero sends only the end offset', async () => {
  const { requests, fetch } = stubbedHttp(() => modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await caller({ videoUrl: VIDEO_URL, prompt: 'CLIP PROMPT', startOffsetSeconds: 0, endOffsetSeconds: 120 });

  const parts = requests[0].body.contents?.[0]?.parts ?? [];
  const videoPart = parts.find((p) => fileUriOf(p) !== undefined);
  assert.equal(startOffsetOf(videoPart ?? {}), undefined);
  assert.equal(endOffsetOf(videoPart ?? {}), '120s');
});

test('response usage metadata is passed through to the caller result', async () => {
  const { fetch } = stubbedHttp(() => {
    const res = modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi');
    (res.body as Record<string, unknown>).usageMetadata = {
      promptTokenCount: 3210,
      candidatesTokenCount: 64,
      thoughtsTokenCount: 12,
      totalTokenCount: 3286,
    };
    return res;
  });
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  const res = await caller({ videoUrl: VIDEO_URL, prompt: 'P' });
  assert.deepEqual(res.usage, {
    promptTokenCount: 3210,
    candidatesTokenCount: 64,
    thoughtsTokenCount: 12,
    totalTokenCount: 3286,
  });
});

test('a max-tokens finish maps to an incomplete status', async () => {
  const { fetch } = stubbedHttp(() => modelResponse('LANGUAGE: en\n[0 - 8] a', 'MAX_TOKENS'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });
  const res = await caller({ videoUrl: VIDEO_URL, prompt: 'P' });
  assert.equal(res.status, 'incomplete');
});

const MEDIA_FAULT_MESSAGE =
  'Unable to process input: the file or media data is empty, corrupted, or malformed.';

test('a 400 request-shape error maps to upstream_rejected and is not retried', async () => {
  const { requests, fetch } = stubbedHttp(() =>
    apiError(
      400,
      "The value 'text' is not supported for 'input[1].type' in v1, it is available in v1beta.",
    ),
  );
  const sleeps: number[] = [];
  const caller = createGeminiCaller({
    apiKey: 'test-key',
    model: 'test-model',
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  await assert.rejects(
    () => caller({ videoUrl: VIDEO_URL, prompt: 'P' }),
    (err: unknown) =>
      err instanceof TranscriptError &&
      err.code === 'upstream_rejected' &&
      err.httpStatus === 400,
  );
  assert.equal(requests.length, 1);
  assert.equal(sleeps.length, 0);
});

test('a transient media-data 400 is retried once and the retry can succeed', async () => {
  let calls = 0;
  const { requests, fetch } = stubbedHttp(() => {
    calls += 1;
    return calls === 1
      ? apiError(400, MEDIA_FAULT_MESSAGE)
      : modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi');
  });
  const sleeps: number[] = [];
  const caller = createGeminiCaller({
    apiKey: 'test-key',
    model: 'test-model',
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  const res = await caller({ videoUrl: VIDEO_URL, prompt: 'P' });

  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].body, requests[0].body);
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0] > 0);
  assert.equal(res.text, 'LANGUAGE: en\n[00:00 - 00:08] hi');
});

test('a repeated media-data 400 reports upstream_media_error, not a private video', async () => {
  const { requests, fetch } = stubbedHttp(() => apiError(400, MEDIA_FAULT_MESSAGE));
  const sleeps: number[] = [];
  const caller = createGeminiCaller({
    apiKey: 'test-key',
    model: 'test-model',
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  await assert.rejects(
    () => caller({ videoUrl: VIDEO_URL, prompt: 'P' }),
    (err: unknown) =>
      err instanceof TranscriptError &&
      err.code === 'upstream_media_error' &&
      err.httpStatus === 400 &&
      !/private|removed|no longer available/i.test(err.message),
  );
  assert.equal(requests.length, 2);
  assert.equal(sleeps.length, 1);
});

test('a 400 that says the video cannot be accessed maps to video_unavailable', async () => {
  const { fetch } = stubbedHttp(() =>
    apiError(400, 'The YouTube video is private or no longer available.'),
  );
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await assert.rejects(
    () => caller({ videoUrl: VIDEO_URL, prompt: 'P' }),
    (err: unknown) =>
      err instanceof TranscriptError &&
      err.code === 'video_unavailable' &&
      err.httpStatus === 400,
  );
});

test('a 404 that names the model maps to model_not_found', async () => {
  const { fetch } = stubbedHttp(() =>
    apiError(
      404,
      'models/test-model is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.',
    ),
  );
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await assert.rejects(
    () => caller({ videoUrl: VIDEO_URL, prompt: 'P' }),
    (err: unknown) =>
      err instanceof TranscriptError &&
      err.code === 'model_not_found' &&
      err.httpStatus === 404 &&
      err.message.includes('test-model') &&
      err.message.includes('GEMINI_MODEL'),
  );
});

test('a 404 without a model reference stays video_unavailable', async () => {
  const { fetch } = stubbedHttp(() => apiError(404, 'Requested entity was not found.'));
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch });

  await assert.rejects(
    () => caller({ videoUrl: VIDEO_URL, prompt: 'P' }),
    (err: unknown) =>
      err instanceof TranscriptError &&
      err.code === 'video_unavailable' &&
      err.httpStatus === 404,
  );
});

test('the caller\'s own media retry logs the extra call with the request\'s window context', async () => {
  let calls = 0;
  const { fetch } = stubbedHttp(() => {
    calls += 1;
    return calls === 1
      ? apiError(400, MEDIA_FAULT_MESSAGE)
      : modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi');
  });
  const logs: string[] = [];
  const caller = createGeminiCaller({
    apiKey: 'test-key',
    model: 'test-model',
    fetch,
    sleep: async () => {},
    log: (line) => logs.push(line),
  });

  const res = await caller({
    videoUrl: VIDEO_URL,
    prompt: 'P',
    startOffsetSeconds: 250,
    endOffsetSeconds: 360,
    logContext: { video: parseVideoId('hWe-j78vNpc'), windowStart: 240 },
  });

  assert.equal(res.status, 'completed');
  assert.deepEqual(logs, ['gemini_extra_call video=hWe-j78vNpc reason=media_retry windowStart=240']);
});

test('a media retry without request context and a clean first call each log no extra-call line', async () => {
  let calls = 0;
  const { fetch } = stubbedHttp(() => {
    calls += 1;
    return calls === 1
      ? apiError(400, MEDIA_FAULT_MESSAGE)
      : modelResponse('LANGUAGE: en\n[00:00 - 00:08] hi');
  });
  const logs: string[] = [];
  const caller = createGeminiCaller({
    apiKey: 'test-key',
    model: 'test-model',
    fetch,
    sleep: async () => {},
    log: (line) => logs.push(line),
  });

  await caller({ videoUrl: VIDEO_URL, prompt: 'P' }); // retried internally, but no logContext
  await caller({ videoUrl: VIDEO_URL, prompt: 'P' }); // first attempt succeeds
  assert.deepEqual(logs, []);
});

test('gaps transport: a recovery clip disables the real caller media retry', async () => {
  let requests = 0;
  const transport = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
    assert.equal(url.pathname, '/v1/models/test-model:generateContent');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(Object.keys(body).sort(), ['contents', 'generationConfig']);
    assert.deepEqual(body.generationConfig, {});
    assert.equal(body.contents?.length, 1);
    assert.equal(body.contents[0].role, 'user');
    assert.deepEqual(body.contents[0].parts, [
      { fileData: { fileUri: VIDEO_URL }, videoMetadata: { startOffset: '40s', endOffset: '50s' } },
      { text: 'P' },
    ]);
    requests++;
    const error = apiError(400, MEDIA_FAULT_MESSAGE);
    return new Response(JSON.stringify(error.body), { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
  await assert.rejects(() => transport('https://wrong.example/', { method: 'GET', body: '{}' }));
  await assert.rejects(() => transport('https://generativelanguage.googleapis.com/v1/models/test-model:generateContent',
    { method: 'POST', body: JSON.stringify({ contents: [], unexpected: true }) }));
  assert.equal(requests, 0);
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch: transport,
    sleep: async () => assert.fail('a recovery clip must not retry') });
  await assert.rejects(() => caller({ videoUrl: VIDEO_URL, prompt: 'P',
    startOffsetSeconds: 40, endOffsetSeconds: 50, singleAttempt: true }),
    (err: unknown) => err instanceof TranscriptError && err.code === 'upstream_media_error');
  assert.equal(requests, 1);
});

test('gaps transport: a recovery clip disables SDK automatic continuation', async () => {
  let requests = 0;
  const transport = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body));
    assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
    assert.equal(url.pathname, '/v1/models/test-model:generateContent');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(Object.keys(body).sort(), ['contents', 'generationConfig']);
    assert.deepEqual(body.generationConfig, {});
    assert.deepEqual(body.contents, [{ role: 'user', parts: [
      { fileData: { fileUri: VIDEO_URL }, videoMetadata: { startOffset: '40s', endOffset: '50s' } },
      { text: 'P' },
    ] }]);
    requests++;
    // Producer shape: @google/genai dist/node/index.mjs shouldContinueGeneration, lines 15577-15587.
    return new Response(JSON.stringify({ candidates: [{
      content: { role: 'model', parts: [{ text: 'LANGUAGE: en\n[0 - 8] recovered.' }] },
      finishReason: requests === 1 ? 'CONTINUATION' : 'STOP',
      continuationToken: requests === 1 ? 'fixture-continuation' : undefined,
    }] }), { headers: { 'Content-Type': 'application/json' } });
  };
  await assert.rejects(() => transport('https://wrong.example/', { method: 'GET', body: '{}' }));
  await assert.rejects(() => transport('https://generativelanguage.googleapis.com/v1/models/test-model:generateContent',
    { method: 'POST', body: JSON.stringify({ contents: [], unexpected: true }) }));
  assert.equal(requests, 0);
  const caller = createGeminiCaller({ apiKey: 'test-key', model: 'test-model', fetch: transport });
  const result = await caller({ videoUrl: VIDEO_URL, prompt: 'P',
    startOffsetSeconds: 40, endOffsetSeconds: 50, singleAttempt: true });
  assert.equal(requests, 1);
  assert.equal(result.text, 'LANGUAGE: en\n[0 - 8] recovered.');
});
