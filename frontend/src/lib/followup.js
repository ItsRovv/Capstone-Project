// Follow-up interval suggestions, based on the visit just completed.
// These are starting suggestions only — the prescriber can always override.

const DAY = 86400000;

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

const TRIMESTER_WEEKS = { '1': 4, '2': 4, '3': 2 }; // early ANC monthly, late ANC closer

export function suggestNextVisit(type, { visitDate, trimester, visitNo } = {}) {
  if (!visitDate) return { date: null, label: null };
  if (type === 'prenatal') {
    // ANC schedule: roughly monthly through mid-pregnancy, then every 2 weeks,
    // weekly near term. trimester drives the gap.
    const weeks = TRIMESTER_WEEKS[String(trimester)] ?? 4;
    return { date: addDays(visitDate, weeks * 7), label: `~every ${weeks} weeks` };
  }
  if (type === 'postnatal') {
    // Postpartum visits: around day 3-4, day 7, then ~6 weeks.
    const no = Number(visitNo) || 1;
    const days = no <= 1 ? 4 : no === 2 ? 3 : 33;
    return { date: addDays(visitDate, days), label: `postnatal visit ${no + 1}` };
  }
  // Normal consultation — routine short-interval follow-up.
  return { date: addDays(visitDate, 14), label: '~2 weeks' };
}
