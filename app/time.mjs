const HOUR = 3600000;

// UTC+8, with a day beginning at 04:00: UTC + 8h - 4h.
// Deliberately independent of the Windows timezone and daylight saving time.
export function businessDate(now = new Date()) {
  return new Date(now.getTime() + 4 * HOUR).toISOString().slice(0, 10);
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function dayWindow(date) {
  if (!isDate(date)) throw new Error('无效日期');
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { start: `${date}T04:00:00+08:00`, end: `${next.toISOString().slice(0, 10)}T04:00:00+08:00` };
}
