import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at } from './test-helpers';
import { resetSpeakingGate, speakingEnded, speakingStarted } from './speakingGate';
import { createVoiceControl, matchCommand } from './voice';

describe('matchCommand', () => {
  it.each([
    ['הבא', 'next'],
    ['הבאה', 'next'],
    ['קדימה', 'next'],
    ['הקודם', 'prev'],
    ['הקודמת', 'prev'],
    ['אחורה', 'prev'],
    ['next', 'next'],
    ['back', 'prev'],
    ['previous', 'prev'],
    ['NEXT', 'next'],
    ['Previous', 'prev'],
    ['  הבא  ', 'next'],
    ['הבא.', 'next'],
    ['"הקודם"', 'prev'],
    ['next!', 'next'],
    ['go back', 'prev'],
    ['לשלב הבא', 'next'],
    ['בבקשה תעבור לשלב הבא עכשיו', 'next'],
    ['הַבָּא', 'next'], // niqqud
    ['הַקּוֹדֵם', 'prev'],
    ['קָדִימָה', 'next'],
  ])('%s -> %s', (t, expected) => {
    expect(matchCommand(t)).toBe(expected);
  });

  it.each([
    ['חזרה', 'prev'],
    ['חַזָּרָה', 'prev'], // niqqud
    ['סיום', 'finish'],
    ['סיים', 'finish'],
    ['סיימתי', 'finish'],
    ['סיימנו', 'finish'],
    ['לסיים', 'finish'],
    ['יציאה', 'finish'],
    ['עצור', 'finish'],
    ['סִיּוּם', 'finish'], // niqqud
    ['סִיַּמְתִּי', 'finish'], // niqqud
    ['finish', 'finish'],
    ['stop', 'finish'],
    ['FINISH!', 'finish'],
    ['תקריא', 'read'],
    ['תקריאי', 'read'],
    ['הקרא', 'read'],
    ['הקריאי', 'read'],
    ['קרא', 'read'],
    ['קראי', 'read'],
    ['read', 'read'],
    ['READ!', 'read'],
    ['קְרָא', 'read'], // niqqud
    ['תקריא לי את השלב', 'read'],
    ['הלאה', 'next'],
    ['לאחור', 'prev'],
    ['חזור', 'prev'],
    ['הקראה', 'read'],
    ['תקרא', 'read'],
    ['לקרוא', 'read'],
    ['מרכיבים', 'ingredients'],
    ['רכיבים', 'ingredients'],
    ['המרכיבים', 'ingredients'],
    ['מצרכים', 'ingredients'],
    ['סמן', 'check'],
    ['תסמן', 'check'],
    ['סמן לי את המרכיבים', 'ingredients'],
    ['המשך', 'next'],
    ['תמשיך', 'next'],
    ['להמשיך', 'next'],
    ['בטל סימון', 'uncheck'],
    ['בטל את הסימון', 'uncheck'],
    ['ביטול סימון', 'uncheck'],
    ['נקה סימון', 'uncheck'],
    ['uncheck', 'uncheck'],
    ['סמן בטל סימון', 'uncheck'],
    ['בטל סימון סמן', 'check'],
  ])('%s -> %s', (t, expected) => {
    expect(matchCommand(t)).toBe(expected);
  });

  it('finish words are whole words only', () => {
    for (const t of ['עצירה', 'מסיים', 'stopper', 'finished', 'done']) expect(matchCommand(t)).toBeNull();
  });

  it('the last command word wins', () => {
    expect(matchCommand('סיום הבא')).toBe('next');
    expect(matchCommand('הבא סיום')).toBe('finish');
    expect(matchCommand('עצור חזרה')).toBe('prev');
    expect(matchCommand('חזרה אחורה')).toBe('prev');
    expect(matchCommand('הבא הקודם')).toBe('prev');
    expect(matchCommand('הקודם הבא')).toBe('next');
    expect(matchCommand('next back')).toBe('prev');
    expect(matchCommand('back next')).toBe('next');
    // "אחורה" in a 4-word sentence is not a command any more (see the short-utterance rule), so "הבא" is the last one.
    expect(matchCommand('לא הבא אלא אחורה')).toBe('next');
    expect(matchCommand('הבא הבא הבא')).toBe('next');
  });

  it.each(['', '   ', 'שלום', 'קדימונה', 'nextly', 'background', 'previously', 'הבאתי קמח', '12345', '!!!'])(
    'no command in %j',
    (t) => {
      expect(matchCommand(t)).toBeNull();
    },
  );

  describe('vocabulary for continuous listening in a family kitchen', () => {
    // Removed: ordinary words that came up in kitchen talk ("אבא" = dad, "שוב" = again, "לפני" = before...).
    it.each(['אבא', 'אבה', 'הבה', 'עבור', 'לפני', 'קודם', 'קודמת', 'שוב', 'תגיד'])('the removed word %s is no command', (w) => {
      expect(matchCommand(w)).toBeNull();
    });

    it.each([
      'אבא בא לאכול',
      'עבור המשפחה כולה',
      'הוצאתי את זה לפני שעה',
      'קודם נערבב ואחר כך נאפה',
      'ניסיתי שוב והצלחתי',
      'תגיד לאמא שהאוכל מוכן',
    ])('ordinary kitchen talk %j is no command', (t) => {
      expect(matchCommand(t)).toBeNull();
    });

    it.each([
      ['עצור', 'finish'],
      ['סיים', 'finish'],
      ['סיום', 'finish'],
      ['יציאה', 'finish'],
      ['צא', 'finish'],
      ['סיום.', 'finish'],
      ['"עצור"', 'finish'],
      ['עֲצוֹר', 'finish'], // niqqud
      ['אוקיי עצור', 'finish'], // two words
      ['stop', 'finish'],
      ['please stop', 'finish'],
      ['חזרה', 'prev'],
      ['תחזור', 'prev'],
      ['הקודם', 'prev'],
      ['לשלב הקודם', 'prev'],
      ['go back', 'prev'],
    ])('the short utterance %j is %s', (t, expected) => {
      expect(matchCommand(t)).toBe(expected);
    });

    it.each([
      'סיימתי לחתוך את הבצל',
      'אוקיי סיימתי עם הבצק, עצור',
      'אפשר לעצור את הרוטב רגע',
      'סיום הארוחה בעוד עשר דקות',
      'יציאה מהמטבח בבקשה',
      'צא מהמטבח עם הכלב',
      'תעשה חזרה בבקשה',
      'בוא נחזור לשלב הקודם',
      'הילדים רצים אחורה',
      'stop the mixer now',
      'go back to the oven',
    ])('finish and prev words inside the longer sentence %j are no command', (t) => {
      expect(matchCommand(t)).toBeNull();
    });

    it('the short-utterance rule is about finish and prev only: next, read, ingredients and check still work in a sentence', () => {
      expect(matchCommand('אפשר לעבור לשלב הבא עכשיו בבקשה')).toBe('next');
      expect(matchCommand('בבקשה תקריא לי את השלב הזה')).toBe('read');
      expect(matchCommand('סמן לי את המרכיבים בבקשה')).toBe('ingredients');
      expect(matchCommand('אוקיי תסמן את מה שהשתמשנו עד עכשיו')).toBe('check');
    });

    it('timer and uncheck commands are not cut by the rule: they are two-word commands that work in a sentence', () => {
      expect(matchCommand('בבקשה תעצור את הטיימר עכשיו')).toBe('timer-stop');
      expect(matchCommand('אוקיי עכשיו בטל את הסימון של הקמח')).toBe('uncheck');
    });

    it('whitespace and punctuation do not count as words', () => {
      expect(matchCommand('  ,  עצור  ... ')).toBe('finish');
      expect(matchCommand('עצור, ')).toBe('finish');
    });
  });

  describe('timer commands', () => {
    it.each([
      ['הפעל טיימר', 'timer-start'],
      ['טיימר', 'timer-start'],
      ['הפעילי טיימר', 'timer-start'],
      ['התחל טיימר', 'timer-start'],
      ['המשך טיימר', 'timer-start'], // resumes a paused one
      ['המשיכי טיימר', 'timer-start'],
      ['עצור טיימר', 'timer-stop'],
      ['עצרי טיימר', 'timer-stop'],
      ['בטל טיימר', 'timer-stop'],
      ['אפס טיימר', 'timer-stop'],
      ['השהה טיימר', 'timer-pause'],
      ['השהי טיימר', 'timer-pause'],
    ])('%s -> %s', (t, expected) => {
      expect(matchCommand(t)).toBe(expected);
    });

    it('works inside a sentence, with punctuation and with the article', () => {
      expect(matchCommand('בבקשה תפעיל טיימר עכשיו')).toBe('timer-start');
      expect(matchCommand('אפשר להפעיל טיימר?')).toBe('timer-start');
      expect(matchCommand('אוקיי, עצור טיימר.')).toBe('timer-stop');
      expect(matchCommand('עצור את הטיימר')).toBe('timer-stop');
      expect(matchCommand('השהה את הטיימר בבקשה')).toBe('timer-pause');
      expect(matchCommand('"השהה, טיימר"')).toBe('timer-pause');
    });

    it('strips niqqud before matching', () => {
      expect(matchCommand('הַפְעֵל טַיְימֶר')).toBe('timer-start');
      expect(matchCommand('עֲצוֹר טַיימֶר')).toBe('timer-stop');
      expect(matchCommand('הַשְׁהֵה טַיימֶר')).toBe('timer-pause');
    });

    it('takes mixed English (the phone often writes the word in Latin letters)', () => {
      expect(matchCommand('start timer')).toBe('timer-start');
      expect(matchCommand('Timer')).toBe('timer-start');
      expect(matchCommand('stop timer')).toBe('timer-stop');
      expect(matchCommand('cancel timer')).toBe('timer-stop');
      expect(matchCommand('pause timer')).toBe('timer-pause');
      expect(matchCommand('resume timer')).toBe('timer-start');
      expect(matchCommand('הפעל timer')).toBe('timer-start');
      expect(matchCommand('עצור timer')).toBe('timer-stop');
      expect(matchCommand('PAUSE TIMER!')).toBe('timer-pause');
    });

    it('"עצור טיימר" does NOT end cooking, while a bare "עצור", "סיים" or "סיום" still does', () => {
      expect(matchCommand('עצור טיימר')).toBe('timer-stop');
      expect(matchCommand('stop timer')).toBe('timer-stop');
      expect(matchCommand('עצור')).toBe('finish');
      expect(matchCommand('סיים')).toBe('finish');
      expect(matchCommand('סיום')).toBe('finish');
      expect(matchCommand('stop')).toBe('finish');
      // Not directly followed by the timer word: the old meaning stays.
      expect(matchCommand('עצור הכול')).toBe('finish');
    });

    it('the last command wins across timer and step commands', () => {
      expect(matchCommand('הפעל טיימר הבא')).toBe('next');
      expect(matchCommand('הבא הפעל טיימר')).toBe('timer-start');
      expect(matchCommand('השהה טיימר הפעל טיימר')).toBe('timer-start');
      expect(matchCommand('הפעל טיימר עצור טיימר')).toBe('timer-stop');
      expect(matchCommand('עצור טיימר סיום')).toBe('timer-stop'); // 3 words: "סיום" is too long an utterance to finish
      expect(matchCommand('הבא סיום')).toBe('finish');
      expect(matchCommand('סיום עצור טיימר')).toBe('timer-stop');
      expect(matchCommand('הקודם עצור טיימר')).toBe('timer-stop');
    });

    it('the article form alone is not a command (it shows up in ordinary sentences)', () => {
      expect(matchCommand('הטיימר הסתיים')).toBeNull();
      expect(matchCommand('כמה זמן נשאר בטיימר')).toBeNull();
      expect(matchCommand('טיימרים')).toBeNull();
      expect(matchCommand('timers')).toBeNull();
    });

    it('a verb without the timer word is not a timer command', () => {
      for (const t of ['הפעל', 'השהה', 'בטל', 'אפס']) expect(matchCommand(t)).toBeNull();
      // Bare "המשך" advances to the next step; with "טיימר" it still resumes the timer.
      expect(matchCommand('המשך')).toBe('next');
      expect(matchCommand('המשך טיימר')).toBe('timer-start');
    });
  });

  it('handles a very long transcript', () => {
    const long = 'ערבבו את הבצק '.repeat(20000);
    expect(matchCommand(long)).toBeNull();
    expect(matchCommand(long + ' הבא')).toBe('next');
  });
});

