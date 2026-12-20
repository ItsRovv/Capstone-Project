const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { extractToken } = require('./auth');

// Server-side enforcement of the per-account module access set in Manage Users.
// allowed_modules = { 'module-key': 'view' | 'edit' } — a missing key means hidden,
// NULL means unrestricted. 'view' allows reading only; 'edit' allows everything.
const PREFIXES = [
  ['/pregnancy-tracking', 'pregnancy-tracking'],
  ['/consultation-transactions', 'transactions'],
  ['/consultations', 'consultations'],
  ['/queue', 'consultations'],
  ['/admissions', 'admissions'],
  ['/monitoring', 'monitoring'],
  ['/patients', 'patients'],
  ['/reports', 'reports'],
  ['/summary', 'reports'],
  ['/clinic', 'clinic-settings'],
  ['/claims', 'philhealth-claims']
];

// Reads that other modules depend on (patient pickers, clinic option lists) stay
// open even when the owning module is hidden; writes always need 'edit'.
const SHARED_READS = new Set(['patients', 'clinic-settings']);

// Follow-up rosters are consumed by both the Monitoring module (midwife) and
// the Consultation module (staff/doctor), so either module's access unlocks them.
const FOLLOWUP_MODULES = ['monitoring', 'consultations'];
const FOLLOWUP_PATHS = new Set(['/monitoring/followups-month', '/monitoring/return-visits', '/monitoring/recent-activity']);

const LABELS = {
  'pregnancy-tracking': 'Pregnancy Tracking', transactions: 'Transactions', consultations: 'Consultation',
  admissions: 'Admission and Discharge', monitoring: 'Monitoring', patients: 'Patients',
  reports: 'Reports', 'clinic-settings': 'Clinic Settings', 'philhealth-claims': 'PhilHealth Claims'
};

// Default module access per role, used when an account has no allowed_modules
// override. This is the least-privilege baseline: each role only gets the
// modules its job needs. 'manage-users' is guarded by requireRole, not here.
const ROLE_MODULES = {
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
    'clinic-settings': 'view', 'philhealth-claims': 'edit'
  },
  it_staff: {
    'clinic-settings': 'edit'
  },
  // The reimbursement tracker gets exactly one module: the claims worklist.
  philhealth_it: {
    'philhealth-claims': 'edit'
  }
};

// Modules that expose patient data — IT staff must never reach them, not even
// the shared read paths used by pickers elsewhere in the app.
const IT_BLOCKED = new Set(['patients', 'consultations', 'transactions', 'admissions', 'monitoring', 'reports', 'pregnancy-tracking', 'philhealth-claims']);

const TTL_MS = 10 * 1000;
const cache = new Map();

function clearCache(userId) {
  if (userId === undefined) cache.clear();
  else cache.delete(Number(userId));
}

async function loadModules(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const row = await User.findById(userId);
  let mods = row ? row.allowed_modules : null;
  if (typeof mods === 'string') { try { mods = JSON.parse(mods); } catch { mods = null; } }
  if (!mods || typeof mods !== 'object' || Array.isArray(mods)) mods = null;
  const data = { mods, role: row?.role || null };
  cache.set(userId, { data, at: Date.now() });
  return data;
}

function moduleFor(path) {
  const hit = PREFIXES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return hit ? hit[1] : null;
}

async function moduleAccess(req, res, next) {
  try {
    const key = moduleFor(req.path);
    if (!key) return next();

    const token = extractToken(req);
    if (!token) return next();
    let payload;
    try { payload = jwt.verify(token, process.env.JWT_SECRET); } catch { return next(); }

    const { mods, role } = await loadModules(payload.id) || {};
    // Per-account overrides win; otherwise fall back to the role's defaults.
    // The DB role is used (not the JWT claim) so role changes apply immediately.
    const effective = mods || ROLE_MODULES[role] || null;
    if (!effective) return next();

    // IT staff never gets patient data — not even shared picker reads.
    if (role === 'it_staff' && IT_BLOCKED.has(key)) {
      return res.status(403).json({ message: 'Your account does not have access to patient data.' });
    }

    const readOnlyMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (readOnlyMethod && SHARED_READS.has(key)) return next();

    let level;
    if (FOLLOWUP_PATHS.has(req.path)) {
      const levels = FOLLOWUP_MODULES.map((k) => effective[k]);
      level = levels.includes('edit') ? 'edit' : levels.includes('view') ? 'view' : 'off';
    } else {
      level = effective[key] === 'view' || effective[key] === 'edit' ? effective[key] : 'off';
    }
    if (level === 'off') {
      return res.status(403).json({ message: `Your account does not have access to ${LABELS[key]}.` });
    }
    if (level === 'view' && !readOnlyMethod) {
      return res.status(403).json({ message: `Your account has read-only access to ${LABELS[key]}.` });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = moduleAccess;
module.exports.clearCache = clearCache;
module.exports.moduleFor = moduleFor;
