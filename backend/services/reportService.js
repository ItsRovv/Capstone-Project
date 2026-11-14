const Consultation = require('../models/Consultation');
const Pregnancy = require('../models/Pregnancy');
const Report = require('../models/Report');
const summaryService = require('./summaryService');
const db = require('../config/db');
const Admission = require('../models/Admission');

// Admissions, births, referrals and the most-used items for a period. Never blocks a report.
async function admissionStats(from, to) {
  try {
    const [stats, usage] = await Promise.all([Admission.statsForRange(from, to), Admission.itemUsageReport({ from, to })]);
    if (!stats) return null;
    return {
      ...stats,
      topItems: (usage || []).slice(0, 5).map((r) => ({ label: r.label, unit: r.unit, quantity: Number(r.total_quantity) }))
    };
  } catch (err) {
    console.warn('[reports] admission stats skipped:', err.message);
    return null;
  }
}

/**
 * Count occurrences and return sorted [value, count] pairs.
 */
function rankItems(items, topN = 5) {
  const counts = {};
  for (const item of items) {
    const key = String(item).trim();
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN);
}

/**
 * Find the busiest hour from a list of consultations.
 */
function peakHour(consultations) {
  const hourCounts = {};
  for (const c of consultations) {
    const hour = new Date(c.visit_date).getHours();
    hourCounts[hour] = (hourCounts[hour] || 0) + 1;
  }
  const sorted = Object.entries(hourCounts).sort((a, b) => b[1] - a[1]);
  return sorted.length > 0 ? { hour: Number(sorted[0][0]), count: sorted[0][1] } : null;
}

/**
 * Extract follow-up alerts from consultation notes.
 */
function extractFollowUps(consultations) {
  const alerts = [];
  const followUpPatterns = [
    /follow[-\s]?up[:\s]+(.+?)(?:\n|\.|$)/i,
    /return(?:\s+in)?[:\s]+(.+?)(?:\n|\.|$)/i,
    /next\s*visit[:\s]+(.+?)(?:\n|\.|$)/i,
    /come\s*back[:\s]+(.+?)(?:\n|\.|$)/i,
    /advised\s+to\s+return[:\s]+(.+?)(?:\n|\.|$)/i,
    /recheck[:\s]+(.+?)(?:\n|\.|$)/i,
    /see\s+you[:\s]+(.+?)(?:\n|\.|$)/i
  ];
  for (const c of consultations) {
    const text = `${c.raw_notes || ''} ${c.structured_notes || ''} ${c.prescription || ''}`;
    for (const pattern of followUpPatterns) {
      const match = text.match(pattern);
      if (match) {
        alerts.push({
          patient_id: c.patient_id,
          instruction: match[1].trim().slice(0, 120) // cap length
        });
        break; // only first match per consultation
      }
    }
  }
  return alerts;
}

/**
 * Build pregnancy tracking analytics for a given period.
 */
async function buildPregnancyAnalytics(dateISO, isWeekly, rangeStart, rangeEnd) {
  const pregnancies = isWeekly
    ? await Pregnancy.findByDateRange(rangeStart, rangeEnd)
    : await Pregnancy.findByDate(dateISO);

  const activePregnancies = await Pregnancy.findActive();

  // Group by trimester
  const trimesterCounts = { 1: 0, 2: 0, 3: 0 };
  for (const p of activePregnancies) {
    const t = Number(p.trimester);
    if (t >= 1 && t <= 3) trimesterCounts[t]++;
  }

  // Group by status
  const statusCounts = {};
  for (const p of activePregnancies) {
    const s = p.status || 'unknown';
    statusCounts[s] = (statusCounts[s] || 0) + 1;
  }

  // Upcoming EDDs (within next 30 days)
  const now = new Date();
  const thirtyDaysLater = new Date();
  thirtyDaysLater.setDate(thirtyDaysLater.getDate() + 30);
  const upcomingEDDs = activePregnancies
    .filter((p) => {
      if (!p.edd) return false;
      const edd = new Date(p.edd);
      return edd >= now && edd <= thirtyDaysLater;
    })
    .map((p) => ({
      patient_id: p.patient_id,
      edd: p.edd,
      weeks: p.weeks,
      trimester: p.trimester
    }))
    .sort((a, b) => new Date(a.edd) - new Date(b.edd));

  return {
    newRecords: pregnancies.length,
    activeTotal: activePregnancies.length,
    byTrimester: trimesterCounts,
    byStatus: statusCounts,
    upcomingEDDs
  };
}

/**
 * Build rich analytics from DB data for a given period.
 */
