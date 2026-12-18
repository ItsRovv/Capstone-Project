const express = require('express');
const router = express.Router();
const db = require('../config/db');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireStaff, requireClinical } = require('../middleware/role');
const { decryptObject } = require('../utils/encryption');
const { routeError } = require('../utils/routeError');
const Admission = require('../models/Admission');
const Consultation = require('../models/Consultation');

router.use(auth);

// Contact numbers are stored encrypted; names are not.
const readable = (row) => decryptObject(row, ['contact_number'], { deterministic: ['contact_number'] });
const days = (value, fallback) => Math.min(Math.max(parseInt(value, 10) || fallback, 1), 365);

// Patients expected to give birth at JLMC soon or overdue (replaces the clinic's
// Google Sheet). "Delivering at JLMC" mirrors the tracking form flag: the latest
// consultation's delivery location is JLMC, or there are no consultations yet.
// EDD is 40 weeks, so "overdue" starts at 41 weeks (EDD + 7 days).
// Read-only: nothing here edits clinical data.
router.get('/expected-deliveries', requireStaff, async (req, res) => {
  try {
    const window = days(req.query.days, 30);
    const [rows] = await db.execute(
      `SELECT p.id AS pregnancy_id, pa.id AS patient_id, pa.first_name, pa.last_name, pa.contact_number,
              p.edd, p.weeks, p.trimester, p.gp,
              (SELECT MAX(c.visit_date) FROM consultations c WHERE c.patient_id = pa.id) AS last_consultation,
              (SELECT MIN(c.visit_date) FROM consultations c WHERE c.patient_id = pa.id) AS first_consultation,
              (SELECT c.delivery_location FROM consultations c WHERE c.patient_id = pa.id AND c.delivery_location IS NOT NULL
                 ORDER BY c.visit_date DESC LIMIT 1) AS delivery_location,
              (CURRENT_DATE >= p.edd::date + 7) AS overdue
       FROM pregnancies p JOIN patients pa ON pa.id = p.patient_id
       WHERE p.status = 'Ongoing' AND p.edd IS NOT NULL AND p.edd <= CURRENT_DATE + (?::int * INTERVAL '1 day')
         AND (
           NOT EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id = pa.id)
           OR (SELECT UPPER(c.delivery_location) FROM consultations c
                WHERE c.patient_id = pa.id ORDER BY c.visit_date DESC LIMIT 1) = 'JLMC'
         )
       ORDER BY p.edd ASC LIMIT 500`,
      [window]
    );
    res.json({ days: window, rows: rows.map(readable) });
  } catch (err) { routeError(res, err); }
});

// Postpartum follow-ups from Admission and Discharge that are overdue: the due
// date has passed and they have not been marked done. The window bounds how far
// back to look for a missed due date.
router.get('/missed-followups', requireClinical, async (req, res) => {
  try {
    const window = days(req.query.days, 30);
    const [rows] = await db.execute(
      `SELECT f.id AS followup_id, f.due_at, a.id AS admission_id, (f.missed_at IS NOT NULL) AS marked_missed,
              pa.id AS patient_id, pa.first_name, pa.last_name, pa.contact_number,
              GREATEST(0, (CURRENT_DATE - f.due_at::date)) AS days_overdue
       FROM postpartum_followups f
       JOIN admissions a ON a.id = f.admission_id
       JOIN patients pa ON pa.id = a.patient_id
       WHERE f.done_at IS NULL AND f.due_at <= NOW()
         AND f.due_at >= NOW() - (?::int * INTERVAL '1 day')
       ORDER BY f.due_at ASC LIMIT 500`,
      [window]
    );
    res.json({ days: window, rows: rows.map(readable) });
  } catch (err) { routeError(res, err); }
});

// Normalize a date-ish value (Date, ISO string, or YYYY-MM-DD) to YYYY-MM-DD.
const ymd = (v) => {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : new Date(s).toISOString().slice(0, 10);
};

