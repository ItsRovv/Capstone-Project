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
const { ensureClaimForAdmission, reimbursementState } = require('../services/philhealthClaimService');
const ConsultPackageClaim = require('../models/ConsultPackageClaim');

// Keep PhilHealth claims in step with the transactions that bill them. Any
// transaction with a PhilHealth share should surface a claim: stay charges
// track the admission claim, consult packages track the per-visit claim, and
// an unlinked stay transaction gets attached to the patient's open/recent
// admission first. Best-effort everywhere — billing must never break on a
// claims hiccup. Returns true when it linked or created something.
async function syncClaimsForTransaction(t, userId = null) {
  try {
    if (!(Number(t.philhealth_total) > 0)) return false;
    let changed = false;

    if (t.consultation_id) {
      const existing = await ConsultPackageClaim.findByConsultationId(t.consultation_id);
      if (!existing) {
        const [crows] = await db.execute(
          `SELECT c.patient_id, p.first_name, p.last_name, c.philhealth_package
           FROM consultations c JOIN patients p ON p.id = c.patient_id WHERE c.id = ?`,
          [t.consultation_id]
        );
        const consult = crows[0];
        if (consult) {
          const pkg = (Array.isArray(t.packages) ? t.packages : []).find((p) => p && p.code) || {};
          await ConsultPackageClaim.ensure({
            consultationId: t.consultation_id,
            patientId: consult.patient_id,
            patientName: [consult.first_name, consult.last_name].filter(Boolean).join(' '),
            packageCode: pkg.code || consult.philhealth_package || null,
            packageRate: Number(pkg.amount ?? t.philhealth_total ?? 0),
            userId
          });
          changed = true;
        }
      }
      return changed;
    }

    let admissionId = t.admission_id || null;
    if (!admissionId && t.patient_id) {
      admissionId = await latestLinkableAdmission(t.patient_id);
      if (admissionId) {
        await db.execute('UPDATE consultation_transactions SET admission_id = ? WHERE id = ?', [admissionId, t.id]);
        t.admission_id = admissionId;
        changed = true;
      }
    }
    if (admissionId) {
      const claim = await ensureClaimForAdmission(admissionId, { userId });
      if (claim) changed = true;
    }
    return changed;
  } catch (e) {
    console.warn('[transactions] claim sync failed:', e.message);
    return false;
  }
}

// Posting a statement of account for a PhilHealth stay opens its claim right
// away — the encoder can start gathering documents while the patient is still
// admitted instead of discovering it days after discharge.
function kickClaimsForTransaction(tx, userId) {
  syncClaimsForTransaction(tx, userId).catch(() => {});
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

// Attach the PhilHealth reimbursement state to each transaction so the cashier
// sees what PhilHealth still owes without opening the claims tracker.
// Consultation transactions track the per-visit package claim; admission
// transactions track the stay claim. Best-effort — a claims lookup failure
// must never break the transactions list.
async function fetchClaimMaps(transactions) {
  const consultIds = [...new Set(transactions.map((t) => t.consultation_id).filter(Boolean))];
  const admissionIds = [...new Set(transactions.filter((t) => !t.consultation_id).map((t) => t.admission_id).filter(Boolean))];
  const [consultClaims, stayClaims] = await Promise.all([
    consultIds.length
      ? db.execute(
          `SELECT id, consultation_id, status, package_code, package_rate,
                  amount_received, filed_at, paid_at, claim_number, deficiency_note, denial_reason
           FROM consult_package_claims WHERE consultation_id IN (${consultIds.map(() => '?').join(',')})`,
          consultIds
        ).then(([r]) => r)
      : [],
    admissionIds.length
      ? db.execute(
          `SELECT id, admission_id, status, claim_type, benefit_amount, package_amount,
                  amount_received, filed_at, paid_at, claim_number, deficiency_note, denial_reason
           FROM philhealth_claims WHERE admission_id IN (${admissionIds.map(() => '?').join(',')})`,
          admissionIds
        ).then(([r]) => r)
      : []
  ]);
  return {
    consultById: new Map(consultClaims.map((c) => [c.consultation_id, c])),
    stayById: new Map(stayClaims.map((c) => [c.admission_id, c]))
  };
}

const claimFor = (t, { consultById, stayById }) =>
  t.consultation_id ? consultById.get(t.consultation_id) : (t.admission_id ? stayById.get(t.admission_id) : null);

// Attach the PhilHealth reimbursement state to each transaction so the cashier
// sees what PhilHealth still owes without opening the claims tracker.
// Transactions carrying a PhilHealth share but no claim yet get one created
// (or their stay link healed) on the spot, then re-read — so the strip always
// tells the same story the claims worklist does. Best-effort: a claims lookup
// failure must never break the transactions list.
async function withClaimStatus(transactions) {
  try {
    let maps = await fetchClaimMaps(transactions);
    const missing = transactions.filter((t) => Number(t.philhealth_total) > 0 && !claimFor(t, maps));
    if (missing.length) {
      const changed = await Promise.all(missing.map((t) => syncClaimsForTransaction(t)));
      if (changed.some(Boolean)) maps = await fetchClaimMaps(transactions);
    }
    return transactions.map((t) => {
      const claim = claimFor(t, maps);
      if (!claim) return { ...t, philhealth_claim: null };
      return {
        ...t,
        philhealth_claim: {
          kind: t.consultation_id ? 'consult' : 'stay',
          status: claim.status,
          ...reimbursementState(claim),
          filed_at: claim.filed_at,
          paid_at: claim.paid_at,
          claim_number: claim.claim_number,
          package_code: claim.package_code || null,
          deficiency_note: claim.deficiency_note,
          denial_reason: claim.denial_reason
        }
      };
    });
  } catch (e) {
    console.warn('[transactions] claim status lookup failed:', e.message);
    return transactions.map((t) => ({ ...t, philhealth_claim: null }));
  }
}

// Get all transactions
router.get('/', auth, async (req, res) => {
  try {
    const transactions = await withClaimStatus(await ConsultationTransaction.findAll());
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
    kickClaimsForTransaction({ ...value, id: transactionId, admission_id: admissionId }, req.user?.id);
    res.status(201).json({ id: transactionId, message: 'Transaction recorded successfully' });
  } catch (err) {
    routeError(res, err);
  }
});

// Update transaction by ID — any clinic staff (the doctor or the assistant
// may add items the doctor forgot to bill). Deletes stay clinical-only.
router.put('/:id', auth, requireStaff, async (req, res) => {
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
    kickClaimsForTransaction(
      { ...value, id: Number(req.params.id), patient_id: value.patient_id, admission_id: value.admission_id ?? oldTransaction?.admission_id },
      req.user?.id
    );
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
