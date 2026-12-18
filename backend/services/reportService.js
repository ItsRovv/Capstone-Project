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
  const operations = await operationsStats(reportRange?.start || dateISO, reportRange?.end || dateISO);
  const dailySeries = await consultationDailySeries(reportRange?.start || dateISO, reportRange?.end || dateISO);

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
    admissions,
    operations,
    dailySeries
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

// Consultations per day across the range — feeds the trend chart.
async function consultationDailySeries(from, to) {
  try {
    const [rows] = await db.query(
      `SELECT to_char(visit_date::date, 'YYYY-MM-DD') AS day, COUNT(*) AS count
       FROM consultations
       WHERE visit_date::date BETWEEN ?::date AND ?::date
       GROUP BY 1 ORDER BY 1`,
      [from, to]
    );
    return rows.map((r) => ({ date: r.day, count: Number(r.count) }));
  } catch (err) {
    console.warn('[reports] daily series skipped:', err.message);
    return [];
  }
}

// Money + claims snapshot for a range: what was billed (OOP vs PhilHealth
// receivable), how many transactions, and where claims stand. Never blocks a
// report — returns null on failure.
async function operationsStats(from, to) {
  try {
    const [txRows] = await db.query(
      `SELECT COUNT(*) AS tx_count,
              COALESCE(SUM(total_amount), 0) AS oop_total,
              COALESCE(SUM(philhealth_total), 0) AS philhealth_total,
              COUNT(*) FILTER (WHERE admission_id IS NOT NULL) AS admission_txs,
              COUNT(*) FILTER (WHERE admission_id IS NULL) AS consult_txs
       FROM consultation_transactions
       WHERE (transaction_date AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date`,
      [from, to]
    );
    const [claimRows] = await db.query(
      `SELECT status, COUNT(*) AS n, COALESCE(SUM(package_amount), 0) AS amount
       FROM philhealth_claims GROUP BY status`
    );
    const tx = txRows[0] || {};
    const byStatus = {};
    for (const r of claimRows) byStatus[r.status] = { count: Number(r.n), amount: Number(r.amount) };
    return {
      transactions: {
        count: Number(tx.tx_count || 0),
        oopTotal: Number(tx.oop_total || 0),
        philhealthTotal: Number(tx.philhealth_total || 0),
        admissionTxs: Number(tx.admission_txs || 0),
        consultTxs: Number(tx.consult_txs || 0)
      },
      claims: { byStatus }
    };
  } catch (err) {
    console.warn('[reports] operations stats skipped:', err.message);
    return null;
  }
}

// Per-day billing split for the revenue chart.
async function revenueDailySeries(from, to) {
  const [rows] = await db.query(
    `SELECT to_char((transaction_date AT TIME ZONE 'Asia/Manila')::date, 'YYYY-MM-DD') AS day,
            COALESCE(SUM(total_amount), 0) AS oop,
            COALESCE(SUM(philhealth_total), 0) AS philhealth,
            COUNT(*) AS tx_count
     FROM consultation_transactions
     WHERE (transaction_date AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date
     GROUP BY 1 ORDER BY 1`,
    [from, to]
  );
  return rows.map((r) => ({
    date: r.day,
    oop: Number(r.oop),
    philhealth: Number(r.philhealth),
    count: Number(r.tx_count)
  }));
}

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Shared range parser for the operations reports — accepts explicit start/end
// or falls back to a single `date` as a one-day range.
function resolveRange(startDate, endDate, date) {
  if (startDate && endDate) return parseDateRange(startDate, endDate);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : null;
  if (!d) throw new Error('Start and end dates are required.');
  return { start: d, end: d };
}

/**
 * PhilHealth billing report: where every claim stands, what is owed to the
 * clinic, and which claims are at risk of missing the 60-day filing window.
 */