// Returning patients: each patient's next expected visit, derived from the
// consultation type — prenatal visits record a next_visit inside prenatal_data,
// normal visits record one on consultations.next_visit, and postpartum stays
// generate follow-up due dates at discharge. Patients with no scheduled return
// (latest normal consult without a next_visit) show their last visit date.
// Read-only.
router.get('/return-visits', requireStaff, async (req, res) => {
  try {
    const ahead = days(req.query.days, 30);
    const back = days(req.query.pastDays, 30);
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const dayMs = 86400000;

    // Latest consultation per patient (any type) — last visit + visit type.
    const [latestRows] = await db.execute(
      `SELECT DISTINCT ON (c.patient_id)
         c.patient_id, c.consultation_type, c.visit_date,
         p.first_name, p.last_name,
         preg.trimester, preg.weeks
       FROM consultations c
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN LATERAL (
         SELECT trimester, weeks FROM pregnancies pr
         WHERE pr.patient_id = p.id AND pr.status = 'Ongoing'
         ORDER BY pr.created_at DESC LIMIT 1
       ) preg ON TRUE
       ORDER BY c.patient_id, c.visit_date DESC`
    );
    const patients = new Map();
    for (const r of latestRows) {
      patients.set(r.patient_id, {
        patient_id: r.patient_id,
        first_name: r.first_name,
        last_name: r.last_name,
        last_visit: ymd(r.visit_date),
        latest_type: r.consultation_type,
        trimester: r.trimester || null,
        weeks: r.weeks ?? null
      });
    }

    // Dated candidates per patient; earliest due date wins.
    const due = new Map();
    const consider = (patientId, dueDate, kind) => {
      const d = ymd(dueDate);
      if (!d || !patients.has(patientId)) return;
      const cur = due.get(patientId);
      if (!cur || d < cur.due_date) due.set(patientId, { due_date: d, kind });
    };
    const ensurePatient = (id, first, last, type) => {
      if (!patients.has(id)) {
        patients.set(id, { patient_id: id, first_name: first, last_name: last, last_visit: null, latest_type: type, trimester: null, weeks: null });
      }
    };

    // Postpartum follow-ups generated at discharge.
    const followups = await Admission.listFollowups({ state: 'pending', limit: 1000 });
    for (const f of followups) {
      ensurePatient(f.patient_id, f.first_name, f.last_name, 'postnatal');
      consider(f.patient_id, f.due_at, 'postnatal');
    }

    // Next visit recorded on each patient's latest prenatal consultation.
    const prenatal = await Consultation.findLatestByType('prenatal');
    for (const c of prenatal) {
      ensurePatient(c.patient_id, c.patient_first_name, c.patient_last_name, 'prenatal');
      consider(c.patient_id, c.prenatal_data?.next_visit, 'prenatal');
    }

    // Next visit recorded on each patient's latest normal consultation.
    const normal = await Consultation.findLatestByType('normal');
    for (const c of normal) {
      ensurePatient(c.patient_id, c.patient_first_name, c.patient_last_name, 'normal');
      consider(c.patient_id, c.next_visit, 'normal');
    }

    // Patients queued today have returned — the dashboard shows them as
    // returned instead of still listing their visit as upcoming.
    const [queuedRows] = await db.execute(
      `SELECT DISTINCT patient_id FROM queue_entries WHERE entry_date = ? AND status <> 'skipped'`,
      [today]
    );
    const queuedToday = new Set(queuedRows.map((r) => r.patient_id));

    const rows = [];
    for (const [pid, p] of patients) {
      const d = due.get(pid);
      if (!d) {
        // No scheduled return: only surface normal-consult patients seen
        // within the look-back window.
        if (p.latest_type !== 'normal' || !p.last_visit) continue;
        const age = Math.round((new Date(today) - new Date(p.last_visit)) / dayMs);
        if (age < 0 || age > back) continue;
      }
      const daysUntil = d ? Math.round((new Date(d.due_date) - new Date(today)) / dayMs) : null;
      if (d && (daysUntil > ahead || daysUntil < -back)) continue;
      rows.push({ ...p, due_date: d?.due_date || null, due_kind: d?.kind || null, days_until: daysUntil, returned_today: queuedToday.has(pid) });
    }

    rows.sort((a, b) => {
      if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
      if (a.due_date) return -1;
      if (b.due_date) return 1;
      return (b.last_visit || '').localeCompare(a.last_visit || '');
    });
    res.json({ days: ahead, pastDays: back, rows: rows.slice(0, 200) });
  } catch (err) { routeError(res, err); }
});

