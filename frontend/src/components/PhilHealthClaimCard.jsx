import { useCallback, useEffect, useRef, useState } from 'react';
import { Card } from './UI/Card';
import { Button } from './UI/Button';
import { Modal } from './UI/Modal';
import { useToast } from './UI/Toast';
import { admissionService } from '../services/admissionService';
import { patientService } from '../services/patientService';
import { apiError } from '../services/api';
import { useDraftState, readFormDraft } from '../hooks/useFormDraft';

const LABELS = {
  awaiting_filing: { text: 'Awaiting filing', cls: 'bg-ink-100 text-ink-600 border-ink-200' },
  awaiting_payment: { text: 'Filed — waiting for payment', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  partially_paid: { text: 'Partially reimbursed', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  reimbursed: { text: 'Reimbursed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
};

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

const toDateInput = (v) => (v ? String(v).slice(0, 10) : '');

/**
 * Simple PhilHealth claim record on a stay. The system already knows the PIN,
 * packages and expected amount — staff only record when it was filed, the
 * reference number, and what PhilHealth paid. The label is derived, never set.
 */
export function PhilHealthClaimCard({ admissionId, canEdit }) {
  const toast = useToast();
  const [bundle, setBundle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [uploading, setUploading] = useState(null); // 'draft' | 'proof'
  const fileRef = useRef(null);
  const pendingKind = useRef('draft');

  const claimDraftKey = `adm:${admissionId}:claim`;
  const blankClaim = { filed_at: '', transmittal_no: '', amount_received: '', paid_at: '', notes: '' };
  const [form, setForm, claimDraft] = useDraftState(claimDraftKey, blankClaim);
  const claimFromServer = (c) => ({
    filed_at: toDateInput(c.filed_at),
    transmittal_no: c.transmittal_no || '',
    amount_received: c.amount_received === null || c.amount_received === undefined ? '' : String(c.amount_received),
    paid_at: toDateInput(c.paid_at),
    notes: c.notes || ''
  });

  const load = useCallback(async () => {
    try {
      const data = await admissionService.philhealthClaim(admissionId);
      setBundle(data);
      const c = data.claim;
      if (c) {
        // An unsaved draft with any content wins over the server snapshot;
        // an all-empty draft is just the untouched initial state.
        const stored = readFormDraft(claimDraftKey);
        const storedHasContent = stored && Object.values(stored).some((v) => v !== '' && v != null);
        setForm(storedHasContent ? { ...blankClaim, ...stored } : claimFromServer(c));
      }
    } catch (err) {
      toast.error(apiError(err, 'Could not load the PhilHealth claim'));
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admissionId, toast]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  async function save() {
    setSaving(true);
    try {
      const data = await admissionService.savePhilhealthClaim(admissionId, {
        filed_at: form.filed_at || null,
        transmittal_no: form.transmittal_no.trim() || null,
        amount_received: form.amount_received === '' ? null : Number(form.amount_received),
        paid_at: form.paid_at || null,
        notes: form.notes.trim() || null
      });
      setBundle(data);
      claimDraft.clear();
      toast.success('PhilHealth claim saved');
    } catch (err) {
      toast.error(apiError(err, 'Could not save the claim'));
    } finally {
      setSaving(false);
    }
  }

  const [dragKind, setDragKind] = useState(null); // slot kind currently being dragged over

  async function uploadFile(file, kind) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
      toast.error('Only PNG, JPG, WebP or GIF photos can be attached');
      return;
    }
    setUploading(kind);
    try {
      const dataUrl = await readAsDataUrl(file);
      const res = await admissionService.addClaimAttachment(admissionId, dataUrl, kind);
      toast.success(kind === 'proof' ? 'Proof photo attached' : 'Claim form photo attached');
      // The photo was read on upload — fill only fields that are still empty
      // so staff entries are never overwritten.
      const ex = res?.extracted;
      if (ex && (ex.filed_at || ex.transmittal_no || ex.amount_received != null || ex.paid_at)) {
        setForm((f) => ({
          filed_at: f.filed_at || ex.filed_at || '',
          transmittal_no: f.transmittal_no || ex.transmittal_no || '',
          amount_received: f.amount_received || (ex.amount_received != null ? String(ex.amount_received) : ''),
          paid_at: f.paid_at || ex.paid_at || '',
          notes: f.notes
        }));
        const read = [ex.filed_at && 'filed date', ex.transmittal_no && 'reference no.', ex.amount_received != null && `₱${Number(ex.amount_received).toLocaleString()}`, ex.paid_at && 'paid date'].filter(Boolean);
        if (read.length) toast.success(`Read from the photo: ${read.join(', ')} — check before saving`);
      }
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Upload failed'));
    } finally {
      setUploading(null);
    }
  }

  function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    uploadFile(file, pendingKind.current);
  }

  function onDrop(kind) {
    return (e) => {
      e.preventDefault();
      setDragKind(null);
      if (!canEdit || uploading) return;
      const file = e.dataTransfer?.files?.[0];
      if (file) uploadFile(file, kind);
    };
  }

  async function onRemove(img) {
    if (!window.confirm('Remove this photo?')) return;
    try {
      await admissionService.removeClaimAttachment(admissionId, img.id);
      toast.success('Photo removed');
      setViewing(null);
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Remove failed'));
    }
  }

  if (loading) return null;
  if (!bundle?.claim) return null; // not a PhilHealth stay — nothing to show

  const { claim, packages, attachments } = bundle;
  const label = LABELS[claim.label] || LABELS.awaiting_filing;
  const drafts = attachments.filter((i) => !String(i.label || '').includes('proof'));
  const proofs = attachments.filter((i) => String(i.label || '').includes('proof'));
  const pkgText = (packages || []).map((p) => p.label || p.name || p.code).filter(Boolean).join(', ');

  const pick = (kind) => { pendingKind.current = kind; fileRef.current?.click(); };

  return (
    <Card>
      <div className="flex items-center justify-between mb-1">
        <div>
          <p className="font-semibold text-ink-900">PhilHealth claim</p>
          <p className="text-xs text-ink-500">Record the filing and reimbursement for this stay</p>
        </div>
        <span className={`text-[11px] font-bold uppercase tracking-wider px-2 py-1 rounded border ${label.cls}`}>
          {label.text}
        </span>
      </div>

      <p className="text-xs text-ink-500 mb-3">
        {claim.claim_type === 'step_up_referral'
          ? `Step-up referral benefit${claim.benefit_amount ? ` · ${peso(claim.benefit_amount)}` : ''}`
          : `${pkgText || 'PhilHealth stay'} · expected ${peso(claim.expected || claim.package_amount)}`}
        {claim.member_pin ? ` · PIN ${claim.member_pin}` : ''}
      </p>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Filed on</span>
          <input type="date" className="input-base mt-1" value={form.filed_at}
            disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, filed_at: e.target.value }))} />
        </label>
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Reference no.</span>
          <input type="text" className="input-base mt-1" placeholder="Transmittal / claim ref" value={form.transmittal_no}
            disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, transmittal_no: e.target.value }))} />
        </label>
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">PhilHealth paid</span>
          <input type="number" min="0" step="0.01" className="input-base mt-1" placeholder="0.00" value={form.amount_received}
            disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, amount_received: e.target.value }))} />
        </label>
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Paid on</span>
          <input type="date" className="input-base mt-1" value={form.paid_at}
            disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, paid_at: e.target.value }))} />
        </label>
        <label className="block col-span-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Notes</span>
          <input type="text" className="input-base mt-1" placeholder="Anything PhilHealth said" value={form.notes}
            disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </label>
      </div>

      {canEdit && (
        <div className="flex justify-end mt-3">
          <Button onClick={save} loading={saving} disabled={saving}>Save claim</Button>
        </div>
      )}

      {/* Photos — claim form draft before filing, proof of submission after */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4 pt-3 border-t border-ink-100">
        {[
          { kind: 'draft', title: 'Claim form photo', hint: 'Printed claim form / CF2 — attach before filing', items: drafts },
          { kind: 'proof', title: 'Proof of submission', hint: 'Screenshot or photo of the filed claim', items: proofs }
        ].map((slot) => (
          <div
            key={slot.kind}
            onDragOver={canEdit ? (e) => { e.preventDefault(); setDragKind(slot.kind); } : undefined}
            onDragLeave={canEdit ? () => setDragKind((k) => (k === slot.kind ? null : k)) : undefined}
            onDrop={canEdit ? onDrop(slot.kind) : undefined}
            className={`rounded-lg border p-3 transition-colors ${
              dragKind === slot.kind
                ? 'border-primary-400 bg-primary-50/60'
                : 'border-dashed border-ink-200'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div>
                <p className="text-xs font-semibold text-ink-800">{slot.title}</p>
                <p className="text-[10px] text-ink-400">
                  {dragKind === slot.kind ? 'Drop to upload' : slot.hint}
                </p>
              </div>
              {canEdit && (
                <Button variant="secondary" onClick={() => pick(slot.kind)} loading={uploading === slot.kind} disabled={!!uploading}>
                  {slot.items.length ? 'Add' : 'Upload'}
                </Button>
              )}
            </div>
            {slot.items.length === 0 ? (
              <p className="text-[11px] text-ink-400 italic">
                {canEdit ? 'No photo yet — drop an image here or use Upload' : 'No photo yet'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {slot.items.map((img) => (
                  <button key={img.id} type="button" onClick={() => setViewing(img)}
                    className="relative group rounded border border-ink-200 overflow-hidden hover:border-primary-400 transition">
                    <img src={patientService.imageUrl(img.id)} alt={img.label} loading="lazy" className="w-20 h-20 object-cover" />
                    {canEdit && (
                      <span
                        role="button"
                        tabIndex={-1}
                        onClick={(e) => { e.stopPropagation(); onRemove(img); }}
                        className="absolute top-0.5 right-0.5 hidden group-hover:flex w-5 h-5 items-center justify-center rounded-full bg-ink-900/70 text-white text-[10px]"
                      >×</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={onPick} />

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={viewing?.label || 'Claim photo'} size="xl">
        {viewing && (
          <div className="space-y-3">
            <img src={patientService.imageUrl(viewing.id)} alt={viewing.label} className="w-full max-h-[70vh] object-contain rounded-lg bg-ink-50" />
            {canEdit && <Button variant="secondary" onClick={() => onRemove(viewing)}>Remove photo</Button>}
          </div>
        )}
      </Modal>
    </Card>
  );
}
