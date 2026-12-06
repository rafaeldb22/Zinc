/** The «Ok Jarvis» stand-by logic, kept apart from the microphone so it can be tested. */
import { extractWake } from "./speech";

export const AWAKE_MS = 10_000;          // after a bare «Ok Jarvis», the next thing said is the request
export const WAKE_MIN_SPEECH_MS = 800;   // in stand-by, shorter sounds never reach whisper (clicks, coughs, a word from the TV)
export const WAKE_MISSES = 8;            // this many phrases in a row without the wake word...
export const WAKE_REST_MS = 20_000;      // ...and it stops transcribing for a while (TV, a conversation in the room)

export type WakeResult =
  | { kind: "ignore" }                              // not for Jarvis: thrown away
  | { kind: "arm"; until: number }                  // only «Ok Jarvis»: the next phrase is the request
  | { kind: "send"; text: string; recheck: boolean }; // a request; `recheck` = hear it again with the better model

/** What to do with a transcription. `standby` is false while the window after a bare «Ok Jarvis» is open. */
export function decideWake(o: { text: string; standby: boolean; now: number; small: string; main: string }): WakeResult {
  if (!o.standby) return { kind: "send", text: o.text, recheck: false };
  const rest = extractWake(o.text);
  if (rest === null) return { kind: "ignore" };
  if (!rest) return { kind: "arm", until: o.now + AWAKE_MS };
  return { kind: "send", text: rest, recheck: o.small !== o.main };
}

/** The better model's second hearing: its request if it also starts with the wake word, else keep the first one. */
export const recheckWake = (again: string, first: string) => extractWake(again) || first;

/** Stops transcribing for a while after too many phrases in a row that were not for Jarvis. */
export class WakeGate {
  private misses = 0; private restUntil = 0;
  allow(now: number) { return now >= this.restUntil; }
  miss(now: number) { if (++this.misses >= WAKE_MISSES) { this.misses = 0; this.restUntil = now + WAKE_REST_MS; } }
  hit() { this.misses = 0; this.restUntil = 0; }
}