// One consolidated "needs attention" feed for the notification bell: things a
// staff member should act on soon — births expected at the clinic, missed
// postpartum visits, PhilHealth claims waiting to be filed or fixed, and
// danger signs flagged on a discharge checklist. Read-only.
router.get('/alerts', requireStaff, async (req, res) => {
  try {
    const alerts = [];
    const name = (r) => `${r.first_name || ''} ${r.last_name || ''}`.trim() || 'A patient';

    // Expected deliveries inside 14 days, plus anything up to 7 days overdue.
    const [eddRows] = await db.execute(
      `SELECT pa.id AS patient_id, pa.first_name, pa.last_name, p.edd,
              (CURRENT_DATE - p.edd::date) AS days_over,
              (CURRENT_DATE >= p.edd::date + 7) AS overdue
       FROM pregnancies p JOIN patients pa ON pa.id = p.patient_id
       WHERE p.status = 'Ongoing' AND p.edd IS NOT NULL
         AND p.edd <= CURRENT_DATE + INTERVAL '14 days'
         AND p.edd >= CURRENT_DATE - INTERVAL '7 days'
         AND (
           NOT EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id = pa.id)
           OR (SELECT UPPER(c.delivery_location) FROM consultations c
                WHERE c.patient_id = pa.id ORDER BY c.visit_date DESC LIMIT 1) = 'JLMC'
         )
       ORDER BY p.edd ASC LIMIT 25`
    );
    for (const r of eddRows) {
      alerts.push({
        kind: 'edd',
        severity: r.overdue ? 'error' : r.days_over >= 0 ? 'warning' : 'info',
        title: r.overdue
          ? `${name(r)} is past her EDD`
          : r.days_over >= 0
            ? `${name(r)} was due to deliver ${Math.abs(r.days_over) === 0 ? 'today' : `${Math.abs(r.days_over)}d ago`}`
            : `${name(r)} is expected to deliver soon`,
        detail: r.overdue ? 'EDD + 7 days — check on her and record the outcome' : `EDD ${ymd(r.edd)}`,
        patient_id: r.patient_id,
        patient_name: name(r),
        at: r.edd
      });
    }

    // Postpartum follow-ups that are due or overdue and not done (last 60 days).
    const [fuRows] = await db.execute(
      `SELECT f.id AS followup_id, f.admission_id, f.due_at,
              pa.id AS patient_id, pa.first_name, pa.last_name,
              (CURRENT_DATE - f.due_at::date) AS days_overdue
       FROM postpartum_followups f
       JOIN admissions a ON a.id = f.admission_id
       JOIN patients pa ON pa.id = a.patient_id
       WHERE f.done_at IS NULL AND f.missed_at IS NULL AND f.due_at <= NOW()
         AND f.due_at >= NOW() - INTERVAL '60 days'
       ORDER BY f.due_at ASC LIMIT 25`
    );
    for (const r of fuRows) {
      alerts.push({
        kind: 'followup',
        severity: r.days_overdue > 3 ? 'error' : 'warning',
        title: `${name(r)} missed a postpartum visit`,
        detail: `Was due ${ymd(r.due_at)}${r.days_overdue > 0 ? ` · ${r.days_overdue}d overdue` : ' · due today'}`,
        patient_id: r.patient_id,
        patient_name: name(r),
        admission_id: r.admission_id,
        at: r.due_at
      });
    }

    // PhilHealth claims that still need clinic action: not yet filed, or
    // returned by PhilHealth for correction. Oldest first — the 60-day clock runs.
    const [claimRows] = await db.execute(
      `SELECT c.id, c.patient_name, c.status, c.package_amount, c.discharged_at,
              (CURRENT_DATE - COALESCE(c.discharged_at::date, c.created_at::date)) AS days_since_discharge
       FROM philhealth_claims c
       WHERE c.status IN ('not_submitted', 'returned')
       ORDER BY c.discharged_at ASC NULLS LAST LIMIT 25`
    );
    for (const r of claimRows) {
      const who = r.patient_name || 'A patient';
      const peso = Number(r.package_amount) > 0 ? ` · ₱${Number(r.package_amount).toLocaleString('en-PH')}` : '';
      alerts.push({
        kind: 'claim',
        severity: r.status === 'returned' ? 'error' : r.days_since_discharge >= 45 ? 'error' : 'warning',
        title: r.status === 'returned' ? `PhilHealth returned ${who}'s claim` : `File ${who}'s PhilHealth claim`,
        detail: `${r.status === 'returned' ? 'Needs correcting and resubmitting' : 'Not yet submitted to PhilHealth'}${peso}`,
        claim_id: r.id,
        patient_name: r.patient_name || null,
        at: r.discharged_at
      });
    }

    // Danger signs flagged on discharge checklists in the last 14 days —
    // these patients should have been referred, not sent home.
    const [dsRows] = await db.execute(
      `SELECT c.admission_id, c.danger_signs, c.updated_at,
              pa.id AS patient_id, pa.first_name, pa.last_name
       FROM discharge_checklists c
       JOIN admissions a ON a.id = c.admission_id
       JOIN patients pa ON pa.id = a.patient_id
       WHERE c.danger_signs IS NOT NULL AND c.danger_signs::text <> '[]'
         AND c.updated_at >= NOW() - INTERVAL '14 days'
       ORDER BY c.updated_at DESC LIMIT 15`
    );
    for (const r of dsRows) {
      const signs = Array.isArray(r.danger_signs) ? r.danger_signs : [];
      alerts.push({
        kind: 'danger',
        severity: 'error',
        title: `Danger sign flagged for ${name(r)}`,
        detail: `${signs.length} sign${signs.length === 1 ? '' : 's'} recorded on the discharge checklist — confirm referral`,
        patient_id: r.patient_id,
        patient_name: name(r),
        admission_id: r.admission_id,
        at: r.updated_at
      });
    }

    // Worst first, then newest.
    const rank = { error: 0, warning: 1, info: 2 };
    alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || new Date(b.at || 0) - new Date(a.at || 0));
    res.json({ alerts: alerts.slice(0, 40) });
  } catch (err) { routeError(res, err); }
});

