const Patient = require('../models/Patient');
const db = require('../config/db');
const Admission = require('../models/Admission');
const ClinicOption = require('../models/ClinicOption');
const PhilhealthClaim = require('../models/PhilhealthClaim');
const ReimbursementEvent = require('../models/ReimbursementEvent');
const svc = require('./admissionService');

const pesoFmt = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

// Derived "what PhilHealth still owes" state, shared by the claims worklist
// and the Transactions module so both tell the same story. Works for stay
// claims (package_amount / step-up benefit_amount) and consult package claims
// (package_rate) — whichever amount field the row carries wins.
function reimbursementState({ status, claim_type, benefit_amount, package_amount, package_rate, amount_received, filed_at } = {}) {
  const expected = claim_type === 'step_up_referral' && benefit_amount !== null && benefit_amount !== undefined
    ? Number(benefit_amount)
    : Number(package_rate ?? package_amount ?? 0);
  const received = amount_received === null || amount_received === undefined ? null : Number(amount_received);
  const label = received !== null
    ? ((expected <= 0 ? received > 0 : received >= expected) ? 'reimbursed' : 'partially_paid')
    : (filed_at || status === 'submitted' || status === 'returned' ? 'awaiting_payment' : 'awaiting_filing');
  return { label, expected, received };
}

// Write ledger entries for what actually changed: status moves and money.
// Shared by the claims worklist routes and the per-stay claim card so every
// write path lands in the History tab. Best-effort — never throws.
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

// The packages chosen for a stay, with the clinic's wording and amount (hidden
// ones too, so an old stay still shows what it used).
async function resolvePackages(codes) {
  if (!Array.isArray(codes) || !codes.length) return [];
  const options = await ClinicOption.list({ group: 'package', includeInactive: true });
  return codes
    .map((code) => options.find((o) => o.code === code))
    .filter(Boolean)
    .map((o) => ({ code: o.code, label: o.label, amount: o.price === null || o.price === undefined ? 0 : Number(o.price) }));
}

