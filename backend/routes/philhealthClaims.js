const express = require('express');
const router = express.Router();
const PhilhealthClaim = require('../models/PhilhealthClaim');
const ClinicOption = require('../models/ClinicOption');
const AuditLog = require('../models/AuditLog');
const auth = require('../middleware/auth');
const { requireStaff } = require('../middleware/role');
const { validateClaimUpdate, validateClaimStatus } = require('../middleware/validation');
const { routeError } = require('../utils/routeError');

router.use(auth, requireStaff);

const bad = (res, error) => res.status(400).json({ message: error.details?.[0]?.message || error.message });

function audit(req, action, recordId, oldData, newData, tableName = 'philhealth_claims') {
  return AuditLog.create({
    userId: req.user?.id, action, tableName, recordId, oldData, newData, ipAddress: req.ip
  }).catch((e) => console.warn('[audit] failed:', e.message));
}

// Package codes with the clinic's wording and amount, so the claims page can
// show "Normal delivery — ₱14,000" instead of a bare code.
async function packageLabels(codes) {
  if (!Array.isArray(codes) || !codes.length) return [];
  const options = await ClinicOption.list({ group: 'package', includeInactive: true });
  return codes
    .map((code) => options.find((o) => o.code === code))
    .filter(Boolean)
    .map((o) => ({ code: o.code, label: o.label, amount: o.price === null || o.price === undefined ? 0 : Number(o.price) }));
}

function withAge(claim) {
  const days = claim.discharged_at
    ? Math.max(0, Math.floor((Date.now() - new Date(claim.discharged_at).getTime()) / 86400000))
    : null;
  return { ...claim, age_days: days, deadline_days_left: days === null ? null : 60 - days };
}

// The encoder's worklist — oldest discharges first because of the 60-day deadline.
router.get('/', async (req, res) => {
  try {
    const claims = await PhilhealthClaim.list({ status: req.query.status, q: req.query.q });
    res.json(await Promise.all(claims.map(async (c) => ({ ...withAge(c), packages: await packageLabels(c.package_codes) }))));
  } catch (err) { routeError(res, err); }
});

router.get('/:id', async (req, res) => {
  try {
    const claim = await PhilhealthClaim.findById(req.params.id);
    if (!claim) return res.status(404).json({ message: 'Claim not found.' });
    res.json({ ...withAge(claim), packages: await packageLabels(claim.package_codes) });
  } catch (err) { routeError(res, err); }
});

// Documents checklist, notes, reference numbers — anything that isn't a status move.
router.patch('/:id', async (req, res) => {
  try {
    const { error, value } = validateClaimUpdate(req.body);
    if (error) return bad(res, error);
    const before = await PhilhealthClaim.findById(req.params.id);
    if (!before) return res.status(404).json({ message: 'Claim not found.' });
    const ok = await PhilhealthClaim.update(req.params.id, value, req.user.id);
    if (!ok) return res.status(404).json({ message: 'Claim not found.' });
    await audit(req, 'UPDATE', Number(req.params.id), before, value);
    res.json(await PhilhealthClaim.findById(req.params.id));
  } catch (err) { routeError(res, err); }
});

// Status moves: not_submitted → submitted → paid | returned → (fix) → submitted | denied.
router.post('/:id/status', async (req, res) => {
  try {
    const { error, value } = validateClaimStatus(req.body);
    if (error) return bad(res, error);
    const before = await PhilhealthClaim.findById(req.params.id);
    if (!before) return res.status(404).json({ message: 'Claim not found.' });
    const result = await PhilhealthClaim.setStatus(req.params.id, value, req.user.id);
    if (!result.ok) {
      const status = result.message === 'Claim not found.' ? 404 : 400;
      return res.status(status).json({ message: result.message });
    }
    await audit(req, 'UPDATE', Number(req.params.id), { status: before.status }, { status: value.status }, 'philhealth_claims');
    res.json({ ...withAge(result.claim), packages: await packageLabels(result.claim.package_codes) });
  } catch (err) { routeError(res, err); }
});

module.exports = router;
module.exports.withAge = withAge;
