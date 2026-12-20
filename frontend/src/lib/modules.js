// Per-account module access. When an account has allowed_modules set, it fully
// decides which modules that account can open (hidden/read-only/editable).
// NULL = unrestricted. The role-based system stays underneath — module access
// can restrict what a role shows, and role guards still apply inside pages.

export const MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'patients', label: 'Patients' },
  { key: 'consultations', label: 'Consultation / Daily Queue' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'philhealth-claims', label: 'PhilHealth Claims' },
  { key: 'admissions', label: 'Admission and Discharge' },
  { key: 'reports', label: 'Reports' },
  { key: 'pregnancy-tracking', label: 'Pregnancy Tracking' },
  { key: 'monitoring', label: 'Monitoring' },
  { key: 'clinic-settings', label: 'Clinic Settings' },
  { key: 'manage-users', label: 'Manage Users' }
];

const ROUTE_MAP = [
  ['/admin/users', 'manage-users'],
  ['/admin/settings', 'clinic-settings'],
  ['/pregnancy-tracking', 'pregnancy-tracking'],
  ['/transactions', 'transactions'],
  ['/philhealth-claims', 'philhealth-claims'],
  ['/admissions', 'admissions'],
  ['/monitoring', 'monitoring'],
  ['/patients', 'patients'],
  ['/consultations', 'consultations'],
  ['/doctor/consultations', 'consultations'],
  ['/reports', 'reports']
];

export function moduleForPath(pathname) {
  if (!pathname || pathname === '/') return 'dashboard';
  for (const [prefix, key] of ROUTE_MAP) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) return key;
  }
  return null;
}

// Default module access per role — the least-privilege baseline used when an
// account has no allowed_modules override. Mirrors backend/middleware/moduleAccess.js.
export const ROLE_MODULES = {
  clinical_staff: {
    dashboard: 'edit', patients: 'edit', consultations: 'edit', admissions: 'edit',
    transactions: 'edit', reports: 'off', 'pregnancy-tracking': 'off', monitoring: 'off',
    'clinic-settings': 'view', 'philhealth-claims': 'view'
  },
  clinical_consultant: {
    dashboard: 'edit', patients: 'edit', consultations: 'edit', transactions: 'edit',
    admissions: 'edit', reports: 'edit', 'pregnancy-tracking': 'edit', monitoring: 'off',
    'clinic-settings': 'view', 'philhealth-claims': 'view'
  },
  admission_staff: {
    dashboard: 'edit', patients: 'edit', consultations: 'view', transactions: 'edit',
    admissions: 'edit', reports: 'off', 'pregnancy-tracking': 'off', monitoring: 'off',
    'clinic-settings': 'view', 'philhealth-claims': 'view'
  },
  midwife_staff: {
    dashboard: 'edit', patients: 'edit', consultations: 'edit', transactions: 'edit',
    admissions: 'edit', reports: 'edit', 'pregnancy-tracking': 'edit', monitoring: 'edit',
    'clinic-settings': 'view', 'manage-users': 'off', 'philhealth-claims': 'edit'
  },
  it_staff: {
    'clinic-settings': 'edit', 'manage-users': 'edit'
  },
  philhealth_it: {
    'philhealth-claims': 'edit'
  }
};

function level(user, key) {
  if (!user) return 'edit';
  const mods = user.allowed_modules;
  // Per-account overrides win; otherwise the role's defaults apply.
  const effective = (mods && typeof mods === 'object' && !Array.isArray(mods))
    ? mods
    : ROLE_MODULES[user.role];
  if (!effective) return 'edit';
  return effective[key] === 'view' || effective[key] === 'edit' ? effective[key] : 'off';
}

export function canViewModule(user, key) {
  return level(user, key) !== 'off';
}

export function canEditModule(user, key) {
  return level(user, key) === 'edit';
}

const MODULE_ROUTES = {
  dashboard: '/',
  patients: '/patients',
  consultations: '/consultations',
  transactions: '/transactions',
  'philhealth-claims': '/philhealth-claims',
  admissions: '/admissions',
  reports: '/reports',
  'pregnancy-tracking': '/pregnancy-tracking',
  monitoring: '/monitoring',
  'clinic-settings': '/admin/settings',
  'manage-users': '/admin/users'
};

// First module the account can open, in sidebar order — used to bounce users
// off pages their role/modules don't allow instead of showing a dead end.
export function firstAvailableModule(user) {
  const mod = MODULES.find((m) => canViewModule(user, m.key));
  return mod ? MODULE_ROUTES[mod.key] : null;
}
