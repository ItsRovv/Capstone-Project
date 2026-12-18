import { useState, useEffect } from 'react';
import { useToast } from '../components/UI/Toast';
import { Button } from '../components/UI/Button';
import { HoldButton } from '../components/UI/HoldButton';
import { Input, Select } from '../components/UI/Input';
import { Modal } from '../components/UI/Modal';
import { RoleBadge } from '../components/UI/Badge';
import { Spinner } from '../components/UI/Spinner';
import { Icon } from '../components/Icon';
import { useAuth } from '../contexts/AuthContext';
import api, { apiError } from '../services/api';
import { MODULES, ROLE_MODULES } from '../lib/modules';
import { useDraftState, readFormDraft, writeFormDraft, clearFormDraft } from '../hooks/useFormDraft';

const EMPTY_FORM = { name: '', username: '', email: '', password: '', role: 'clinical_staff' };

const ROLE_OPTIONS = [
  { value: 'clinical_staff', label: 'Clinical Staff' },
  { value: 'clinical_consultant', label: 'Clinical Consultant' },
  { value: 'admission_staff', label: 'Admission Staff' },
  { value: 'midwife_staff', label: 'Midwife Staff (Owner)' },
  { value: 'it_staff', label: 'IT Staff' },
  { value: 'philhealth_it', label: 'IT Staff PhilHealth' }
];

const ROLE_SELECT_OPTIONS = ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>);

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

