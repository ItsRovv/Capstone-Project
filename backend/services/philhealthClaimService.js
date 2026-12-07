const Patient = require('../models/Patient');
const db = require('../config/db');
const Admission = require('../models/Admission');
const ClinicOption = require('../models/ClinicOption');
const PhilhealthClaim = require('../models/PhilhealthClaim');
const svc = require('./admissionService');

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

module.exports = { ensureClaimForAdmission, markStepUpClaim, STEP_UP_BENEFITS };
