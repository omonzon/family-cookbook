import { afterEach, describe, expect, it, vi } from 'vitest';

// S7: cook mode's two Worker calls (the readout /ai/tts and the voice fallback /ai/voice) name the
// book being cooked from, so the Worker can check that the caller is a member of it.
vi.mock('../images/config', () => ({ photoConfig: { workerUrl: 'https://worker.test.example' }, idToken: async () => 'id-token-for-tests' }));
vi.mock('../ai/directGemini', () => ({ hasPersonalGeminiKey: () => false, directSynthesizeSpeech: vi.fn(), directTranscribeVoice: vi.fn() }));

const { prefetchSpeechText, resetSpeechStateForTests } = await import('./speech');
const { transcribeViaWorker } = await import('./mediaVoice');

const BOOK = 'fA7kQ2mZ9xLp3Rt8Wv1N';

function stubFetch(answer: unknown) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Response.json(answer);
    }),
  );
  return calls;
}

afterEach(() => {
  resetSpeechStateForTests();
  vi.unstubAllGlobals();
});

describe('cook mode names its book to the Worker', () => {
  it('the readout sends the step text and the book id', async () => {
    const calls = stubFetch({ audio: btoa('pcm'), mimeType: 'audio/L16;codec=pcm;rate=24000', sampleRate: 24000 });
    prefetchSpeechText('מקפלים את הקצפת לתוך השוקולד.', 3, BOOK);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ url: 'https://worker.test.example/ai/tts', body: { text: 'שלב 3: מקפלים את הקצפת לתוך השוקולד.', familyId: BOOK } });
  });
  it('without a book id the body is as before (text only)', async () => {
    const calls = stubFetch({ audio: btoa('pcm') });
    prefetchSpeechText('טורפים ביצים.', 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ text: 'שלב 1: טורפים ביצים.' });
  });
  it('the voice fallback sends the clip and the book id', async () => {
    const calls = stubFetch({ transcript: 'הבא' });
    expect(await transcribeViaWorker('UklGRg==', BOOK)).toBe('הבא');
    expect(calls).toEqual([{ url: 'https://worker.test.example/ai/voice', body: { audio: 'UklGRg==', familyId: BOOK } }]);
  });
});
