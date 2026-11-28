// TAP tempo (bilet 13, spec §5f) — czysta logika bez DOM.
// BPM to średnia z maksymalnie 4 ostatnich interwałów; pauza > 2 s restartuje próbę.

/** Minimalna liczba ticków, od której liczymy BPM. */
export const MIN_TAPS = 3;

/** Liczba najnowszych interwałów uwzględnianych w ruchomej średniej. */
const MAX_INTERVALS = 4;

/** Pauza między tickami, po której traktujemy tap jako nową próbę. */
export const RESET_AFTER_MS = 2000;

/**
 * BPM ze znaczników czasu (ms) — średnia interwału, zaokrąglona.
 * @param {number[]} times
 * @returns {number | null}
 */
export function bpmFromTaps(times) {
  if (!Array.isArray(times) || times.length < MIN_TAPS) return null;
  const intervals = [];
  const recentTimes = times.slice(-(MAX_INTERVALS + 1));
  for (let i = 1; i < recentTimes.length; i++) {
    const delta = recentTimes[i] - recentTimes[i - 1];
    if (delta > 0) intervals.push(delta);
  }
  if (intervals.length === 0) return null;
  const mean = intervals.reduce((sum, ms) => sum + ms, 0) / intervals.length;
  const bpm = Math.round(60000 / mean);
  return Number.isFinite(bpm) && bpm > 0 ? bpm : null;
}

/**
 * @param {{ now?: () => number, resetAfterMs?: number }} [opts]
 */
export function createTapTempo({
  now = () => performance.now(),
  resetAfterMs = RESET_AFTER_MS,
} = {}) {
  /** @type {number[]} */
  let times = [];
  let tapCount = 0;

  return {
    /**
     * Rejestruje tick. Zwraca aktualne BPM (null przed 3. tickiem).
     * @returns {{ bpm: number | null, taps: number }}
     */
    tap() {
      const at = now();
      if (times.length > 0 && at - times[times.length - 1] > resetAfterMs) {
        times = [];
        tapCount = 0;
      }
      times.push(at);
      tapCount += 1;
      if (times.length > MAX_INTERVALS + 1) times.shift();
      return { bpm: bpmFromTaps(times), taps: tapCount };
    },
    /** Restart od zera (retry). */
    reset() {
      times = [];
      tapCount = 0;
    },
    get bpm() {
      return bpmFromTaps(times);
    },
    get taps() {
      return times.length;
    },
  };
}