interface FakeRecInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  started: number;
  stopped: number;
  aborted: number;
  onresult: ((e: unknown) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
  emit(...transcripts: string[]): void;
  end(): void;
  fail(error: string): void;
}

function makeFake() {
  const instances: FakeRecInstance[] = [];
  class FakeRec implements FakeRecInstance {
    lang = '';
    continuous = false;
    interimResults = true;
    started = 0;
    stopped = 0;
    aborted = 0;
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    running = false;
    constructor() {
      instances.push(this);
    }
    start() {
      if (this.running) throw new Error('InvalidStateError');
      this.running = true;
      this.started++;
    }
    stop() {
      this.stopped++;
      this.running = false;
      this.onend?.();
    }
    abort() {
      this.aborted++;
      this.running = false;
      this.onend?.();
    }
    emit(...transcripts: string[]) {
      const results = transcripts.map((t) => Object.assign([{ transcript: t, confidence: 1 }], { isFinal: true }));
      this.onresult?.({ resultIndex: 0, results });
    }
    end() {
      this.running = false;
      this.onend?.();
    }
    fail(error: string) {
      this.onerror?.({ error });
    }
  }
  return { FakeRec, instances };
}

describe('createVoiceControl', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is unsupported (and inert) without SpeechRecognition', () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    const cb = vi.fn();
    const v = createVoiceControl(cb);
    expect(v.supported).toBe(false);
    expect(v.listening).toBe(false);
    expect(() => v.start()).not.toThrow();
    expect(() => v.stop()).not.toThrow();
    expect(v.listening).toBe(false);
  });

  it('detects the webkit-prefixed constructor on globalThis', () => {
    const { FakeRec, instances } = makeFake();
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', FakeRec);
    const v = createVoiceControl(vi.fn());
    expect(v.supported).toBe(true);
    v.start();
    expect(instances).toHaveLength(1);
  });

  it('is off until start() is called', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    expect(v.supported).toBe(true);
    expect(v.listening).toBe(false);
    expect(instances).toHaveLength(0);
  });

  it('starts a continuous he-IL recognition', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    const rec = at(instances, 0);
    expect(rec.lang).toBe('he-IL');
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(rec.maxAlternatives).toBe(5);
    expect(rec.started).toBe(1);
    expect(v.listening).toBe(true);
  });

  it('matches commands from alternative hypotheses and fires interim commands once per utterance', () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    const rec = at(instances, 0);
    // Interim result matches immediately, final confirmation for same resultIndex does not duplicate.
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא' }], { isFinal: false })] });
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא' }], { isFinal: true })] });
    // Secondary alternative matches when primary hypothesis does not.
    rec.onresult?.({
      resultIndex: 1,
      results: [
        Object.assign([{ transcript: 'הבא' }], { isFinal: true }),
        Object.assign([{ transcript: 'הממ' }, { transcript: 'הקודם' }], { isFinal: true }),
      ],
    });
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['next', 'prev']);
  });

  it('fires each new navigation command appended to a single continuous interim result (iOS Safari behavior) and repeats', () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    const rec = at(instances, 0);
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא' }], { isFinal: false })] });
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא הבא' }], { isFinal: false })] });
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא הבא הלאה' }], { isFinal: false })] });
    // Final emission of the same transcript should not duplicate.
    rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'הבא הבא הלאה' }], { isFinal: true })] });
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['next', 'next', 'next']);
  });

  describe('interim results (0.17.1 interimResults = true)', () => {
    const send = (rec: FakeRecInstance, index: number, transcript: string, isFinal: boolean) => {
      const results = Array.from({ length: index + 1 }, (_, i) => (i === index ? Object.assign([{ transcript }], { isFinal }) : Object.assign([], { isFinal: true })));
      rec.onresult?.({ resultIndex: index, results });
    };
    const setup = () => {
      const { FakeRec, instances } = makeFake();
      const cb = vi.fn();
      const v = createVoiceControl(cb, { Recognition: FakeRec });
      v.start();
      return { cb, v, rec: at(instances, 0), fired: () => cb.mock.calls.map((c) => c[0]) };
    };

    it('interim "המשך" then final "המשך טיימר" fires only timer-start (never next)', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'המשך', false);
      vi.advanceTimersByTime(300); // less than the hold
      send(rec, 0, 'המשך טיימר', true);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual(['timer-start']);
    });

    it('interim "המשך" that grows into "המשך טיימר" cancels the hold, and only the final fires', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'המשך', false);
      vi.advanceTimersByTime(400);
      send(rec, 0, 'המשך טיימר', false);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual([]);
      send(rec, 0, 'המשך טיימר', true);
      expect(fired()).toEqual(['timer-start']);
    });

    it('a lone interim "המשך" is held for ~600ms, then moves on once; the final does not repeat it', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'המשך', false);
      vi.advanceTimersByTime(599);
      expect(fired()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(fired()).toEqual(['next']);
      send(rec, 0, 'המשך', true);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual(['next']);
    });

    it('a final "המשך" fires at once and the pending hold does not fire it a second time', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'המשך', false);
      send(rec, 0, 'המשך', true);
      expect(fired()).toEqual(['next']);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual(['next']);
    });

    it('interim "עצור" then final "עצור טיימר" fires only timer-stop, never finish', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'עצור', false);
      vi.advanceTimersByTime(300);
      send(rec, 0, 'עצור טיימר', false);
      send(rec, 0, 'עצור טיימר', true);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual(['timer-stop']);
    });

    it('a bare "עצור" finishes once, and only on the final result', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'עצור', false);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual([]);
      send(rec, 0, 'עצור', true);
      expect(fired()).toEqual(['finish']);
    });

    it('interim "הבא" fires next at once, and the final "הבא" does not fire it again', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'הבא', false);
      expect(fired()).toEqual(['next']);
      send(rec, 0, 'הבא', true);
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual(['next']);
    });

    it('prev and read also act on an interim result', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'הקודם', false);
      send(rec, 1, 'תקריא', false);
      expect(fired()).toEqual(['prev', 'read']);
    });

    it('finish, check, uncheck, ingredients and every timer command wait for the final result', () => {
      const { rec, fired } = setup();
      const spoken = ['סיימתי', 'סמן', 'בטל סימון', 'מרכיבים', 'הפעל טיימר', 'טיימר', 'השהה טיימר', 'עצור טיימר'];
      spoken.forEach((t, i) => send(rec, i, t, false));
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual([]);
      spoken.forEach((t, i) => send(rec, i, t, true));
      expect(fired()).toEqual(['finish', 'check', 'uncheck', 'ingredients', 'timer-start', 'timer-start', 'timer-pause', 'timer-stop']);
    });

    it('interim "הבא סמן" does not fire check, but the final fires it after the interim next', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'הבא', false);
      send(rec, 0, 'הבא סמן', false);
      expect(fired()).toEqual(['next']);
      send(rec, 0, 'הבא סמן', true);
      expect(fired()).toEqual(['next', 'check']);
    });

    it('stop() drops a pending hold', () => {
      const { rec, v, fired } = setup();
      send(rec, 0, 'המשך', false);
      v.stop();
      vi.advanceTimersByTime(5000);
      expect(fired()).toEqual([]);
    });

    it('Hebrew sentences with a niqqud interim "הַמְשֵׁךְ" are held like the plain word', () => {
      const { rec, fired } = setup();
      send(rec, 0, 'הַמְשֵׁךְ', false);
      expect(fired()).toEqual([]);
      send(rec, 0, 'הַמְשֵׁךְ טַיימֶר', true);
      expect(fired()).toEqual(['timer-start']);
    });
  });

  it('start twice does not start twice', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    v.start();
    expect(instances).toHaveLength(1);
    expect(at(instances, 0).started).toBe(1);
  });

  it('forwards matched commands and ignores other speech', () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    const rec = at(instances, 0);
    rec.emit('שלום לכולם');
    expect(cb).not.toHaveBeenCalled();
    rec.emit('הבא');
    rec.emit('הקודם');
    rec.emit('אפשר לעבור לשלב הבא');
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['next', 'prev', 'next']);
  });

  it('handles several results in one event, last command wins per result', () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    at(instances, 0).emit('next', 'back');
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['next', 'prev']);
  });

  it('only reads new results from resultIndex', () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    const rec = at(instances, 0);
    const results = ['הבא', 'הקודם'].map((t) => Object.assign([{ transcript: t, confidence: 1 }], { isFinal: true }));
    rec.onresult?.({ resultIndex: 1, results });
    expect(cb.mock.calls.map((c) => c[0])).toEqual(['prev']);
  });

  it('restarts after the engine ends on its own while enabled', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    at(instances, 0).end(); // browsers end recognition after a silence
    vi.advanceTimersByTime(1000);
    const total = instances.reduce((n, i) => n + i.started, 0);
    expect(total).toBe(2);
    expect(v.listening).toBe(true);
  });

  it('stop() ends listening and does not restart', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    v.stop();
    expect(v.listening).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(instances.reduce((n, i) => n + i.started, 0)).toBe(1);
    expect(() => v.stop()).not.toThrow();
  });

  it('can be started again after stop', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    v.stop();
    v.start();
    vi.advanceTimersByTime(1000);
    expect(v.listening).toBe(true);
    expect(instances.reduce((n, i) => n + i.started, 0)).toBe(2);
  });

  it('a stop() during the restart delay cancels the restart', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    at(instances, 0).end();
    v.stop();
    vi.advanceTimersByTime(5000);
    expect(instances.reduce((n, i) => n + i.started, 0)).toBe(1);
  });

  it('a denied microphone turns it off and reports the error', () => {
    const { FakeRec, instances } = makeFake();
    const onError = vi.fn();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec, onError });
    v.start();
    at(instances, 0).fail('not-allowed');
    at(instances, 0).end();
    vi.advanceTimersByTime(5000);
    expect(v.listening).toBe(false);
    expect(onError).toHaveBeenCalledWith('not-allowed');
    expect(instances.reduce((n, i) => n + i.started, 0)).toBe(1);
  });

  it('transient errors (no-speech, network, aborted) keep it going', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    at(instances, 0).fail('no-speech');
    at(instances, 0).end();
    vi.advanceTimersByTime(1000);
    expect(v.listening).toBe(true);
    expect(instances.reduce((n, i) => n + i.started, 0)).toBe(2);
  });

  it('gives up if the engine keeps dying immediately', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    v.start();
    for (let i = 0; i < 50 && v.listening; i++) {
      for (const inst of instances) if ((inst as unknown as { running: boolean }).running) inst.end();
      vi.advanceTimersByTime(400);
    }
    expect(v.listening).toBe(false);
    expect(instances.reduce((n, i) => n + i.started, 0)).toBeLessThan(20);
  });

  it('never throws when start() throws', () => {
    class Throwing {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult = null;
      onend = null;
      onerror = null;
      start() {
        throw new Error('InvalidStateError');
      }
      stop() {
        throw new Error('x');
      }
      abort() {
        throw new Error('x');
      }
    }
    const v = createVoiceControl(vi.fn(), { Recognition: Throwing as never });
    expect(() => v.start()).not.toThrow();
    expect(v.listening).toBe(false);
    expect(() => v.stop()).not.toThrow();
  });

  it('never throws when the constructor throws', () => {
    const Boom = function Boom() {
      throw new Error('no');
    };
    const v = createVoiceControl(vi.fn(), { Recognition: Boom as never });
    expect(() => v.start()).not.toThrow();
    expect(v.listening).toBe(false);
  });

  it('a throwing command handler does not break recognition', () => {
    const { FakeRec, instances } = makeFake();
    const v = createVoiceControl(
      () => {
        throw new Error('ui bug');
      },
      { Recognition: FakeRec },
    );
    v.start();
    expect(() => at(instances, 0).emit('הבא')).not.toThrow();
    expect(v.listening).toBe(true);
  });

  it('subscribe notifies about listening changes', () => {
    const { FakeRec } = makeFake();
    const v = createVoiceControl(vi.fn(), { Recognition: FakeRec });
    const cb = vi.fn();
    const off = v.subscribe(cb);
    v.start();
    v.stop();
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    v.start();
    expect(cb).toHaveBeenCalledTimes(2);
  });
});

