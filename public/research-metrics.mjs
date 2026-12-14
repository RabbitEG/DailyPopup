const MIN_DOCUMENTS = 20;
const MIN_SHARE_CHANGE = 0.001; // 0.10 percentage points
const MIN_TREND_RATIO = 1.25;
const MAX_EMERGING_BASELINE_SHARE = 0.005;
const MIN_EMERGING_RATIO = 1.5;
const STATE_ORDER = ['emerging', 'rising', 'falling', 'steady'];

function monthStart(month, offset = 0) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1));
}

function period(months) {
  if (!months.length) return { from: null, to: null, total: 0, months: [] };
  const last = months.at(-1).month;
  const to = new Date(monthStart(last, 1).getTime() - 1).toISOString().slice(0, 10);
  return {
    from: `${months[0].month}-01`, to,
    total: months.reduce((sum, month) => sum + month.total, 0),
    months: months.map(month => month.month)
  };
}

function countBounds(month, id) {
  const count = month.counts.get(id);
  return count === undefined ? { lower: 0, upper: Math.min(month.cutoff, month.total) } : { lower: count, upper: count };
}

function summarize(months, id, total) {
  let lower = 0;
  let upper = 0;
  let observedMonths = 0;
  for (const month of months) {
    const bounds = countBounds(month, id);
    lower += bounds.lower;
    upper += bounds.upper;
    if (bounds.lower > 0) observedMonths++;
  }
  return { lower, upper, lowerShare: lower / total, upperShare: upper / total, observedMonths, exact: lower === upper };
}

function meetsIncrease(before, after, ratio) {
  // Comparing fractions can round an exact threshold down by a few bits.
  return after - before + Number.EPSILON >= MIN_SHARE_CHANGE
    && after + Number.EPSILON >= ratio * before;
}

function classify(baseline, recent, windowMonths) {
  // A low-base trend must hold even at the highest possible baseline share.
  if (baseline.upperShare <= MAX_EMERGING_BASELINE_SHARE
    && recent.lower >= MIN_DOCUMENTS
    && recent.observedMonths >= Math.min(windowMonths, 2)
    && meetsIncrease(baseline.upperShare, recent.lowerShare, MIN_EMERGING_RATIO)) return 'emerging';

  if (!baseline.exact || !recent.exact) return 'steady';
  if (recent.lower >= MIN_DOCUMENTS && meetsIncrease(baseline.lowerShare, recent.lowerShare, MIN_TREND_RATIO)) return 'rising';
  if (baseline.lower >= MIN_DOCUMENTS && meetsIncrease(recent.lowerShare, baseline.lowerShare, MIN_TREND_RATIO)) return 'falling';
  return 'steady';
}

/** Order directional rows by the share change, using guaranteed change for low-base rows. */
export function researchOrder(a, b) {
  const stateOrder = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (stateOrder) return stateOrder;
  if (a.state === 'rising' || a.state === 'emerging') {
    return b.deltaLower - a.deltaLower || b.recentLower - a.recentLower || a.id.localeCompare(b.id);
  }
  if (a.state === 'falling') {
    return a.deltaUpper - b.deltaUpper || b.baselineLower - a.baselineLower || a.id.localeCompare(b.id);
  }
  return b.recentLower - a.recentLower || b.baselineLower - a.baselineLower || a.id.localeCompare(b.id);
}

export function rankResearch(snapshot, domainId, windowMonths = 3) {
  const unavailable = { baseline: period([]), recent: period([]), rows: [] };
  const domain = snapshot?.domains?.find(candidate => candidate.id === domainId);
  if (!domain || ![1, 3, 6, 12, 24].includes(windowMonths)) return unavailable;

  const months = [...domain.months].sort((a, b) => a.month.localeCompare(b.month))
    .map(month => ({ ...month, counts: new Map(month.terms) }));
  const latest = months.findLast(month => !month.partial);
  if (!latest) return unavailable;
  const byMonth = new Map(months.map(month => [month.month, month]));
  const comparison = [];
  for (let offset = 1 - 2 * windowMonths; offset <= 0; offset++) {
    const calendarMonth = monthStart(latest.month, offset).toISOString().slice(0, 7);
    const month = byMonth.get(calendarMonth);
    // Do not compare windows that silently skip a gap or a partial month.
    if (!month || month.partial) return unavailable;
    comparison.push(month);
  }

  const baselineMonths = comparison.slice(0, windowMonths);
  const recentMonths = comparison.slice(windowMonths);
  const baseline = period(baselineMonths);
  const recent = period(recentMonths);
  if (!baseline.total || !recent.total) return { baseline, recent, rows: [] };

  // Keep older keywords discoverable without moving either comparison window.
  const ids = new Set(months.flatMap(month => [...month.counts.keys()]));
  const rows = [...ids].map(id => {
    const before = summarize(baselineMonths, id, baseline.total);
    const after = summarize(recentMonths, id, recent.total);
    const exact = before.exact && after.exact;
    return {
      id, name: snapshot.terms[id] ?? id,
      state: classify(before, after, windowMonths),
      windowObserved: before.lower > 0 || after.lower > 0,
      baselineCount: before.exact ? before.lower : null,
      baselineLower: before.lower, baselineUpper: before.upper,
      recentCount: after.exact ? after.lower : null,
      recentLower: after.lower, recentUpper: after.upper,
      baselineShare: before.exact ? before.lowerShare : null,
      recentShare: after.exact ? after.lowerShare : null,
      delta: exact ? after.lowerShare - before.lowerShare : null,
      deltaLower: after.lowerShare - before.upperShare,
      deltaUpper: after.upperShare - before.lowerShare,
      ratio: exact && before.lower > 0 ? after.lowerShare / before.lowerShare : null,
      series: months.map(month => {
        const { lower, upper } = countBounds(month, id);
        const count = lower === upper ? lower : null;
        return { month: month.month, count, upper, share: count !== null && month.total ? count / month.total : null, partial: month.partial };
      })
    };
  }).sort(researchOrder);
  return { baseline, recent, rows };
}