// Monthly follow-up roster for the consultation module: every recorded
// next-visit due date inside the requested month — next_visit on normal
// consultations, prenatal_data.next_visit on prenatal consultations, and
// postpartum discharge follow-ups — each flagged returned / scheduled /
// missed. "Returned" means a later consultation exists (or the postpartum
// follow-up was marked done). Read-only.
router.get('/followups-month', requireStaff, async (req, res) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null;
    if (!month) return res.status(400).json({ message: 'month must be in YYYY-MM format' });
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const [my, mm] = month.split('-').map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = mm === 12 ? `${my + 1}-01-01` : `${my}-${String(mm + 1).padStart(2, '0')}-01`;

    // Consultation-recorded next visits. prenatal_data is app-encrypted, so
    // the due date is decrypted per row in JS.
    const [consultRows] = await db.execute(
      `SELECT c.id, c.patient_id, c.visit_date, c.consultation_type, c.next_visit, c.prenatal_data,
              pa.first_name, pa.last_name,
              (SELECT MIN(c2.visit_date) FROM consultations c2
               WHERE c2.patient_id = c.patient_id AND c2.id <> c.id
                 AND c2.visit_date >= c.visit_date) AS returned_date,
              (SELECT MIN(q.entry_date) FROM queue_entries q
               WHERE q.patient_id = c.patient_id
                 AND q.entry_date > c.visit_date::date) AS returned_queue_date,
              preg.trimester, preg.weeks
       FROM consultations c
       JOIN patients pa ON pa.id = c.patient_id
       LEFT JOIN LATERAL (
         SELECT pr.trimester, pr.weeks FROM pregnancies pr
         WHERE pr.patient_id = pa.id AND pr.status = 'Ongoing'
         ORDER BY pr.created_at DESC LIMIT 1
       ) preg ON TRUE
       WHERE c.next_visit IS NOT NULL OR c.prenatal_data IS NOT NULL`
    );

    const consults = [];
    for (const r of consultRows) {
      let due = ymd(r.next_visit);
      if (!due && r.prenatal_data) {
        try {
          const dec = decryptObject({ prenatal_data: r.prenatal_data }, ['prenatal_data']);
          let pd = dec.prenatal_data;
          if (typeof pd === 'string' && pd) {
            try { pd = JSON.parse(pd); } catch { pd = null; }
          }
          due = ymd(pd?.next_visit);
        } catch { /* undecryptable legacy row — skip */ }
      }
      if (due && due.startsWith(month)) {
        consults.push({
          patient_id: r.patient_id,
          first_name: r.first_name,
          last_name: r.last_name,
          due_kind: r.consultation_type || 'normal',
          due_date: due,
          returned: Boolean(r.returned_date || r.returned_queue_date),
          returned_date: r.returned_date
            ? ymd(r.returned_date)
            : r.returned_queue_date ? ymd(r.returned_queue_date) : null,
          trimester: r.trimester || null,
          weeks: r.weeks ?? null
        });
      }
    }

    // Postpartum discharge follow-ups (due_at is a plain timestamp). The
    // PhilHealth claim rides along so the roster can flag unpaid reimbursements.
    const [followups] = await db.execute(
      `SELECT pa.id AS patient_id, pa.first_name, pa.last_name,
              f.due_at::date AS due_date, f.done_at::date AS returned_date,
              pc.package_amount AS ph_expected, pc.amount_received AS ph_received, pc.filed_at AS ph_filed
       FROM postpartum_followups f
       JOIN admissions a ON a.id = f.admission_id
       JOIN patients pa ON pa.id = a.patient_id
       LEFT JOIN philhealth_claims pc ON pc.admission_id = a.id
       WHERE f.due_at::date >= ?::date AND f.due_at::date < ?::date`,
      [monthStart, monthEnd]
    );

    const rows = [
      ...consults,
      ...followups.map((r) => ({
        patient_id: r.patient_id,
        first_name: r.first_name,
        last_name: r.last_name,
        due_kind: 'postnatal',
        due_date: ymd(r.due_date),
        returned: Boolean(r.returned_date),
        returned_date: r.returned_date ? ymd(r.returned_date) : null,
        trimester: null,
        weeks: null,
        ph_claim: r.ph_expected != null ? {
          expected: Number(r.ph_expected),
          received: r.ph_received === null ? null : Number(r.ph_received),
          filed: Boolean(r.ph_filed)
        } : null
      }))
    ]
      .map((r) => ({
        ...r,
        status: r.returned ? 'returned' : r.due_date >= today ? 'scheduled' : 'missed'
      }))
      .sort((a, b) => a.due_date.localeCompare(b.due_date) || `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`))
      .slice(0, 1000);

    res.json({ month, rows });
  } catch (err) { routeError(res, err); }
});

