// Shared role helpers used across routing, redirects, and navigation.
//
// Roles:
//   midwife_staff       — clinic owner: everything clinical + reports + monitoring
//   clinical_consultant — consultations (pre/post-natal/normal) + billing + reports
//   clinical_staff      — front desk: queues patients and lists basic info
//   admission_staff     — Admission & Discharge records and item checklists
//   it_staff            — system admin: Manage Users + Clinic Settings, no patient data
//   philhealth_it       — PhilHealth reimbursement tracker: claims worklist only

export const STAFF_ROLES = ['clinical_staff', 'clinical_consultant', 'admission_staff', 'midwife_staff'];
export const IT_STAFF_ROLE = 'it_staff';
export const PHILHEALTH_IT_ROLE = 'philhealth_it';
export const CLINIC_APP_ROLES = [...STAFF_ROLES, IT_STAFF_ROLE, PHILHEALTH_IT_ROLE];

// Roles that perform clinical work (consultations, charting, signing).
export const CLINICAL_ROLES = ['clinical_consultant', 'midwife_staff'];

export function isStaff(role) {
  return STAFF_ROLES.includes(role);
}

/**
 * The landing route a user should be sent to after login.
 * IT staff land on Manage Users; everyone else lands on the dashboard.
 * Unknown / legacy roles are sent back to login.
 */
export function roleHome(role) {
  if (role === IT_STAFF_ROLE) return '/admin/users';
  if (role === PHILHEALTH_IT_ROLE) return '/philhealth-claims';
  return STAFF_ROLES.includes(role) ? '/' : '/login';
}