async function buildAnalytics(consultations, dateLabel, dateISO, prevDateISO, prevRange, reportRange) {
  const totalPatients = consultations.length;

  // ── New vs Returning patients ──
  let newPatients = 0;
  let returningPatients = 0;
  if (totalPatients > 0) {
    const patientIds = [...new Set(consultations.map((c) => c.patient_id))];
    const [firstVisits] = await db.query(
      `SELECT patient_id, to_char(MIN(visit_date::date), 'YYYY-MM-DD') AS first_visit
       FROM consultations
       WHERE patient_id IN (${patientIds.map(() => '?').join(',')})
       GROUP BY patient_id`,
      patientIds
    );
    const firstVisitMap = Object.fromEntries(firstVisits.map((r) => [r.patient_id, r.first_visit]));
    for (const pid of patientIds) {
      const fv = firstVisitMap[pid];
      // For ranged reports a "new" patient is one whose first-ever visit falls
      // inside the report window; for daily reports it must be the report date.
      const isNew = reportRange
        ? fv && fv >= reportRange.start && fv <= reportRange.end
        : fv === dateISO;
      if (isNew) newPatients++;
      else returningPatients++;
    }
  }

  // ── Top complaints & diagnoses ──
  const topComplaints = rankItems(consultations.map((c) => c.chief_complaint));
  const topDiagnoses = rankItems(consultations.map((c) => c.diagnosis));

  // ── Peak hour ──
  const busiestHour = peakHour(consultations);

  // ── Trend vs previous period ──
  let trend = null;
  if (prevRange) {
    const prevConsultations = await Consultation.findByDateRange(prevRange.start, prevRange.end);
    const prevTotal = prevConsultations.length;
    const change = prevTotal === 0
      ? (totalPatients > 0 ? 100 : 0)
      : Math.round(((totalPatients - prevTotal) / prevTotal) * 100);
    trend = { change, prevTotal, currentTotal: totalPatients };
  } else if (prevDateISO) {
    const prevConsultations = await Consultation.findByDate(prevDateISO);
    const prevTotal = prevConsultations.length;
    const change = prevTotal === 0
      ? (totalPatients > 0 ? 100 : 0)
      : Math.round(((totalPatients - prevTotal) / prevTotal) * 100);
    trend = { change, prevTotal, currentTotal: totalPatients };
  }

  // ── Follow-up alerts ──
  const followUpAlerts = extractFollowUps(consultations);

  // ── Pregnancy tracking ──
  const isWeekly = !!reportRange;
  const pregnancy = await buildPregnancyAnalytics(
    dateISO, isWeekly, reportRange?.start, reportRange?.end || dateISO
  );

  const admissions = await admissionStats(reportRange?.start || dateISO, reportRange?.end || dateISO);

  return {
    date: dateLabel,
    totalPatients,
    newPatients,
    returningPatients,
    topComplaints,
    topDiagnoses,
    peakHour: busiestHour,
    trend,
    followUpAlerts,
    pregnancy,
    admissions
  };
}

/**
 * Generate and persist a daily clinic report for the given date.
 * @param {string} date - 'YYYY-MM-DD'
 */
async function generateDailyReport(date) {
  const consultations = await Consultation.findByDate(date);

  const prev = new Date(date);
  prev.setDate(prev.getDate() - 1);
  const prevDateISO = prev.toISOString().split('T')[0];

  const analytics = await buildAnalytics(consultations, date, date, prevDateISO);
  const reportText = await summaryService.generateReport(analytics);

  const id = await Report.save({
    date,
    report_type: 'daily',
    summary_text: reportText,
    total_patients: consultations.length,
    metrics: analytics
  });

  return { id, report: reportText, metrics: analytics, total_patients: consultations.length, report_type: 'daily', date };
}

/**
 * Generate and persist a weekly clinic report for the 7-day window
 * ending on `endDate` (inclusive).
 * @param {string} endDate - 'YYYY-MM-DD'
 */
async function generateWeeklyReport(endDate) {
  const end = new Date(endDate);
  const start = new Date(end);
  start.setDate(start.getDate() - 6); // 7-day inclusive window
  const startISO = start.toISOString().split('T')[0];

  const consultations = await Consultation.findByDateRange(startISO, endDate);

  // Previous week for trend
  const prevEnd = new Date(endDate);
  prevEnd.setDate(prevEnd.getDate() - 7);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevStart.getDate() - 6);
  const prevEndISO = prevEnd.toISOString().split('T')[0];
  const prevStartISO = prevStart.toISOString().split('T')[0];

  const analytics = await buildAnalytics(
    consultations, `${startISO} to ${endDate}`, endDate, null, { start: prevStartISO, end: prevEndISO }, { start: startISO, end: endDate }
  );
  analytics.weekly = true;
  const reportText = await summaryService.generateReport(analytics);

  const id = await Report.save({
    date: endDate,
    report_type: 'weekly',
    summary_text: reportText,
    total_patients: consultations.length,
    metrics: analytics
  });

  return {
    id,
    report: reportText,
    metrics: analytics,
    total_patients: consultations.length,
    report_type: 'weekly',
    date: endDate,
    range: { start: startISO, end: endDate }
  };
}

