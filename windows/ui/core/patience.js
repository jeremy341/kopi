// Native calls (through kopi itself) answer in seconds. One that never answers must not hold a lookup
// forever, so every such call is given up on after a while.

export const NATIVE_PATIENCE = 6_000;

/** The promise's answer, or null if it has not settled after `ms`. The timer never outlives the call. */
export function within(promise, ms = NATIVE_PATIENCE) {
  let timer;
  const limit = new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