// Charting activity ("Midwife's notes"): unified feed of notes, vitals, labor
// chart entries and items used across admissions, with author and timestamp.
router.get('/charting-activity', requireClinical, async (req, res) => {
  try {
    const { from, to } = req.query;
    const rows = await Admission.chartingFeed({ from, to });
    res.json({ from, to, rows });
  } catch (err) { routeError(res, err); }
});

// Recent system-wide activity for the notification bell: who did what on the
// clinic's records, newest first. The bell polls this every few minutes so all
// staff see the same live feed, not just their own browser's toasts.
const ACTIVITY_TABLES = [
  'admissions', 'deliveries', 'referrals', 'newborns', 'midwife_notes',
  'medications_given', 'labor_entries', 'admission_vitals', 'admission_items',
  'discharge_checklists', 'consultations', 'consultation_transactions',
  'patients', 'pregnancies', 'philhealth_claims', 'patient_images',
  'postpartum_followups', 'consult_package_claims'
];

router.get('/recent-activity', requireStaff, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 40, 1), 100);
    const [rows] = await db.execute(
      `SELECT a.id, a.action, a.table_name, a.record_id, a.created_at, u.name AS user_name,
              a.new_data->>'status' AS status,
              COALESCE(
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM admissions ad JOIN patients p ON p.id = ad.patient_id
                  WHERE ad.id::text = a.new_data->>'admission_id'),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM admissions ad JOIN patients p ON p.id = ad.patient_id
                  WHERE a.table_name = 'admissions' AND ad.id = a.record_id),
                -- deliveries / discharge_checklists / referrals log record_id = admission id
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM admissions ad JOIN patients p ON p.id = ad.patient_id
                  WHERE a.table_name IN ('deliveries', 'discharge_checklists', 'referrals')
                    AND ad.id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM newborns n JOIN deliveries d ON d.id = n.delivery_id
                   JOIN admissions ad ON ad.id = d.admission_id
                   JOIN patients p ON p.id = ad.patient_id
                  WHERE a.table_name = 'newborns' AND n.id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM postpartum_followups pf JOIN admissions ad ON ad.id = pf.admission_id
                   JOIN patients p ON p.id = ad.patient_id
                  WHERE a.table_name = 'postpartum_followups' AND pf.id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM philhealth_claims c JOIN admissions ad ON ad.id = c.admission_id
                   JOIN patients p ON p.id = ad.patient_id
                  WHERE a.table_name = 'philhealth_claims' AND c.id = a.record_id),
                (SELECT trim(first_name || ' ' || last_name) FROM patients
                  WHERE a.table_name = 'patients' AND id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM pregnancies pr JOIN patients p ON p.id = pr.patient_id
                  WHERE a.table_name = 'pregnancies' AND pr.id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM consultations c JOIN patients p ON p.id = c.patient_id
                  WHERE a.table_name = 'consultations' AND c.id = a.record_id),
                (SELECT COALESCE(c.patient_name, trim(p.first_name || ' ' || p.last_name))
                   FROM consult_package_claims c LEFT JOIN patients p ON p.id = c.patient_id
                  WHERE a.table_name = 'consult_package_claims' AND c.id = a.record_id),
                (SELECT trim(p.first_name || ' ' || p.last_name)
                   FROM consultation_transactions c JOIN patients p ON p.id = c.patient_id
                  WHERE a.table_name = 'consultation_transactions' AND c.id = a.record_id)
              ) AS subject,
       a.new_data->>'patient_id' AS patient_id,
       a.new_data->>'admission_id' AS admission_id
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.table_name = ANY($1)
       ORDER BY a.created_at DESC LIMIT ${limit}`,
      [ACTIVITY_TABLES]
    );
    res.json({ rows });
  } catch (err) { routeError(res, err); }
});

module.exports = router;
