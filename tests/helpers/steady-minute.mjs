/* The snapshot fingerprint holds the current minute (lib/contexts/library/operations.js), so a test that compares two snapshots fails whenever the minute turns
   between them. This puts Date.now at the first second of a minute for the rest of test `t` and lets it run on from there: time still passes, so nothing that
   waits for a deadline stands still, and the minute cannot turn for 59 seconds. */
export function steadyMinute(t) {
  const real = Date.now.bind(Date);
  const from = real();
  const base = Math.floor(from / 60000) * 60000 + 1000;
  t.mock.method(Date, 'now', () => base + (real() - from));
}