async function generatePhilhealthReport(startDate, endDate, date) {
  const { start, end } = resolveRange(startDate, endDate, date);

  const [statusRows] = await db.query(
    `SELECT status, COUNT(*) AS n, COALESCE(SUM(package_amount), 0) AS package_total,
            COALESCE(SUM(amount_received), 0) AS received_total
     FROM philhealth_claims GROUP BY status`
  );
  const byStatus = {};
  for (const r of statusRows) {
    byStatus[r.status] = {
      count: Number(r.n), packageTotal: Number(r.package_total), receivedTotal: Number(r.received_total)
    };
  }

  const [typeRows] = await db.query(
    `SELECT COALESCE(claim_type, 'delivery') AS claim_type, COUNT(*) AS n,
            COALESCE(SUM(package_amount), 0) AS amount
     FROM philhealth_claims GROUP BY 1 ORDER BY n DESC`
  );
  const byType = typeRows.map((r) => ({ type: r.claim_type, count: Number(r.n), amount: Number(r.amount) }));

  // Claims whose patient left care inside the report window.
  const [claimRows] = await db.query(
    `SELECT c.id, c.patient_name, c.status, c.claim_type, c.package_amount, c.amount_received,
            c.discharged_at, c.member_pin,
            (CURRENT_DATE - COALESCE(c.discharged_at::date, c.created_at::date)) AS days_since_discharge
     FROM philhealth_claims c
     WHERE COALESCE(c.discharged_at::date, c.created_at::date) BETWEEN ?::date AND ?::date
     ORDER BY c.discharged_at ASC NULLS LAST LIMIT 200`,
    [start, end]
  );

  // Aging: unsubmitted/submitted claims by how close they are to day 60.
  const [agingRows] = await db.query(
    `SELECT CASE
              WHEN CURRENT_DATE - COALESCE(discharged_at::date, created_at::date) >= 60 THEN 'over_60'
              WHEN CURRENT_DATE - COALESCE(discharged_at::date, created_at::date) >= 45 THEN 'd45_59'
              WHEN CURRENT_DATE - COALESCE(discharged_at::date, created_at::date) >= 30 THEN 'd30_44'
              ELSE 'under_30' END AS bucket,
            COUNT(*) AS n
     FROM philhealth_claims WHERE status IN ('not_submitted', 'submitted', 'returned')
     GROUP BY 1`
  );
  const aging = { under_30: 0, d30_44: 0, d45_59: 0, over_60: 0 };
  for (const r of agingRows) aging[r.bucket] = Number(r.n);

  const [dayRows] = await db.query(
    `SELECT to_char(COALESCE(discharged_at::date, created_at::date), 'YYYY-MM-DD') AS day, COUNT(*) AS n
     FROM philhealth_claims
     WHERE COALESCE(discharged_at::date, created_at::date) BETWEEN ?::date AND ?::date
     GROUP BY 1 ORDER BY 1`,
    [start, end]
  );
  const dailySeries = dayRows.map((r) => ({ date: r.day, count: Number(r.n) }));

  const totals = Object.values(byStatus).reduce(
    (acc, s) => ({
      count: acc.count + s.count,
      packageTotal: acc.packageTotal + s.packageTotal,
      receivedTotal: acc.receivedTotal + s.receivedTotal
    }),
    { count: 0, packageTotal: 0, receivedTotal: 0 }
  );
  const outstanding = Math.max(0, totals.packageTotal - totals.receivedTotal);

  const analytics = {
    date: `${start} to ${end}`,
    range: { start, end },
    reportTitle: 'PhilHealth Billing Report',
    periodWord: 'period',
    custom: true,
    philhealth: {
      totals: { ...totals, outstanding },
      byStatus,
      byType,
      aging,
      claims: claimRows.map((c) => ({
        id: c.id, name: c.patient_name || `Claim #${c.id}`, status: c.status, claimType: c.claim_type,
        packageAmount: Number(c.package_amount || 0), amountReceived: Number(c.amount_received || 0),
        dischargedAt: c.discharged_at, daysSinceDischarge: Number(c.days_since_discharge)
      }))
    },
    dailySeries
  };

  const text = await summaryService.generateReport(analytics);
  const id = await Report.save({
    date: end, report_type: 'philhealth', summary_text: text,
    total_patients: totals.count, metrics: analytics
  });
  return { id, report: text, metrics: analytics, total_patients: totals.count, report_type: 'philhealth', date: end, range: { start, end } };
}

/**
 * Items & supplies usage report: everything charged during stays in the
 * window, grouped by category, with quantities and billable amounts.
 */
