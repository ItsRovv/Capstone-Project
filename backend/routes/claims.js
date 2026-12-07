const express = require('express');
const router = express.Router();
const PhilhealthClaim = require('../models/PhilhealthClaim');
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

// Same derived label the per-stay claim card shows.
function claimLabel(c) {
  if (!c) return null;
  const expected = Number(c.package_amount || 0);
  const received = c.amount_received === null || c.amount_received === undefined ? null : Number(c.amount_received);
  if (received !== null && (expected <= 0 ? received > 0 : received >= expected)) return 'reimbursed';
  if (received !== null) return 'partially_paid';
  if (c.filed_at || c.status === 'submitted' || c.status === 'returned') return 'awaiting_payment';
  return 'awaiting_filing';
}

const withLabel = (c) => (c ? { ...c, label: claimLabel(c), expected: Number(c.package_amount || 0) } : null);

router.get('/', async (req, res) => {
  try {
    const claims = await PhilhealthClaim.list({ status: req.query.status, q: req.query.q });
    res.json(claims.map(withLabel));
  } catch (err) { routeError(res, err); }
});

router.get('/consult-packages', async (req, res) => {
  try {
    const [rows] = await db.execute(
      `SELECT c.id, c.visit_date, c.consultation_type, c.philhealth_package,
              t.philhealth_total,
              p.first_name, p.last_name, p.id AS patient_id
       FROM consultations c
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN LATERAL (
         SELECT SUM(philhealth_total) AS philhealth_total
         FROM consultation_transactions ct
         WHERE ct.consultation_id = c.id
       ) t ON TRUE
       WHERE c.philhealth_package IS NOT NULL
       ORDER BY c.visit_date DESC
       LIMIT 200`
    );
    res.json(rows);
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

    let result;
    if (body.status !== undefined) {
      result = await PhilhealthClaim.setStatus(claim.id, { ...data, status: body.status }, req.user.id);
      if (!result.ok) return res.status(400).json({ message: result.message });
    } else {
      await PhilhealthClaim.update(claim.id, data, req.user.id);
      result = { ok: true };
    }
    await audit(req, 'UPDATE', claim.id, { status: claim.status }, { status: body.status ?? claim.status, ...data });
    res.json(withLabel(await PhilhealthClaim.findById(claim.id)));
  } catch (err) { routeError(res, err); }
});

module.exports = router;
