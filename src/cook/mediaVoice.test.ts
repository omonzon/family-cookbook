import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMediaVoiceControl, encodeMonoWavBase64 } from './mediaVoice';
import { resetSpeakingGate, speakingEnded, speakingStarted } from './speakingGate';

describe('encodeMonoWavBase64', () => {
  it('encodes a valid RIFF/WAVE header and 16-bit mono PCM data', () => {
    const samples = new Float32Array(1600);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((i / 1600) * Math.PI * 2) * 0.5;
    }
    const b64 = encodeMonoWavBase64(samples, 48_000, 16_000);
    const raw = atob(b64);
    expect(raw.slice(0, 4)).toBe('RIFF');
    expect(raw.slice(8, 12)).toBe('WAVE');
    expect(raw.slice(12, 16)).toBe('fmt ');
    expect(raw.slice(36, 40)).toBe('data');
    // 1600 samples at 48kHz -> 533 samples at 16kHz -> 44 + 533*2 = 1110 bytes
    expect(raw.length).toBe(44 + 533 * 2);
  });
});

describe('createMediaVoiceControl', () => {
  it('reports unsupported when mediaDevices or AudioContext is missing', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const v = createMediaVoiceControl(vi.fn());
    expect(v.supported).toBe(false);
    vi.unstubAllGlobals();
  });
});


describe('createMediaVoiceControl while the app is speaking', () => {
  type Proc = { onaudioprocess: ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null };

  function setup(transcribe: (wav: string) => Promise<string>) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    resetSpeakingGate();
    const proc: Proc = { onaudioprocess: null };
    class FakeAudioContext {
      state = 'running';
      sampleRate = 16_000;
      destination = {};
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
      createScriptProcessor = vi.fn(() => Object.assign(proc, { connect: vi.fn(), disconnect: vi.fn() }));
      createGain = vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }));
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) } });
    const onCommand = vi.fn();
    const v = createMediaVoiceControl(onCommand, { transcribe });
    return { v, proc, onCommand };
  }

  const LOUD = new Float32Array(4096).fill(0.2);
  const QUIET = new Float32Array(4096);
  const chunk = (proc: Proc, samples: Float32Array) => proc.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });

  afterEach(() => {
    resetSpeakingGate();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A moment of the quiet room (the fallback first learns its level, S8), two loud chunks, then silence: one utterance. */
  async function sayOnce(proc: Proc) {
    for (let i = 0; i < 4; i += 1) chunk(proc, QUIET);
    chunk(proc, LOUD);
    chunk(proc, LOUD);
    await vi.advanceTimersByTimeAsync(500);
    chunk(proc, QUIET);
    await vi.advanceTimersByTimeAsync(0);
  }

  it('baseline: an utterance is recorded, uploaded and its command runs', async () => {
    const transcribe = vi.fn(async () => 'הבא');
    const { v, proc, onCommand } = setup(transcribe);
    v.start();
    await vi.advanceTimersByTimeAsync(0);
    await sayOnce(proc);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('next');
    v.stop();
  });

  it('does not record or upload during the readout and for ~700ms after it', async () => {
    const transcribe = vi.fn(async () => 'סיום');
    const { v, proc, onCommand } = setup(transcribe);
    v.start();
    await vi.advanceTimersByTimeAsync(0);

    speakingStarted();
    await sayOnce(proc);
    speakingEnded();
    await vi.advanceTimersByTimeAsync(300);
    await sayOnce(proc);
    expect(transcribe).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    await sayOnce(proc);
    expect(transcribe).toHaveBeenCalledTimes(1);
    v.stop();
  });

  it('speech that began before the readout is thrown away, not uploaded', async () => {
    const transcribe = vi.fn(async () => 'סיום');
    const { v, proc } = setup(transcribe);
    v.start();
    await vi.advanceTimersByTimeAsync(0);
    chunk(proc, LOUD); // an utterance is in progress...
    speakingStarted(); // ...and the app starts talking
    await vi.advanceTimersByTimeAsync(500);
    chunk(proc, QUIET);
    speakingEnded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(transcribe).not.toHaveBeenCalled();
    v.stop();
  });

  it('a transcript that comes back while the readout plays is dropped', async () => {
    let resolve: (t: string) => void = () => undefined;
    const transcribe = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const { v, proc, onCommand } = setup(transcribe);
    v.start();
    await vi.advanceTimersByTimeAsync(0);
    await sayOnce(proc);
    expect(transcribe).toHaveBeenCalledTimes(1);
    speakingStarted();
    resolve('סיום');
    await vi.advanceTimersByTimeAsync(0);
    expect(onCommand).not.toHaveBeenCalled();
    v.stop();
  });
});

