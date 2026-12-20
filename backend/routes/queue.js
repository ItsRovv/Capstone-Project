const express = require('express');
const router = express.Router();
const Queue = require('../models/Queue');
const Admission = require('../models/Admission');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireStaff, requireClinical } = require('../middleware/role');
const { routeError } = require('../utils/routeError');

// ── Helpers ────────────────────────────────────────────────────────────────
function todayISO() {
  return new Date().toISOString().split('T')[0];
}

// ── Routes ─────────────────────────────────────────────────────────────────

// All queue routes require authentication.
router.use(auth);

// GET /api/queue/today — list today's queue (all staff & doctors)
router.get('/today', requireStaff, async (req, res) => {
  try {
    const rows = await Queue.listToday();
    res.json(rows);
  } catch (err) {
    routeError(res, err);
  }
});

// GET /api/queue/today/serving — currently serving patient (doctor/admin)
router.get('/today/serving', requireClinical, async (req, res) => {
  try {
    const entry = await Queue.findServingToday();
    res.json(entry);
  } catch (err) {
    routeError(res, err);
  }
});

// GET /api/queue/today/count — count waiting patients today
router.get('/today/count', requireStaff, async (req, res) => {
  try {
    const count = await Queue.countWaitingToday();
    res.json({ count });
  } catch (err) {
    routeError(res, err);
  }
});

// POST /api/queue — add a patient to today's queue (front desk only;
// clinicians serve the queue but don't manage it)
const QUEUE_WRITERS = ['clinical_staff'];
router.post('/', requireRole(...QUEUE_WRITERS), async (req, res) => {
  try {
    const { patient_id, consultation_type, trimester, intake_vitals, vitals_flagged } = req.body;
    if (!patient_id) {
      return res.status(400).json({ message: 'patient_id is required' });
    }
    if (consultation_type && !['normal', 'prenatal', 'postnatal'].includes(consultation_type)) {
      return res.status(400).json({ message: 'consultation_type must be normal, prenatal, or postnatal' });
    }
    // Optional desk-taken baseline vitals — keep only the known numeric/text
    // fields so the JSONB column can't carry arbitrary payloads.
    let intakeVitals = null;
    if (intake_vitals && typeof intake_vitals === 'object' && !Array.isArray(intake_vitals)) {
      const pick = (v) => {
        if (v === undefined || v === null || v === '') return null;
        const s = String(v).trim();
        return s.length <= 40 ? s : null;
      };
      const vitals = {
        bp: pick(intake_vitals.bp),
        pulse: pick(intake_vitals.pulse),
        temperature: pick(intake_vitals.temperature),
        weight_kg: pick(intake_vitals.weight_kg),
        height_cm: pick(intake_vitals.height_cm)
      };
      if (Object.values(vitals).some(Boolean)) intakeVitals = vitals;
    }
    const result = await Queue.add(patient_id, consultation_type || 'normal', trimester, {
      intakeVitals,
      intakeBy: req.user.id,
      vitalsFlagged: Boolean(vitals_flagged)
    });
    // Being queued means the patient returned — close pending follow-ups.
    await Admission.markFollowupsDoneForPatient(patient_id, req.user.id).catch(() => {});
    res.status(201).json(result);
  } catch (err) {
    routeError(res, err);
  }
});

// PATCH /api/queue/:id/status — update queue status (doctor, admin)
router.patch('/:id/status', requireClinical, async (req, res) => {
  try {
    const { status } = req.body;
    const valid = ['waiting', 'serving', 'done', 'skipped'];
    if (!valid.includes(status)) {
      return res.status(400).json({ message: `Invalid status. Use one of: ${valid.join(', ')}` });
    }
    const entry = await Queue.findById(req.params.id);
    if (!entry) {
      return res.status(404).json({ message: 'Queue entry not found' });
    }
    const success = await Queue.updateStatus(req.params.id, status, req.user.id);
    res.json({ success, status });
  } catch (err) {
    routeError(res, err);
  }
});

// PATCH /api/queue/:id/priority — triage flag. Front desk can flag patients
// (e.g. abnormal intake vitals) and clinicians can reprioritize the line.
const QUEUE_PRIORITY_ROLES = [...QUEUE_WRITERS, ...require('../middleware/role').CLINICAL_ROLES];
router.patch('/:id/priority', requireRole(...QUEUE_PRIORITY_ROLES), async (req, res) => {
  try {
    const { priority } = req.body;
    if (!['routine', 'priority'].includes(priority)) {
      return res.status(400).json({ message: "priority must be 'routine' or 'priority'" });
    }
    const entry = await Queue.findById(req.params.id);
    if (!entry) {
      return res.status(404).json({ message: 'Queue entry not found' });
    }
    const success = await Queue.setPriority(req.params.id, priority);
    res.json({ success, priority });
  } catch (err) {
    routeError(res, err);
  }
});

// POST /api/queue/:id/call — "ring again": bumps last_call_at so the public
// TV display re-chimes and re-announces this patient. Same roles that can
// flag priority — front desk and clinicians.
const QUEUE_RING_ROLES = [...QUEUE_WRITERS, ...require('../middleware/role').CLINICAL_ROLES];
router.post('/:id/call', requireRole(...QUEUE_RING_ROLES), async (req, res) => {
  try {
    const entry = await Queue.findById(req.params.id);
    if (!entry) {
      return res.status(404).json({ message: 'Queue entry not found' });
    }
    const success = await Queue.markCalled(req.params.id);
    res.json({ success });
  } catch (err) {
    routeError(res, err);
  }
});

// DELETE /api/queue/:id — remove from queue (front desk only)
router.delete('/:id', requireRole(...QUEUE_WRITERS), async (req, res) => {
  try {
    const entry = await Queue.findById(req.params.id);
    if (!entry) {
      return res.status(404).json({ message: 'Queue entry not found' });
    }
    const success = await Queue.delete(req.params.id);
    res.json({ success });
  } catch (err) {
    routeError(res, err);
  }
});

module.exports = router;