/**
 * Generate and persist a monthly census report for the given month.
 * @param {string} monthYear - 'YYYY-MM' (e.g. '2025-01')
 */
async function generateMonthlyCensusReport(monthYear) {
  const [year, month] = monthYear.split('-').map(Number);
  if (!year || !month) {
    throw new Error('Invalid month format. Use YYYY-MM.');
  }

  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0); // last day of month
  const startISO = start.toISOString().split('T')[0];
  const endISO = end.toISOString().split('T')[0];

  const consultations = await Consultation.findByDateRange(startISO, endISO);
  const pregnancies = await Pregnancy.findByDateRange(startISO, endISO);
  const activePregnancies = await Pregnancy.findActive();

  // Unique patients this month
  const uniquePatientIds = [...new Set(consultations.map((c) => c.patient_id))];

  // New vs returning (first-ever visit falls in this month)
  let newPatients = 0;
  let returningPatients = 0;
  if (uniquePatientIds.length > 0) {
    const [firstVisits] = await db.query(
      `SELECT patient_id, to_char(MIN(visit_date::date), 'YYYY-MM-DD') AS first_visit
       FROM consultations
       WHERE patient_id IN (${uniquePatientIds.map(() => '?').join(',')})
       GROUP BY patient_id`,
      uniquePatientIds
    );
    const firstVisitMap = Object.fromEntries(firstVisits.map((r) => [r.patient_id, r.first_visit]));
    for (const pid of uniquePatientIds) {
      const fv = firstVisitMap[pid];
      if (fv && fv >= startISO && fv <= endISO) newPatients++;
      else returningPatients++;
    }
  }

  // Pregnancy census
  const trimesterCounts = { 1: 0, 2: 0, 3: 0 };
  for (const p of activePregnancies) {
    const t = Number(p.trimester);
    if (t >= 1 && t <= 3) trimesterCounts[t]++;
  }

  const statusCounts = {};
  for (const p of activePregnancies) {
    const s = p.status || 'unknown';
    statusCounts[s] = (statusCounts[s] || 0) + 1;
  }

  // Deliveries this month (pregnancies completed in date range)
  const deliveries = pregnancies.filter((p) => p.status === 'Completed' || p.status === 'Delivered');

  // Top complaints & diagnoses
  const topComplaints = rankItems(consultations.map((c) => c.chief_complaint));
  const topDiagnoses = rankItems(consultations.map((c) => c.diagnosis));

  const monthLabel = start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const analytics = {
    date: monthLabel,
    monthYear,
    range: { start: startISO, end: endISO },
    totalConsultations: consultations.length,
    uniquePatients: uniquePatientIds.length,
    newPatients,
    returningPatients,
    topComplaints,
    topDiagnoses,
    pregnancy: {
      newRecords: pregnancies.length,
      activeTotal: activePregnancies.length,
      deliveries: deliveries.length,
      byTrimester: trimesterCounts,
      byStatus: statusCounts
    },
    admissions: await admissionStats(startISO, endISO),
    monthly: true,
    reportTitle: 'Clinic Monthly Census Report',
    periodWord: 'month'
  };

  const reportText = await summaryService.generateReport(analytics);

  const id = await Report.save({
    date: endISO,
    report_type: 'monthly',
    summary_text: reportText,
    total_patients: uniquePatientIds.length,
    metrics: analytics
  });

  return {
    id,
    report: reportText,
    metrics: analytics,
    total_patients: uniquePatientIds.length,
    report_type: 'monthly',
    date: endISO,
    monthYear,
    range: { start: startISO, end: endISO }
  };
}