// S8: in a noisy kitchen the fallback recorded at RMS 0.011 (about -39 dBFS), so a fan, a pan or
// people talking across the room sent a clip of up to 3.5 s every few seconds to Google.
describe('createMediaVoiceControl in a noisy kitchen (S8)', () => {
  type Proc = { onaudioprocess: ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null };
  /** 48 kHz, as phones and laptops record: one 4096-sample chunk is about 85 ms. */
  const RATE = 48_000;
  const CHUNK_MS = (4096 / RATE) * 1000;

  function setup(transcribe: (wav: string) => Promise<string> = async () => 'הבא') {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T18:00:00Z'));
    resetSpeakingGate();
    const proc: Proc = { onaudioprocess: null };
    class FakeAudioContext {
      state = 'running';
      sampleRate = RATE;
      destination = {};
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
      createScriptProcessor = vi.fn(() => Object.assign(proc, { connect: vi.fn(), disconnect: vi.fn() }));
      createGain = vi.fn(() => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }));
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) } });
    const onCommand = vi.fn();
    const spy = vi.fn(transcribe);
    const v = createMediaVoiceControl(onCommand, { transcribe: spy });
    return { v, proc, onCommand, transcribe: spy };
  }
  const level = (rms: number) => new Float32Array(4096).fill(rms);
  /** `ms` of sound at one level, chunk by chunk, with the clock moving as it would. */
  async function sound(proc: Proc, rms: number, ms: number) {
    for (let t = 0; t < ms; t += CHUNK_MS) {
      proc.onaudioprocess?.({ inputBuffer: { getChannelData: () => level(rms) } });
      await vi.advanceTimersByTimeAsync(CHUNK_MS);
    }
  }
  async function listen(v: ReturnType<typeof setup>['v'], proc: Proc) {
    v.start();
    await vi.advanceTimersByTimeAsync(0);
    await sound(proc, 0.002, 600); // the room before anyone speaks
  }
  /** A spoken command: 0.6 s loud toward the device, then a pause. */
  const command = async (proc: Proc, floor = 0.002) => {
    await sound(proc, 0.2, 600);
    await sound(proc, floor, 900);
  };

  afterEach(() => {
    resetSpeakingGate();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sound at RMS 0.02 (people talking across the room) is not recorded; a command toward the device is', async () => {
    const { v, proc, transcribe, onCommand } = setup();
    await listen(v, proc);
    await sound(proc, 0.02, 1500);
    await sound(proc, 0.002, 900);
    expect(transcribe).not.toHaveBeenCalled();
    await command(proc);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('next');
    v.stop();
  });

  it('a steady fan above the fixed threshold raises the bar with it: 20 s of fan send nothing, a command over it still goes', async () => {
    const { v, proc, transcribe } = setup();
    await listen(v, proc);
    await sound(proc, 0.06, 20_000);
    expect(transcribe).not.toHaveBeenCalled();
    await command(proc, 0.06);
    expect(transcribe).toHaveBeenCalledTimes(1);
    v.stop();
  });

  it('a single clang (one chunk, ~85 ms) is not a command', async () => {
    const { v, proc, transcribe } = setup();
    await listen(v, proc);
    await sound(proc, 0.5, CHUNK_MS);
    await sound(proc, 0.002, 1500);
    expect(transcribe).not.toHaveBeenCalled();
    v.stop();
  });

  it('sound that never pauses (a blender, music, a long conversation) is dropped, never sent', async () => {
    const { v, proc, transcribe } = setup();
    await listen(v, proc);
    await sound(proc, 0.2, 6000);
    await sound(proc, 0.002, 900);
    expect(transcribe).not.toHaveBeenCalled();
    v.stop();
  });

  it('a sent clip is at most 2.5 s long (a long command, then a pause)', async () => {
    const { v, proc, transcribe } = setup();
    await listen(v, proc);
    await sound(proc, 0.2, 1700); // "בבקשה הפעל טיימר"
    await sound(proc, 0.002, 900);
    expect(transcribe).toHaveBeenCalledTimes(1);
    const [wav] = transcribe.mock.calls[0] ?? [''];
    expect((atob(wav).length - 44) / 2 / 16_000).toBeLessThanOrEqual(2.5);
    v.stop();
  });

  it('sends at most 6 clips a minute, then waits for the minute to pass', async () => {
    const { v, proc, transcribe } = setup();
    await listen(v, proc);
    for (let i = 0; i < 10; i += 1) await command(proc); // 10 commands in 15 s
    expect(transcribe).toHaveBeenCalledTimes(6);
    await sound(proc, 0.002, 46_000);
    await command(proc);
    expect(transcribe).toHaveBeenCalledTimes(7);
    v.stop();
  });
});
