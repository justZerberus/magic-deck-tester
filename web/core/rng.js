// Seeded randomness. The seed lives in the game state, so every device and every replay gets the same result.
// Never use Math.random in the core.

/** Next float in [0, 1) from s.rng (mulberry32). */
export function rand(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const int = (s, n) => Math.floor(rand(s) * n);

/** Fisher–Yates, in place. */
export function shuffle(s, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = int(s, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