describe('createVoiceControl while the app is speaking (self-triggering by text-to-speech)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    resetSpeakingGate();
  });
  afterEach(() => {
    resetSpeakingGate();
    vi.useRealTimers();
  });

  const send = (rec: FakeRecInstance, index: number, transcript: string, isFinal: boolean) => {
    const results = Array.from({ length: index + 1 }, (_, i) => (i === index ? Object.assign([{ transcript }], { isFinal }) : Object.assign([], { isFinal: true })));
    rec.onresult?.({ resultIndex: index, results });
  };
  const setup = () => {
    const { FakeRec, instances } = makeFake();
    const cb = vi.fn();
    const v = createVoiceControl(cb, { Recognition: FakeRec });
    v.start();
    return { v, rec: at(instances, 0), fired: () => cb.mock.calls.map((c) => c[0]) };
  };

  it('ignores final and interim results while the readout plays and for ~700ms after it', () => {
    const { rec, fired } = setup();
    speakingStarted();
    send(rec, 0, 'לצאת ממצב בישול? אמרו סיום שוב כדי לצאת', true);
    send(rec, 1, 'טיימר הופעל', true);
    send(rec, 2, 'הבא', false);
    send(rec, 2, 'הבא', true);
    speakingEnded();
    vi.advanceTimersByTime(699);
    send(rec, 3, 'סיום', true);
    expect(fired()).toEqual([]);
    vi.advanceTimersByTime(1);
    send(rec, 4, 'הבא', true);
    expect(fired()).toEqual(['next']);
  });

  it('the final result of a sentence the microphone heard during the readout stays ignored after the window', () => {
    const { rec, fired } = setup();
    speakingStarted();
    send(rec, 0, 'סיום', false); // the readout's own word, heard as an interim result
    speakingEnded();
    vi.advanceTimersByTime(5000); // the window is over
    send(rec, 0, 'סיום', true); // ...but the engine finalizes that same sentence only now
    expect(fired()).toEqual([]);
    // The next sentence is the person's.
    send(rec, 1, 'סיום', true);
    expect(fired()).toEqual(['finish']);
  });

  it('a held interim "המשך" does not fire if the readout starts during the hold', () => {
    const { rec, fired } = setup();
    send(rec, 0, 'המשך', false);
    vi.advanceTimersByTime(300);
    speakingStarted();
    vi.advanceTimersByTime(1000);
    expect(fired()).toEqual([]);
  });

  it('listens normally when nothing is spoken', () => {
    const { rec, fired } = setup();
    send(rec, 0, 'סיום', true);
    expect(fired()).toEqual(['finish']);
  });
});
