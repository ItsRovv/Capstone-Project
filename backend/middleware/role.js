/**
 * Role-based access control middleware.
 * Use after `auth`:
 *   router.delete('/users/:id', auth, requireRole('it_staff'), handler)
 *
 * Roles:
 *   midwife_staff      — clinic owner: full clinical access + reports + monitoring
 *   clinical_consultant— performs consultations (pre/post-natal/normal) + billing + reports
 *   clinical_staff     — front desk: queues patients and lists basic info
 *   admission_staff    — runs Admission & Discharge records and item checklists
 *   it_staff           — system admin: Manage Users + Clinic Settings only, no patient data
 *   philhealth_it      — PhilHealth reimbursement tracker: claims list + filing/payment status only
 */
function requireRole(...allowed) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Access token required' });
    }
    if (!allowed.includes(req.user.role)) {
      return res
        .status(403)
        .json({ message: `Forbidden: requires one of [${allowed.join(', ')}]` });
    }
    next();
  };
}

const CLINICAL_STAFF = 'clinical_staff';
const CLINICAL_CONSULTANT = 'clinical_consultant';
const ADMISSION_STAFF = 'admission_staff';
const MIDWIFE_STAFF = 'midwife_staff';
const IT_STAFF = 'it_staff';
const PHILHEALTH_IT = 'philhealth_it';

// Everyone who works with patient data. IT staff is excluded on purpose —
// system administrators never see clinical records.
const STAFF_ROLES = [CLINICAL_STAFF, CLINICAL_CONSULTANT, ADMISSION_STAFF, MIDWIFE_STAFF];

// Clinical consultants and the owner midwife perform consultations and chart.
const CLINICAL_ROLES = [CLINICAL_CONSULTANT, MIDWIFE_STAFF];
const requireClinical = requireRole(...CLINICAL_ROLES);

// Signing clinical entries (notes, vitals, labor, delivery, discharge, referral):
// consultants and the owner midwife. Front-desk and admission staff cannot sign.
const SIGNER_ROLES = CLINICAL_ROLES;
function requireClinicalSigner(req, res, next) {
  if (!req.user) return res.status(401).json({ message: 'Access token required' });
  if (SIGNER_ROLES.includes(req.user.role)) return next();
  return res.status(403).json({ message: `Forbidden: requires one of [${SIGNER_ROLES.join(', ')}]` });
}

// Admission paperwork: consultants, owner midwife, and admission staff.
// Covers creating/editing stays, items used, packages, and the discharge checklist.
const ADMISSION_OPS_ROLES = [...CLINICAL_ROLES, ADMISSION_STAFF];
const requireAdmissionOps = requireRole(...ADMISSION_OPS_ROLES);

// Everyone who may open the Admission and Discharge screens (clinical staff view only).
const ADMISSION_ROLES = [...STAFF_ROLES];
const requireAdmissionAccess = requireRole(...ADMISSION_ROLES);

// PhilHealth claims worklist: clinical staff plus the dedicated reimbursement
// tracker. The tracker sees claim status and amounts only — module access keeps
// every other patient-data endpoint closed to that role.
const CLAIMS_ROLES = [...STAFF_ROLES, PHILHEALTH_IT];
const requireClaimsAccess = requireRole(...CLAIMS_ROLES);

// True when the caller is a clinical role (consultant or owner midwife) — used
// for overrides on locked or referred stays that front-desk roles cannot touch.
const isClinical = (req) => CLINICAL_ROLES.includes(req.user?.role);

module.exports = requireRole;
module.exports.requireStaff = requireRole(...STAFF_ROLES);
module.exports.requireClinical = requireClinical;
module.exports.requireClinicalSigner = requireClinicalSigner;
module.exports.requireAdmissionOps = requireAdmissionOps;
module.exports.requireAdmissionAccess = requireAdmissionAccess;
module.exports.requireClaimsAccess = requireClaimsAccess;
module.exports.isClinical = isClinical;
module.exports.CLINICAL_ROLES = CLINICAL_ROLES;
module.exports.SIGNER_ROLES = SIGNER_ROLES;
module.exports.STAFF_ROLES = STAFF_ROLES;
module.exports.ADMISSION_ROLES = ADMISSION_ROLES;
module.exports.ADMISSION_OPS_ROLES = ADMISSION_OPS_ROLES;
module.exports.ROLES = { CLINICAL_STAFF, CLINICAL_CONSULTANT, ADMISSION_STAFF, MIDWIFE_STAFF, IT_STAFF, PHILHEALTH_IT };
