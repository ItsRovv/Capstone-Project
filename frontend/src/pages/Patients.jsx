import { Fragment, useEffect, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button } from '../components/UI/Button';
import { HoldButton } from '../components/UI/HoldButton';
import { Magnetic } from '../components/UI/Magnetic';
import { Modal } from '../components/UI/Modal';
import { Spinner } from '../components/UI/Spinner';
import { TableSkeleton, Swap } from '../components/UI/Skeleton';
import { EmptyState } from '../components/UI/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { useAuth } from '../contexts/AuthContext';
import { patientService } from '../services/patientService';
import { admissionService } from '../services/admissionService';
import { StatusChip } from '../components/admission/StatusChip';
import { apiError } from '../services/api';
import { PatientForm } from '../components/PatientForm';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  const diff = Date.now() - d.getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

export function Patients() {
  const { onOpenMenu } = useOutletContext();
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const action = searchParams.get('action');

  const [patients, setPatients] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  // Plain state — the patient search starts fresh on every visit.
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [admitMap, setAdmitMap] = useState(new Map());

  const LIMIT = 50;
  const totalPages = Math.max(1, Math.ceil(total / LIMIT));

  async function load(q = search, p = page, silent = false) {
    if (!silent) setLoading(true);
    try {
      const [res, admittedRes] = await Promise.all([
        patientService.list(q, { page: p, limit: LIMIT, grouped: true }),
        admissionService.current().catch(() => undefined)
      ]);
      setPatients(res.data || []);
      setTotal(res.total || 0);
      if (admittedRes !== undefined) {
        setAdmitMap(new Map((admittedRes || []).map((a) => [a.patient_id, a])));
      }
    } catch (err) {
      if (!silent) toast.error(apiError(err, 'Failed to load patients'));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  // Silent background refresh — list and admission badges stay live.
  useAutoRefresh(() => load(search, page, true), 3000);

  // Reset to page 1 whenever the search term changes (debounced).
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      load(search, 1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    load(search, page);
  }, [page]);

  // Auto-open add modal when ?action=add
  useEffect(() => {
    if (action === 'add') {
      setEditing(null);
      setModalOpen(true);
      // clean the param so refresh doesn't re-open
      setSearchParams({}, { replace: true });
    }
  }, [action]);

  async function handleCreate(payload) {
    setSubmitting(true);
    try {
      await patientService.create(payload);
      toast.success('Patient added');
      setModalOpen(false);
      setEditing(null);
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not add patient'));
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await patientService.remove(deleteTarget.id);
      toast.success('Patient deleted');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(apiError(err, 'Delete failed'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="h-full flex flex-col">
      <Topbar
        title="Patients"
        subtitle="All registered patients at JLMC."
        onMenuClick={onOpenMenu}
        search={search}
        onSearchChange={setSearch}
        right={
          <Magnetic>
            <Button
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Icon.Plus width={16} height={16} />
              <span className="hidden sm:inline">Add patient</span>
            </Button>
          </Magnetic>
        }
      />

      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-4 md:pb-8">
        <div className="w-full px-4 md:px-8 space-y-4">
          <h2 className="text-base font-semibold text-ink-900">Patient Records</h2>
          <Card padding="p-0" className="overflow-hidden">
            <Swap loading={loading} skeleton={<TableSkeleton rows={8} cols={6} bare />}>
            {patients.length === 0 ? (
              <EmptyState
              icon={<Icon.Users width={40} height={40} />}
              title={search ? 'No matches' : 'No patients yet'}
              description={
                search
                  ? `Nothing matches "${search}". Try a different search.`
                  : 'Add your first patient to get started.'
              }
              action={
                <Button
                  onClick={() => {
                    setEditing(null);
                    setModalOpen(true);
                  }}
                >
                  <Icon.Plus width={16} height={16} /> Add patient
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-base">
                <thead className="bg-ink-50 text-ink-600 text-sm uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-3 sm:px-6 py-3 font-semibold">Name</th>
                    <th className="text-left px-6 py-3 font-semibold hidden sm:table-cell">Age</th>
                    <th className="text-left px-6 py-3 font-semibold hidden sm:table-cell">Sex</th>
                    <th className="text-left px-6 py-3 font-semibold hidden md:table-cell">
                      Contact
                    </th>
                    <th className="text-left px-6 py-3 font-semibold hidden lg:table-cell">
                      Registered
                    </th>
                    <th className="text-right px-3 sm:px-6 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {patients.map((p) => (
                    <Fragment key={p.id}>
                    <tr className="hover:bg-ink-50/60 transition-colors">
                      <td className="px-3 sm:px-6 py-3">
                        <Link
                          to={`/patients/${p.id}`}
                          className="flex items-center gap-3 group min-w-0"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-ink-900 group-hover:text-primary-700 break-words">
                              {p.first_name} {p.last_name}
                            </p>
                            {p.personal_info?.kind === 'newborn' && (
                              <span className="inline-block mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary-700 bg-primary-50 border border-primary-100 rounded px-1.5 py-0.5">
                                Newborn
                              </span>
                            )}
                            <p className="text-sm text-ink-500 sm:hidden">
                              {[(p.age || ageFromDob(p.date_of_birth)) && `${p.age || ageFromDob(p.date_of_birth)} y/o`, p.sex].filter(Boolean).join(' · ') || '—'}
                            </p>
                            <p className="text-sm text-ink-500 md:hidden">
                              {p.contact_number || '—'}
                            </p>
                          </div>
                        </Link>
                        {admitMap.has(p.id) && <div className="mt-1.5 sm:hidden"><StatusChip status={admitMap.get(p.id).status} className="!text-xs !px-2 !py-1 !rounded-md" /></div>}
                      </td>
                      <td className="px-6 py-3.5 text-ink-700 hidden sm:table-cell">
                        {p.age || ageFromDob(p.date_of_birth) || '—'}
                      </td>
                      <td className="px-6 py-3.5 text-ink-700 hidden sm:table-cell">{p.sex || '—'}</td>
                      <td className="px-6 py-3.5 text-ink-700 hidden md:table-cell">
                        {p.contact_number || '—'}
                      </td>
                      <td className="px-6 py-3.5 text-ink-500 hidden lg:table-cell whitespace-nowrap">
                        {formatDate(p.created_at)}
                      </td>
                      <td className="px-2 sm:px-6 py-3 text-right align-middle">
                        <div className="inline-flex items-center gap-0.5 sm:gap-1">
                          <Link to={`/patients/${p.id}`}>
                            <Button variant="ghost" size="sm" className="!text-base">
                              View
                            </Button>
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(p)}
                            className="text-ink-500 hover:!text-red-600 hover:!bg-red-50"
                            aria-label="Delete"
                          >
                            <Icon.Trash width={16} height={16} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {/* Newborn stays nest under their mother — they aren't
                        regular patient registrations. */}
                    {(p.newborns || []).map((baby) => (
                      <tr key={`baby-${baby.id}`} className="bg-primary-50/40">
                        <td className="px-3 sm:px-6 py-2.5 sm:pl-12">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-primary-400 select-none" aria-hidden="true">└</span>
                            <Link
                              to={`/patients/${baby.id}`}
                              className="font-medium text-ink-800 hover:text-primary-700 break-words"
                            >
                              {baby.first_name} {baby.last_name}
                            </Link>
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-primary-700 bg-white border border-primary-100 rounded px-1.5 py-0.5">
                              Newborn stay
                            </span>
                            {admitMap.has(baby.id) && (
                              <StatusChip status={admitMap.get(baby.id).status} className="!text-xs !px-2 !py-1 !rounded-md" />
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-2.5 text-ink-500 hidden sm:table-cell">
                          {baby.date_of_birth
                            ? `${Math.max(0, Math.floor((Date.now() - new Date(baby.date_of_birth).getTime()) / 86400000))}d`
                            : '—'}
                        </td>
                        <td className="px-6 py-2.5 text-ink-500 hidden sm:table-cell">
                          {baby.sex === 'Female' ? 'Girl' : baby.sex === 'Male' ? 'Boy' : baby.sex || '—'}
                        </td>
                        <td className="px-6 py-2.5 text-ink-500 hidden md:table-cell">—</td>
                        <td className="px-6 py-2.5 text-ink-500 hidden lg:table-cell whitespace-nowrap">
                          {formatDate(baby.created_at)}
                        </td>
                        <td className="px-2 sm:px-6 py-2.5 text-right">
                          <Link to={`/patients/${baby.id}`}>
                            <Button variant="ghost" size="sm" className="!text-base">
                              View
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
            </Swap>
        </Card>

        {!loading && total > LIMIT && (
          <div className="flex items-center justify-between mt-4 text-sm text-ink-600">
            <span>
              Page {page} of {totalPages} · {total} patient{total === 1 ? '' : 's'}
            </span>
            <div className="inline-flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        title={editing ? 'Edit patient' : 'New patient'}
        size="xl"
      >
        <PatientForm
          initial={editing}
          submitting={submitting}
          onCancel={() => {
            setModalOpen(false);
            setEditing(null);
          }}
          onSubmit={handleCreate}
        />
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete patient"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              No
            </Button>
            <HoldButton onConfirm={handleDelete}>Yes, delete</HoldButton>
          </>
        }
      >
        <p className="text-ink-700">
          Are you sure you want to delete{' '}
          <strong>
            {deleteTarget?.first_name} {deleteTarget?.last_name}
          </strong>
          ?
        </p>
      </Modal>

    </div>
  );
}
