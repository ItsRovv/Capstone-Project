const express = require('express');
const router = express.Router();
const PhilhealthClaim = require('../models/PhilhealthClaim');
const ConsultPackageClaim = require('../models/ConsultPackageClaim');
const ReimbursementEvent = require('../models/ReimbursementEvent');
const db = require('../config/db');
const AuditLog = require('../models/AuditLog');
const auth = require('../middleware/auth');
const { requireClaimsAccess } = require('../middleware/role');
const { routeError } = require('../utils/routeError');

// PhilHealth reimbursement worklist — the dedicated tracker page plus an
// overview of ANC/postpartum package availments recorded during consults.
// Open to clinical staff and the philhealth_it role; module access keeps the
// tracker away from every other patient-data endpoint.
router.use(auth, requireClaimsAccess);

function audit(req, action, recordId, oldData, newData, tableName = 'philhealth_claims') {
  return AuditLog.create({
    userId: req.user?.id, action, tableName, recordId, oldData, newData, ipAddress: req.ip
  }).catch((e) => console.warn('[audit] failed:', e.message));
}

// What PhilHealth owes on this claim. A step-up referral is paid the stage
// benefit, not the delivery package total — benefit_amount wins when set.
function expectedOf(c) {
  if (c.claim_type === 'step_up_referral' && c.benefit_amount !== null && c.benefit_amount !== undefined) {
    return Number(c.benefit_amount);
  }
  return Number(c.package_amount || 0);
}

// Same derived label the per-stay claim card shows.
function claimLabel(c) {
  if (!c) return null;
  const expected = expectedOf(c);
  const received = c.amount_received === null || c.amount_received === undefined ? null : Number(c.amount_received);
  if (received !== null && (expected <= 0 ? received > 0 : received >= expected)) return 'reimbursed';
  if (received !== null) return 'partially_paid';
  if (c.filed_at || c.status === 'submitted' || c.status === 'returned') return 'awaiting_payment';
  return 'awaiting_filing';
}

const withLabel = (c) => (c ? { ...c, label: claimLabel(c), expected: expectedOf(c) } : null);

const pesoFmt = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

// Write ledger entries for what actually changed: status moves and money.
// Best-effort — a ledger failure must never fail the claim update itself.
async function logReimbursementEvents(kind, refId, before, after, userId) {
  try {
    if (!after) return;
    const patientName = after.patient_name;
    if (!before) {
      await ReimbursementEvent.record({ kind, refId, patientName, event: 'created', statusTo: after.status, userId });
      return;
    }
    if (before.status !== after.status) {
      await ReimbursementEvent.record({
        kind, refId, patientName, event: 'status',
        statusFrom: before.status, statusTo: after.status, userId
      });
    }
    const prevAmt = before.amount_received === null || before.amount_received === undefined ? null : Number(before.amount_received);
    const newAmt = after.amount_received === null || after.amount_received === undefined ? null : Number(after.amount_received);
    if (prevAmt !== newAmt) {
      const delta = newAmt === null ? null : (prevAmt === null ? newAmt : newAmt - prevAmt);
      const detail = newAmt === null
        ? 'Received amount cleared'
        : delta > 0
          ? `Payment of ${pesoFmt(delta)} recorded — total received ${pesoFmt(newAmt)}`
          : delta < 0
            ? `Received amount corrected to ${pesoFmt(newAmt)}`
            : null;
      if (detail) {
        await ReimbursementEvent.record({
          kind, refId, patientName, event: 'payment',
          amount: newAmt, detail, userId
        });
      }
    }
  } catch (e) {
    console.warn('[claims] reimbursement event log failed:', e.message);
  }
}

router.get('/', async (req, res) => {
  try {
    const claims = await PhilhealthClaim.list({ status: req.query.status, q: req.query.q });
    res.json(claims.map(withLabel));
  } catch (err) { routeError(res, err); }
});

router.get('/consult-packages', async (req, res) => {
  try {
    const [rows] = await db.execute(
      `SELECT c.id AS consultation_id, c.visit_date, c.consultation_type, c.philhealth_package,
              t.philhealth_total,
              p.first_name, p.last_name, p.id AS patient_id,
              cl.id AS claim_id, cl.package_code AS claim_package_code, cl.package_rate,
              cl.status AS claim_status, cl.claim_number, cl.transmittal_no,
              cl.transmission_control_no, cl.filed_at, cl.paid_at, cl.amount_received,
              cl.deficiency_note, cl.denial_reason, cl.notes AS claim_notes
       FROM consultations c
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN consult_package_claims cl ON cl.consultation_id = c.id
       LEFT JOIN LATERAL (
         SELECT SUM(philhealth_total) AS philhealth_total
         FROM consultation_transactions ct
         WHERE ct.consultation_id = c.id
       ) t ON TRUE
       WHERE c.philhealth_package IS NOT NULL
       ORDER BY c.visit_date DESC
       LIMIT 200`
    );
    res.json(rows.map((r) => ({
      ...r,
      claim_status: r.claim_status || 'not_submitted',
      claim_label: (() => {
        const expected = Number(r.package_rate || 0);
        const received = r.amount_received === null || r.amount_received === undefined ? null : Number(r.amount_received);
        if (received !== null && (expected <= 0 ? received > 0 : received >= expected)) return 'reimbursed';
        if (received !== null) return 'partially_paid';
        if (r.filed_at || ['submitted', 'returned'].includes(r.claim_status)) return 'awaiting_payment';
        return 'awaiting_filing';
      })()
    })));
  } catch (err) { routeError(res, err); }
});

