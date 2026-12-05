/**
 * "The app is talking" window. Auto-readout is on while the microphone listens, so the speaker's own
 * words ("סיום", "טיימר", a step that says "עצור את הערבול") would otherwise be heard as commands.
 * The readout (src/cook/speech.ts) opens the gate when audio starts and closes it ~700ms after it ends
 * (the room still echoes for a moment); the recognizers (voice.ts, mediaVoice.ts) ignore what they
 * hear while it is open.
 */

/** How long after the readout ends the microphone keeps ignoring what it hears. */
export const SPEAKING_TAIL_MS = 700;
/** A readout longer than this is assumed to have lost its end event, so the gate cannot stay shut forever. */
const MAX_SPEAKING_MS = 2 * 60_000;

/** Open utterances by id: a late "cancelled" event of an old utterance must not close a newer one. */
const open = new Map<number, number>();
let nextId = 1;
let quietUntil = 0;

/** An utterance began; pass the returned id to `speakingEnded`. */
export function speakingStarted(): number {
  const id = nextId++;
  open.set(id, Date.now());
  return id;
}

/** An utterance ended (without an id: the oldest open one). Starts the tail. */
export function speakingEnded(id?: number): void {
  const key = id ?? open.keys().next().value;
  if (key !== undefined) open.delete(key);
  quietUntil = Date.now() + SPEAKING_TAIL_MS;
}

/** The readout was cancelled: every open utterance is over. */
export function stopSpeakingGate(): void {
  if (open.size === 0) return;
  open.clear();
  quietUntil = Date.now() + SPEAKING_TAIL_MS;
}

/** True from the start of the readout until ~700ms after its end. */
export function isSpeakingNow(): boolean {
  const now = Date.now();
  for (const [id, at] of open) if (now - at > MAX_SPEAKING_MS) open.delete(id);
  return open.size > 0 || now < quietUntil;
}

/** Back to idle (tests). */
export function resetSpeakingGate(): void {
  open.clear();
  quietUntil = 0;
}