// Validate an inclusive 'YYYY-MM-DD' range; returns normalized ISO strings.
function parseDateRange(startDate, endDate) {
  const iso = (d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) {
      throw new Error('Dates must be in YYYY-MM-DD format.');
    }
    const dt = new Date(`${d}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) throw new Error('Invalid date.');
    return dt.toISOString().split('T')[0];
  };
  const start = iso(startDate);
  const end = iso(endDate);
  if (start > end) throw new Error('Start date must be on or before the end date.');
  return { start, end };
}

// Equal-length window immediately before `start` — used for trend comparison.
function previousRange({ start, end }) {
  const dayMs = 24 * 3600 * 1000;
  const lenDays = Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / dayMs) + 1;
  const prevEnd = new Date(new Date(`${start}T00:00:00Z`).getTime() - dayMs);
  const prevStart = new Date(prevEnd.getTime() - (lenDays - 1) * dayMs);
  const iso = (d) => d.toISOString().split('T')[0];
  return { start: iso(prevStart), end: iso(prevEnd) };
}

const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd' };

/**
 * Upcoming EDDs (within next 30 days) for a set of active pregnancies.
 */
function upcomingEDDsFor(pregnancies) {
  const now = new Date();
  const thirtyDaysLater = new Date();
  thirtyDaysLater.setDate(thirtyDaysLater.getDate() + 30);
  return pregnancies
    .filter((p) => {
      if (!p.edd) return false;
      const edd = new Date(p.edd);
      return edd >= now && edd <= thirtyDaysLater;
    })
    .map((p) => ({ patient_id: p.patient_id, edd: p.edd, weeks: p.weeks, trimester: p.trimester }))
    .sort((a, b) => new Date(a.edd) - new Date(b.edd));
}

/**
 * Generate and persist a report for an arbitrary date range.
 * @param {string} startDate - 'YYYY-MM-DD'
 * @param {string} endDate - 'YYYY-MM-DD'
 */
async function generateCustomReport(startDate, endDate) {
  const { start, end } = parseDateRange(startDate, endDate);

  const consultations = await Consultation.findByDateRange(start, end);
  const prevRange = previousRange({ start, end });

  const analytics = await buildAnalytics(
    consultations, `${start} to ${end}`, end, null, prevRange, { start, end }
  );
  analytics.custom = true;
  analytics.range = { start, end };
  analytics.reportTitle = 'Clinic Custom Period Report';
  analytics.periodWord = 'period';

  const reportText = await summaryService.generateReport(analytics);

  const id = await Report.save({
    date: end,
    report_type: 'custom',
    summary_text: reportText,
    total_patients: consultations.length,
    metrics: analytics
  });

  return {
    id,
    report: reportText,
    metrics: analytics,
    total_patients: consultations.length,
    report_type: 'custom',
    date: end,
    range: { start, end }
  };
}

/**
 * Generate and persist a report scoped to patients whose active pregnancy is
 * in the selected trimester, over an arbitrary date range.
 * @param {number|string} trimester - 1, 2, or 3
 * @param {string} startDate - 'YYYY-MM-DD'
 * @param {string} endDate - 'YYYY-MM-DD'
 */
async function generateTrimesterReport(trimester, startDate, endDate) {
  const t = Number(trimester);
  if (![1, 2, 3].includes(t)) {
    throw new Error('Trimester must be 1, 2, or 3.');
  }
  const { start, end } = parseDateRange(startDate, endDate);

  // Cohort: patients whose current active pregnancy is in this trimester.
  const cohort = (await Pregnancy.findActive()).filter((p) => Number(p.trimester) === t);
  const patientIds = [...new Set(cohort.map((p) => p.patient_id))];

  const consultations = patientIds.length
    ? await Consultation.findByPatientsInDateRange(patientIds, start, end)
    : [];
  const rangePregnancies = (await Pregnancy.findByDateRange(start, end))
    .filter((p) => Number(p.trimester) === t);

  const prevRange = previousRange({ start, end });
  const analytics = await buildAnalytics(
    consultations, `${ORDINALS[t]} Trimester — ${start} to ${end}`, end, null, prevRange, { start, end }
  );

  // Override the pregnancy section so every figure is scoped to the trimester.
  const statusCounts = {};
  for (const p of cohort) {
    const s = p.status || 'unknown';
    statusCounts[s] = (statusCounts[s] || 0) + 1;
  }
  const byTrimester = { 1: 0, 2: 0, 3: 0 };
  byTrimester[t] = cohort.length;
  const deliveries = rangePregnancies.filter((p) =>
    ['completed', 'delivered'].includes(String(p.status || '').toLowerCase())
  );

  analytics.pregnancy = {
    newRecords: rangePregnancies.length,
    activeTotal: cohort.length,
    deliveries: deliveries.length,
    byTrimester,
    byStatus: statusCounts,
    upcomingEDDs: upcomingEDDsFor(cohort)
  };
  analytics.trimester = t;
  analytics.custom = true;
  analytics.range = { start, end };
  analytics.reportTitle = `Clinic ${ORDINALS[t]} Trimester Report`;
  analytics.periodWord = 'period';

  const reportText = await summaryService.generateReport(analytics);

  const id = await Report.save({
    date: end,
    report_type: 'trimester',
    summary_text: reportText,
    total_patients: consultations.length,
    metrics: analytics
  });

  return {
    id,
    report: reportText,
    metrics: analytics,
    total_patients: consultations.length,
    report_type: 'trimester',
    trimester: t,
    date: end,
    range: { start, end }
  };
}

module.exports = {
  generateDailyReport,
  generateWeeklyReport,
  generateMonthlyCensusReport,
  generateCustomReport,
  generateTrimesterReport
};