// Shows whether an account is in use right now, and when it was last seen.
// last_seen_at updates while the person uses any page in the app (max once per ~90 s).
// "Active now" means a stamp within the last minute — idle or logged-out users
// fall through to "X min/hr/days/mo ago".
function ActivityBadge({ user }) {
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
        <span className="w-2 h-2 rounded-full bg-red-500" />
        Locked out
      </span>
    );
  }
  if (!user.last_seen_at) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-400">
        <span className="w-2 h-2 rounded-full bg-ink-300" />
        Never logged in
      </span>
    );
  }
  const mins = Math.round((Date.now() - new Date(user.last_seen_at).getTime()) / 60000);
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  let text, cls, dot;
  if (mins <= 1) {
    text = 'Active now'; cls = 'text-emerald-700'; dot = 'bg-emerald-500 animate-pulse';
  } else if (mins < 60) {
    text = `${plural(mins, 'min', 'mins')} ago`; cls = 'text-ink-600'; dot = 'bg-amber-400';
  } else if (mins < 60 * 24) {
    text = `${plural(Math.round(mins / 60), 'hr', 'hrs')} ago`; cls = 'text-ink-600'; dot = 'bg-amber-400';
  } else if (mins < 60 * 24 * 30) {
    text = `${plural(Math.round(mins / (60 * 24)), 'day', 'days')} ago`; cls = 'text-ink-500'; dot = 'bg-ink-300';
  } else {
    text = `${plural(Math.round(mins / (60 * 24 * 30)), 'mo', 'mos')} ago`; cls = 'text-ink-500'; dot = 'bg-ink-300';
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${cls}`} title={`Last seen ${new Date(user.last_seen_at).toLocaleString()}`}>
      <span className={`w-2 h-2 rounded-full ${dot}`} />
      {text}
    </span>
  );
}

const MODULE_LEVELS = ['off', 'view', 'edit'];
const LEVEL_LABEL = { off: 'Hidden', view: 'View', edit: 'Edit' };
const LEVEL_ACTIVE = {
  off: 'bg-ink-600 text-white',
  view: 'bg-amber-500 text-white',
  edit: 'bg-emerald-600 text-white'
};
const IT_ONLY = ['manage-users', 'clinic-settings'];
const ALL_EDIT = Object.fromEntries(MODULES.map((m) => [m.key, 'edit']));

// Per-module access picker. 'off' hides the module entirely; 'view' opens it
// read-only; 'edit' is full access. Manage Users and Clinic Settings stay
// admin-only and are not offered for other roles.
function ModuleAccessGrid({ value, onChange, role }) {
  return (
    <div className="rounded-lg border border-ink-200 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 bg-ink-50/60 border-b border-ink-100">
        <p className="text-xs font-bold text-ink-500 uppercase tracking-wider">Module access</p>
        <button
          type="button"
          onClick={() => onChange({ ...ALL_EDIT })}
          className="text-[11px] font-medium text-primary-700 hover:text-primary-800 hover:underline"
        >
          All editable
        </button>
      </div>
      <div className="divide-y divide-ink-100 max-h-56 overflow-y-auto">
        {MODULES.filter((m) => role === 'it_staff' || !IT_ONLY.includes(m.key)).map((m) => {
          const lvl = value[m.key] || 'off';
          return (
            <div key={m.key} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="text-sm text-ink-800">{m.label}</span>
              <div className="inline-flex rounded-md border border-ink-200 overflow-hidden">
                {MODULE_LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => onChange({ ...value, [m.key]: l })}
                    className={`px-2 py-1 text-[11px] font-medium transition-colors ${
                      lvl === l ? LEVEL_ACTIVE[l] : 'text-ink-400 hover:bg-ink-50'
                    }`}
                  >
                    {LEVEL_LABEL[l]}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-ink-400 px-3 py-2 border-t border-ink-100 bg-ink-50/40">
        Hidden removes it from the sidebar · View opens it read-only · Edit is full access.
      </p>
    </div>
  );
}

export function ManageUsers() {
  const toast = useToast();
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  // Create-user modal (reuses /auth/register with admin token sent automatically)
  const [createOpen, setCreateOpen] = useState(false);
  // Password is kept out of the stored draft — everything else survives reloads.
  const [createForm, setCreateForm, createDraft] = useDraftState('manageusers:create:form', EMPTY_FORM, (f) => ({ ...f, password: '' }));
  const [creating, setCreating] = useState(false);

  // Edit modal
  const [editTarget, setEditTarget] = useState(null); // user object
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Per-account module access (admin accounts only)
  const [createModules, setCreateModules, createModulesDraft] = useDraftState('manageusers:create:modules', { ...ROLE_MODULES.clinical_staff });
  const [editModules, setEditModules] = useState({ ...ALL_EDIT });

  async function fetchUsers(silent = false) {
    if (!silent) setLoading(true);
    try {
      const { data } = await api.get('/auth/users');
      setUsers(data);
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load users'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  // Refresh the list silently every 3 s so activity changes (log-ins,
  // log-outs, idles) appear without a page reload.
  useEffect(() => {
    fetchUsers();
    const timer = setInterval(() => fetchUsers(true), 3000);
    return () => clearInterval(timer);
  }, []);

  // ── Create ──────────────────────────────────────────────────────────────────
  const updateCreate = (k) => (e) => {
    const v = e.target.value;
    setCreateForm((f) => ({ ...f, [k]: v }));
    if (k === 'role' && ROLE_MODULES[v]) setCreateModules({ ...ROLE_MODULES[v] });
  };

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const { data } = await api.post('/auth/register', createForm);
      if (data?.user?.id) {
        await api.put(`/auth/users/${data.user.id}`, {
          name: createForm.name, email: createForm.email, role: createForm.role,
          username: createForm.username || null, allowed_modules: createModules
        }).catch(() => {});
      }
      toast.success(
        `User "${createForm.name}" created. They can now sign in with their password.`
      );
      setCreateOpen(false);
      createDraft.reset();
      createModulesDraft.reset();
      fetchUsers();
    } catch (err) {
      toast.error(apiError(err, 'Failed to create user'));
    } finally {
      setCreating(false);
    }
  }

  // ── Edit ────────────────────────────────────────────────────────────────────
  // Edits survive refresh too — password is never persisted (secret, not a draft).
  const editDraftKey = (uid) => `manageusers:edit:${uid}`;

  useEffect(() => {
    if (!editTarget) return;
    writeFormDraft(editDraftKey(editTarget.id), { form: { ...editForm, password: '' }, modules: editModules });
  }, [editTarget, editForm, editModules]);

  function openEdit(user) {
    const stored = readFormDraft(editDraftKey(user.id));
    const base = { name: user.name, username: user.username || '', email: user.email, role: user.role, password: '', can_sign_clinical: Boolean(user.can_sign_clinical) };
    setEditTarget(user);
    setEditForm(stored?.form ? { ...base, ...stored.form, password: '' } : base);
    setEditModules(stored?.modules && typeof stored.modules === 'object'
      ? stored.modules
      : (user.allowed_modules && typeof user.allowed_modules === 'object' ? { ...user.allowed_modules } : { ...(ROLE_MODULES[user.role] || ALL_EDIT) }));
  }

  const updateEdit = (k) => (e) => setEditForm((f) => ({ ...f, [k]: e.target.value }));

  // Inline role change directly from the table
  async function handleInlineRoleChange(user, newRole) {
    if (newRole === user.role) return;
    try {
      const { data } = await api.put(`/auth/users/${user.id}`, {
        name: user.name,
        username: user.username || null,
        email: user.email,
        role: newRole
      });
      toast.success(`${user.name}'s role updated to ${newRole}`);
      fetchUsers();
    } catch (err) {
      toast.error(apiError(err, 'Failed to update role'));
    }
  }

  async function handleEdit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { name: editForm.name, email: editForm.email, role: editForm.role, username: editForm.username || null, can_sign_clinical: ['clinical_consultant', 'midwife_staff'].includes(editForm.role) ? Boolean(editForm.can_sign_clinical) : false, allowed_modules: editModules };
      if (editForm.password) payload.password = editForm.password;
      const { data } = await api.put(`/auth/users/${editTarget.id}`, payload);
      toast.success(data.message || 'User updated');
      clearFormDraft(editDraftKey(editTarget.id));
      setEditTarget(null);
      fetchUsers();
    } catch (err) {
      toast.error(apiError(err, 'Failed to update user'));
    } finally {
      setSaving(false);
    }
  }

  // ── Delete ───────────────────────────────────────────────────────────────────
  async function handleDelete() {
    setDeleting(true);
    try {
      await api.delete(`/auth/users/${deleteTarget.id}`);
      toast.success(`User "${deleteTarget.name}" deleted`);
      setDeleteTarget(null);
      fetchUsers();
    } catch (err) {
      toast.error(apiError(err, 'Failed to delete user'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-shrink-0 px-4 md:px-8 pt-4 md:pt-8 pb-4 md:pb-6">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg md:text-2xl font-display font-bold text-ink-900 leading-tight">Manage Users</h1>
            <p className="text-ink-500 text-xs sm:text-sm mt-0.5 sm:mt-1">Create and manage staff accounts.</p>
          </div>
          <Button onClick={() => setCreateOpen(true)} className="flex-shrink-0" aria-label="Add user">
            <Icon.Plus width={16} height={16} /> <span className="hidden sm:inline">Add User</span>
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-4 md:pb-8">
        <div className="px-4 md:px-8">
          {loading ? (
            <div className="flex justify-center py-16"><Spinner /></div>
          ) : (
            <div className="card overflow-x-auto p-0">
          <table className="w-full text-base">
            <thead>
              <tr className="bg-ink-50 border-b border-ink-100 text-ink-600 text-left">
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium hidden md:table-cell">Username</th>
                <th className="px-4 py-3 font-medium hidden md:table-cell">Email</th>
                <th className="px-3 sm:px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium hidden sm:table-cell">Activity</th>
                <th className="px-4 py-3 font-medium hidden lg:table-cell">Date Created</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-ink-400">
                    No users found.
                  </td>
                </tr>
              )}
              {users.map((u) => (
                <tr key={u.id} className="border-b border-ink-50 hover:bg-ink-50/50 transition-colors">
                  <td className="px-3 sm:px-4 py-3 font-medium text-ink-900">
                    <div className="flex items-center gap-2">
                      <span className="break-words">{u.name}</span>
                      {u.id === currentUser?.id && (
                        <span className="text-[11px] text-primary-600 font-bold bg-primary-50 px-1.5 py-0.5 rounded flex-shrink-0">You</span>
                      )}
                    </div>
                    <div className="md:hidden text-xs font-normal text-ink-500 mt-0.5 space-y-0.5">
                      {u.username && <p>@{u.username}</p>}
                      <p className="break-all">{u.email}</p>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-ink-600 hidden md:table-cell">
                    {u.username ? (
                      <span className="font-mono text-xs bg-ink-50 px-2 py-0.5 rounded">@{u.username}</span>
                    ) : (
                      <span className="text-ink-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-600 hidden md:table-cell">{u.email}</td>
                  <td className="px-3 sm:px-4 py-3">
                    <select
                      value={u.role}
                      onChange={(e) => handleInlineRoleChange(u, e.target.value)}
                      disabled={u.id === currentUser?.id}
                      className="text-xs font-semibold rounded-lg px-2 py-1 border border-ink-200 outline-none focus:ring-2 focus:ring-primary-300 cursor-pointer bg-white disabled:opacity-60 disabled:cursor-not-allowed"
                      title={u.id === currentUser?.id ? "You can't change your own role" : 'Change role'}
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r.value} value={r.value}>{r.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell"><ActivityBadge user={u} /></td>
                  <td className="px-4 py-3 text-ink-500 hidden lg:table-cell">{formatDate(u.created_at)}</td>
                  <td className="px-2 sm:px-4 py-3">
                    <div className="flex flex-col sm:flex-row gap-1 sm:gap-2 items-end sm:justify-end">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>Edit</Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-600 hover:bg-red-50"
                      disabled={u.id === currentUser?.id}
                      onClick={() => setDeleteTarget(u)}
                    >
                      Delete
                    </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
        </div>
      </div>

      {/* ── Create User Modal ─────────────────────────────────────────────── */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New User"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button form="create-user-form" type="submit" loading={creating}>Create</Button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={handleCreate} className="space-y-4">
          <Input label="Full name" value={createForm.name} onChange={updateCreate('name')} required />
          <Input
            label="Username (optional)"
            value={createForm.username}
            onChange={updateCreate('username')}
            placeholder="dr.smith"
            hint="3-50 chars: letters, numbers, dots, hyphens, underscores. User can log in with this instead of email."
          />
          <Input type="email" label="Email" value={createForm.email} onChange={updateCreate('email')} required />
          <Input
            type="password"
            label="Password"
            value={createForm.password}
            onChange={updateCreate('password')}
            required
            minLength={8}
            hint="Min 8 chars — uppercase, lowercase, number, and special character."
          />
          <Select label="Role" value={createForm.role} onChange={updateCreate('role')}>
            {ROLE_SELECT_OPTIONS}
          </Select>
          <ModuleAccessGrid value={createModules} onChange={setCreateModules} role={createForm.role} />
        </form>
      </Modal>

      {/* ── Edit User Modal ───────────────────────────────────────────────── */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit "${editTarget?.name}"`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button form="edit-user-form" type="submit" loading={saving}>Save</Button>
          </>
        }
      >
        <form id="edit-user-form" onSubmit={handleEdit} className="space-y-4">
          <Input label="Full name" value={editForm.name} onChange={updateEdit('name')} required />
          <Input
            label="Username (optional)"
            value={editForm.username}
            onChange={updateEdit('username')}
            placeholder="dr.smith"
            hint="3-50 chars: letters, numbers, dots, hyphens, underscores. User can log in with this instead of email."
          />
          <Input type="email" label="Email" value={editForm.email} onChange={updateEdit('email')} required />
          <Input
            type="password"
            label="New Password"
            value={editForm.password}
            onChange={updateEdit('password')}
            minLength={8}
            hint="Leave blank to keep the current password. If set, must meet the password policy."
          />
          <Select label="Role" value={editForm.role} onChange={updateEdit('role')}>
            {ROLE_SELECT_OPTIONS}
          </Select>
          <ModuleAccessGrid value={editModules} onChange={setEditModules} role={editForm.role} />
          {['clinical_consultant', 'midwife_staff'].includes(editForm.role) && (
            <label className="flex items-start gap-2.5 text-sm text-ink-800 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600"
                checked={Boolean(editForm.can_sign_clinical)}
                onChange={(e) => setEditForm((f) => ({ ...f, can_sign_clinical: e.target.checked }))}
              />
              <span>
                <span className="font-medium">Can sign clinical entries</span>
                <span className="block text-xs text-ink-500">Allows this account to sign notes, vitals, labor, delivery or discharge entries.</span>
              </span>
            </label>
          )}
        </form>
      </Modal>

      {/* ── Delete Confirmation Modal ─────────────────────────────────────── */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete User"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <HoldButton onConfirm={handleDelete}>Hold to delete</HoldButton>
          </>
        }
      >
        <p className="text-ink-700">
          Are you sure you want to permanently delete{' '}
          <strong>{deleteTarget?.name}</strong>? This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