// Update (or lazily create) the reimbursement claim for one package availed
// during a consult. The consultation id is the key — packages are claimed per
// visit, so a patient can have several over her pregnancy.
router.patch('/consult-packages/:consultationId', async (req, res) => {
  try {
    const body = req.body || {};
    let claim = await ConsultPackageClaim.findByConsultationId(req.params.consultationId);
    const before = claim; // null when this PATCH lazily creates the claim row
    if (!claim) {
      if (!body.package_code) {
        return res.status(400).json({ message: 'package_code is required to start tracking this package.' });
      }
      const [crows] = await db.execute(
        `SELECT c.patient_id, p.first_name, p.last_name, c.philhealth_package
         FROM consultations c JOIN patients p ON p.id = c.patient_id WHERE c.id = ?`,
        [req.params.consultationId]
      );
      const consult = crows[0];
      if (!consult) return res.status(404).json({ message: 'Consultation not found.' });
      claim = await ConsultPackageClaim.ensure({
        consultationId: req.params.consultationId,
        patientId: consult.patient_id,
        patientName: [consult.first_name, consult.last_name].filter(Boolean).join(' '),
        packageCode: body.package_code || consult.philhealth_package,
        packageRate: body.package_rate || 0,
        userId: req.user.id
      });
    }

    const data = {};
    for (const key of ['patient_name', 'package_code', 'claim_number', 'transmittal_no', 'transmission_control_no',
      'deficiency_note', 'denial_reason', 'notes', 'filed_at', 'paid_at', 'amount_received', 'package_rate']) {
      if (body[key] !== undefined) data[key] = body[key];
    }

    let result;
    if (body.status !== undefined) {
      result = await ConsultPackageClaim.setStatus(claim.id, { ...data, status: body.status }, req.user.id);
      if (!result.ok) return res.status(400).json({ message: result.message });
    } else {
      await ConsultPackageClaim.update(claim.id, data, req.user.id);
      result = { ok: true };
    }
    const after = await ConsultPackageClaim.findById(claim.id);
    await logReimbursementEvents('consult', claim.id, before, after, req.user.id);
    await audit(req, 'UPDATE', claim.id, { status: before?.status }, { status: body.status ?? before?.status, ...data }, 'consult_package_claims');
    res.json(after);
  } catch (err) { routeError(res, err); }
});

// Reimbursement ledger — every status move and payment across both claim
// kinds, newest first. Powers the History tab. Must sit before /:id.
router.get('/events', async (req, res) => {
  try {
    res.json(await ReimbursementEvent.list({ limit: req.query.limit }));
  } catch (err) { routeError(res, err); }
});

router.get('/:id', async (req, res) => {
  try {
    const claim = await PhilhealthClaim.findById(req.params.id);
    if (!claim) return res.status(404).json({ message: 'Claim not found.' });
    res.json(withLabel(claim));
  } catch (err) { routeError(res, err); }
});

const EDITABLE = [
  'patient_name', 'member_pin', 'claim_number', 'transmittal_no', 'transmission_control_no',
  'deficiency_note', 'denial_reason', 'notes', 'filed_at', 'paid_at', 'amount_received',
  'package_amount'
];

router.patch('/:id', async (req, res) => {
  try {
    const claim = await PhilhealthClaim.findById(req.params.id);
    if (!claim) return res.status(404).json({ message: 'Claim not found.' });
    const body = req.body || {};
    const data = {};
    for (const key of EDITABLE) if (body[key] !== undefined) data[key] = body[key];

    const before = claim;
    let result;
    if (body.status !== undefined) {
      result = await PhilhealthClaim.setStatus(claim.id, { ...data, status: body.status }, req.user.id);
      if (!result.ok) return res.status(400).json({ message: result.message });
    } else {
      await PhilhealthClaim.update(claim.id, data, req.user.id);
      result = { ok: true };
    }
    const after = await PhilhealthClaim.findById(claim.id);
    await logReimbursementEvents('stay', claim.id, before, after, req.user.id);
    await audit(req, 'UPDATE', claim.id, { status: before.status }, { status: body.status ?? before.status, ...data });
    res.json(withLabel(after));
  } catch (err) { routeError(res, err); }
});

module.exports = router;
