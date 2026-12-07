const express = require('express');
const router = express.Router();
const db = require('../config/db');
const ConsultationTransaction = require('../models/ConsultationTransaction');
const Patient = require('../models/Patient');
const AuditLog = require('../models/AuditLog');
const { validateConsultationTransaction } = require('../middleware/validation');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/role');
const { requireStaff, requireClinical } = require('../middleware/role');
const { routeError } = require('../utils/routeError');
const { ensureClaimForAdmission } = require('../services/philhealthClaimService');

// Posting a statement of account for a PhilHealth stay opens its claim right
// away — the encoder can start gathering documents while the patient is still
// admitted instead of discovering it days after discharge. Best-effort: a
// claim failure must never block the cashier's save.
function kickClaimForTransaction(admissionId, userId) {
  if (!admissionId) return;
  ensureClaimForAdmission(admissionId, { userId }).catch(() => {});
}

// Clinic staff only (the admission midwife may view the statement of accounts, not change it).
router.use(auth, requireStaff);

const ACTIVE_ADMISSION_STATUSES = new Set(['admitted', 'in_labor', 'delivered']);
const LINK_WINDOW_DAYS = 30;

// A manually added transaction still belongs to the patient's stay. When the
// form doesn't link one, attach the most recent admission if it's still open
// or closed within the last 30 days — so admission reports and PhilHealth
// claims see the charges. Older stays are left alone on purpose.
async function latestLinkableAdmission(patientId) {
  const [rows] = await db.execute(
    `SELECT a.id, a.status,
            GREATEST(
              (SELECT MAX(d.discharged_at) FROM discharges d WHERE d.admission_id = a.id),
              (SELECT MAX(r.referred_at) FROM referrals r WHERE r.admission_id = a.id AND r.reversed_at IS NULL)
            ) AS closed_at
     FROM admissions a
     WHERE a.patient_id = ?
     ORDER BY a.admitted_at DESC
     LIMIT 1`,
    [patientId]
  );
  const a = rows[0];
  if (!a) return null;
  if (ACTIVE_ADMISSION_STATUSES.has(a.status)) return a.id;
  const closed = a.closed_at ? new Date(a.closed_at) : null;
  if (closed && Date.now() - closed.getTime() <= LINK_WINDOW_DAYS * 86400000) return a.id;
  return null;
}

// Get all transactions
router.get('/', auth, async (req, res) => {
  try {
    const transactions = await ConsultationTransaction.findAll();
    res.json(transactions);
  } catch (err) {
    routeError(res, err);
  }
});

// Get all transactions for a patient
router.get('/patient/:patientId', auth, async (req, res) => {
  try {
    const transactions = await ConsultationTransaction.findByPatientId(req.params.patientId);
    res.json(transactions);
  } catch (err) {
    routeError(res, err);
  }
});

// Get all transactions linked to a specific consultation visit
router.get('/consultation/:consultationId', auth, async (req, res) => {
  try {
    const transactions = await ConsultationTransaction.findByConsultationId(req.params.consultationId);
    res.json(transactions);
  } catch (err) {
    routeError(res, err);
  }
});

// Get transaction by ID
router.get('/:id', auth, async (req, res) => {
  try {
    const transaction = await ConsultationTransaction.findById(req.params.id);
    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    res.json(transaction);
  } catch (err) {
    routeError(res, err);
  }
});

// Create new transaction
router.post('/', auth, async (req, res) => {
  try {
    const { error, value } = validateConsultationTransaction(req.body);
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const patient = await Patient.findById(value.patient_id);
    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }

    const admissionId = value.admission_id ?? (await latestLinkableAdmission(value.patient_id));
    const transactionId = await ConsultationTransaction.create({
      ...value,
      admission_id: admissionId,
      created_by: req.user?.id
    });
    await AuditLog.create({
      userId: req.user?.id,
      action: 'CREATE',
      tableName: 'consultation_transactions',
      recordId: transactionId,
      newData: value,
      ipAddress: req.ip
    });
    kickClaimForTransaction(admissionId, req.user?.id);
    res.status(201).json({ id: transactionId, message: 'Transaction recorded successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

// Update transaction by ID — admin/doctor only (staff create but cannot edit)
router.put('/:id', auth, requireClinical, async (req, res) => {
  try {
    const { error, value } = validateConsultationTransaction(req.body);
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const oldTransaction = await ConsultationTransaction.findById(req.params.id);
    const updated = await ConsultationTransaction.update(req.params.id, value);
    if (!updated) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    await AuditLog.create({
      userId: req.user?.id,
      action: 'UPDATE',
      tableName: 'consultation_transactions',
      recordId: req.params.id,
      oldData: oldTransaction || undefined,
      newData: value,
      ipAddress: req.ip
    });
    kickClaimForTransaction(value.admission_id ?? oldTransaction?.admission_id, req.user?.id);
    res.json({ message: 'Transaction updated successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

// Delete transaction by ID (restricted)
router.delete('/:id', auth, requireClinical, async (req, res) => {
  try {
    const oldTransaction = await ConsultationTransaction.findById(req.params.id);
    const deleted = await ConsultationTransaction.delete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ message: 'Transaction not found' });
    }
    await AuditLog.create({
      userId: req.user?.id,
      action: 'DELETE',
      tableName: 'consultation_transactions',
      recordId: req.params.id,
      oldData: oldTransaction || undefined,
      ipAddress: req.ip
    });
    res.json({ message: 'Transaction deleted successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

module.exports = router;