async function generateItemsReport(startDate, endDate, date) {
  const { start, end } = resolveRange(startDate, endDate, date);

  const rows = await Admission.itemUsageReport({ from: start, to: end });
  const byCategory = {};
  let totalQty = 0, totalAmount = 0;
  for (const r of rows) {
    const cat = r.category || 'other';
    if (!byCategory[cat]) byCategory[cat] = { qty: 0, amount: 0, items: 0 };
    byCategory[cat].qty += Number(r.total_quantity || 0);
    byCategory[cat].amount += Number(r.amount || 0);
    byCategory[cat].items += 1;
    totalQty += Number(r.total_quantity || 0);
    totalAmount += Number(r.amount || 0);
  }
  // Per-item "admissions" counts overlap, so the stays total is counted
  // directly: distinct stays that used anything in the window.
  const [stayRows] = await db.query(
    `SELECT COUNT(DISTINCT admission_id) AS n FROM admission_items
     WHERE voided_at IS NULL AND (given_at AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date`,
    [start, end]
  );

  const analytics = {
    date: `${start} to ${end}`,
    range: { start, end },
    reportTitle: 'Items & Supplies Usage Report',
    periodWord: 'period',
    custom: true,
    itemsReport: {
      totals: {
        distinctItems: rows.length,
        totalQuantity: totalQty,
        totalAmount,
        stays: Number(stayRows[0]?.n || 0)
      },
      byCategory: Object.entries(byCategory)
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.amount - a.amount),
      rows: rows.slice(0, 100).map((r) => ({
        category: r.category || 'other', label: r.label, unit: r.unit || '—',
        quantity: Number(r.total_quantity), amount: Number(r.amount || 0),
        charged: r.charged !== false, stays: Number(r.admissions)
      }))
    }
  };

  const text = await summaryService.generateReport(analytics);
  const id = await Report.save({
    date: end, report_type: 'items', summary_text: text,
    total_patients: analytics.itemsReport.totals.stays, metrics: analytics
  });
  return { id, report: text, metrics: analytics, total_patients: analytics.itemsReport.totals.stays, report_type: 'items', date: end, range: { start, end } };
}

/**
 * Revenue & collections report: every billable transaction in the window —
 * out-of-pocket collected vs PhilHealth receivable — with a per-day split.
 */
async function generateRevenueReport(startDate, endDate, date) {
  const { start, end } = resolveRange(startDate, endDate, date);

  const [totalsRows] = await db.query(
    `SELECT COUNT(*) AS tx_count,
            COALESCE(SUM(total_amount), 0) AS oop_total,
            COALESCE(SUM(philhealth_total), 0) AS philhealth_total,
            COUNT(*) FILTER (WHERE admission_id IS NOT NULL) AS admission_txs,
            COUNT(*) FILTER (WHERE admission_id IS NULL) AS consult_txs,
            COUNT(DISTINCT patient_id) AS patients
     FROM consultation_transactions
     WHERE (transaction_date AT TIME ZONE 'Asia/Manila')::date BETWEEN ?::date AND ?::date`,
    [start, end]
  );
  const t = totalsRows[0] || {};
  const dailySeries = await revenueDailySeries(start, end);

  const analytics = {
    date: `${start} to ${end}`,
    range: { start, end },
    reportTitle: 'Revenue & Collections Report',
    periodWord: 'period',
    custom: true,
    revenue: {
      txCount: Number(t.tx_count || 0),
      oopTotal: Number(t.oop_total || 0),
      philhealthTotal: Number(t.philhealth_total || 0),
      total: Number(t.oop_total || 0) + Number(t.philhealth_total || 0),
      patients: Number(t.patients || 0),
      admissionTxs: Number(t.admission_txs || 0),
      consultTxs: Number(t.consult_txs || 0)
    },
    dailySeries
  };

  const text = await summaryService.generateReport(analytics);
  const id = await Report.save({
    date: end, report_type: 'revenue', summary_text: text,
    total_patients: analytics.revenue.patients, metrics: analytics
  });
  return { id, report: text, metrics: analytics, total_patients: analytics.revenue.patients, report_type: 'revenue', date: end, range: { start, end } };
}

module.exports = {
  generateDailyReport,
  generateWeeklyReport,
  generateMonthlyCensusReport,
  generateCustomReport,
  generateTrimesterReport,
  generatePhilhealthReport,
  generateItemsReport,
  generateRevenueReport,
  peso
};