// Create the PhilHealth claim for a stay when the patient is on PhilHealth
// cover. Idempotent — one claim per admission — and safe to call at any point:
// the cashier can trigger it when the statement of account is posted (so the
// encoder sees it while the patient is still admitted), and discharge /
// referral call it again to stamp the discharge time that starts the 60-day
// filing clock. Never throws — claim creation must not break billing.
async function ensureClaimForAdmission(admissionId, { dischargedAt = null, userId } = {}) {
  try {
    const a = typeof admissionId === 'object' ? admissionId : await Admission.findById(admissionId);
    if (!a || !String(a.medicare || '').startsWith('philhealth')) return null;
    const [record, labor, packages] = await Promise.all([
      svc.buildPatientRecord(await Patient.findById(a.patient_id)),
      Admission.listLabor(a.id),
      resolvePackages(a.philhealth_packages)
    ]);
    const packageAmount = Math.round(packages.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    const hasFhr = labor.some((l) => l.fetal_heart_rate != null);
    const hasCervix = labor.some((l) => l.cervix_cm != null);
    const { claim, created } = await PhilhealthClaim.createIfMissing({
      admissionId: a.id, patientId: a.patient_id,
      patientName: `${a.first_name || ''} ${a.last_name || ''}`.trim() || null,
      memberPin: a.philhealth_pin || record?.philhealth_pin || null,
      packageCodes: (a.philhealth_packages || []).map(String),
      packageAmount,
      dischargedAt: dischargedAt || null,
      documents: {
        pin: Boolean(a.philhealth_pin || record?.philhealth_pin),
        consent_form: Boolean(a.consent_signed),
        philhealth_id: false,
        partograph: hasCervix && hasFhr,
        claim_forms: false
      },
      userId
    });
    // A claim opened early (at cashier time) has no discharge date yet — the
    // 60-day clock only starts once the patient actually leaves the ward.
    if (!created && dischargedAt && claim && !claim.discharged_at) {
      const db = require('../config/db');
      await db.execute(
        'UPDATE philhealth_claims SET discharged_at = ?, updated_at = NOW() WHERE id = ? AND discharged_at IS NULL',
        [dischargedAt, claim.id]
      );
      return PhilhealthClaim.findById(claim.id);
    }
    return claim;
  } catch (e) {
    console.warn('[philhealth] claim auto-create failed:', e.message);
    return null;
  }
}

// PhilHealth step-up referral benefit amounts by stage of care (Circular
// 2026-0004/0006): stabilization, subsequent inpatient care, and completed
// delivery care respectively.
const STEP_UP_BENEFITS = { stage_1: 1600, stage_2: 8500, stage_3: 14700 };

// After a post-delivery referral the stay's claim is a step-up referral claim,
// not the normal delivery benefit. Marks the claim (creating it first if the
// cashier hasn't posted the statement yet) and records the benefit amount.
// Best-effort like ensureClaimForAdmission — never throws.
async function markStepUpClaim(admissionId, stage, userId) {
  try {
    const claim = await ensureClaimForAdmission(admissionId, { dischargedAt: new Date(), userId });
    if (!claim) return null;
    const benefit = STEP_UP_BENEFITS[stage] ?? null;
    await db.execute(
      `UPDATE philhealth_claims
       SET claim_type = 'step_up_referral', benefit_amount = COALESCE(?, benefit_amount),
           updated_by = ?, updated_at = NOW()
       WHERE id = ?`,
      [benefit, userId || null, claim.id]
    );
    return PhilhealthClaim.findById(claim.id);
  } catch (e) {
    console.warn('[philhealth] step-up claim mark failed:', e.message);
    return null;
  }
}

// Referral reversed — the patient wasn't actually sent to the hospital, so the
// stay claim goes back to a normal delivery claim instead of staying marked
// as a step-up benefit that will never be filed that way.
async function resetStepUpClaim(admissionId, userId) {
  try {
    const claim = await PhilhealthClaim.findByAdmissionId(admissionId);
    if (!claim || claim.claim_type !== 'step_up_referral') return null;
    await db.execute(
      `UPDATE philhealth_claims
       SET claim_type = 'delivery', benefit_amount = NULL,
           updated_by = ?, updated_at = NOW()
       WHERE id = ?`,
      [userId || null, claim.id]
    );
    return PhilhealthClaim.findById(claim.id);
  } catch (e) {
    console.warn('[philhealth] step-up claim reset failed:', e.message);
    return null;
  }
}

// PhilHealth's Newborn Care Package (99460) is an independent claim — a baby
// qualifies even when the mother's delivery isn't covered, and it need not be
// attached to her claim (PC 2009-0007 / CF4 per patient). When the mother's
// stay claim already carries 99460 we skip this so the package is never
// claimed twice; otherwise the baby's own admission gets the claim at
// discharge or referral. Best-effort like ensureClaimForAdmission.
async function ensureNewbornCareClaim(admission, { dischargedAt = null, userId } = {}) {
  try {
    if (!admission || admission.stay_kind !== 'newborn' || !admission.mother_admission_id) return null;
    const mother = await Admission.findById(admission.mother_admission_id);
    if (!mother || !String(mother.medicare || '').startsWith('philhealth')) return null;
    const motherCodes = Array.isArray(mother.philhealth_packages) ? mother.philhealth_packages.map(String) : [];
    const motherClaim = await PhilhealthClaim.findByAdmissionId(mother.id);
    const motherClaimCodes = Array.isArray(motherClaim?.package_codes) ? motherClaim.package_codes.map(String) : [];
    // A step-up referral claim pays the stage benefit — the delivery packages
    // ticked on mom's stay (including 99460) are not what gets filed, so they
    // must not block the baby's independent NCP claim.
    const referral = mother.status === 'referred' ? await Admission.getReferral(mother.id).catch(() => null) : null;
    const motherStepUp = motherClaim?.claim_type === 'step_up_referral'
      || Boolean(referral?.step_up_stage && referral.step_up_stage !== 'not_applicable');
    if (!motherStepUp && (motherCodes.includes('99460') || motherClaimCodes.includes('99460'))) return null;
    const packages = await resolvePackages(['99460']);
    if (!packages.length) return null;
    const packageAmount = Math.round(packages.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    const baby = await Patient.findById(admission.patient_id).catch(() => null);
    const babyName = [baby?.first_name, baby?.last_name].filter(Boolean).join(' ') || null;
    const { claim } = await PhilhealthClaim.createIfMissing({
      admissionId: admission.id,
      patientId: admission.patient_id,
      patientName: babyName,
      // The baby is her own PhilHealth member (dependent) — her PIN isn't on
      // the newborn record yet, so leave it blank for the encoder to fill
      // rather than stamp the mother's PIN and risk a wrong-member denial.
      memberPin: null,
      packageCodes: ['99460'],
      packageAmount,
      dischargedAt: dischargedAt || null,
      documents: { pin: false, consent_form: false, philhealth_id: false, partograph: false, claim_forms: false },
      userId,
      claimType: 'newborn_care'
    });
    return claim;
  } catch (e) {
    console.warn('[philhealth] newborn care claim failed:', e.message);
    return null;
  }
}

module.exports = { ensureClaimForAdmission, markStepUpClaim, resetStepUpClaim, ensureNewbornCareClaim, logReimbursementEvents, reimbursementState, STEP_UP_BENEFITS };
