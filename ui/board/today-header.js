import { formatDateTime, joinMeta } from '../format.js';

/** Local date and weekday heading for the Today board view (e.g. "11月8日 · 星期日" / "November 8 · Sunday"). */
export function formatTodayHeading(today) {
  const [y, m, d] = String(today || '').split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  const date = new Date(y, m - 1, d, 12, 0, 0);
  return joinMeta([
    formatDateTime(date, 'monthDay'),
    formatDateTime(date, 'weekdayLong'),
  ]);
}
