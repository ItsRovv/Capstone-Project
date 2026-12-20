import { useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { Topbar } from '../components/Topbar';
import { Card } from '../components/UI/Card';
import { Button, useButtonSuccess } from '../components/UI/Button';
import { Input, Select } from '../components/UI/Input';
import { Tabs } from '../components/UI/Tabs';
import { Skeleton } from '../components/UI/Skeleton';
import { Icon } from '../components/Icon';
import { useToast } from '../components/UI/Toast';
import { clinicService } from '../services/admissionService';
import { apiError } from '../services/api';
import { useClinicOptions } from '../lib/admission';
import { useDraftState } from '../hooks/useFormDraft';

const LISTS = [
  { group: 'item', title: 'Items used during admission', help: 'Medicines, supplies and fees that staff can tap when recording what was used.', price: true, category: true, usage: true },
  { group: 'vitamin', title: 'Vitamins & supplements', help: 'Vitamins staff can tick when recording a transaction — these are charged at the clinic.', price: true },
  { group: 'package', groups: ['package', 'consult_package'], title: 'PhilHealth packages', help: 'Packages for stays and consultations (delivery, newborn, antenatal, postpartum, vaccines). For reference only — availed through PhilHealth, not charged at the clinic.', price: true }
];
const UNITS = ['pc', 'pair', 'ampule', 'vial', 'bottle', 'pack', 'box', 'set'];
const CATEGORIES = [{ value: 'medicine', label: 'Medicine' }, { value: 'antibiotic', label: 'Antibiotic' }, { value: 'supply', label: 'Supply' }, { value: 'service', label: 'Service or fee' }];

function OptionRow({ option, list, onSaved }) {
  const toast = useToast();
  const initial = { label: option.label, price: option.price === null ? '' : String(option.price), category: option.category || '', unit: option.unit || '', charged: option.charged !== false, allergy_tags: option.allergy_tags || '' };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useButtonSuccess();
  useEffect(() => { setForm(initial); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option.id, option.label, option.price, option.category, option.unit, option.charged, option.allergy_tags]);
  const dirty = form.label !== initial.label || form.price !== initial.price || form.category !== initial.category || form.unit !== initial.unit || form.charged !== initial.charged || form.allergy_tags !== initial.allergy_tags;

  async function save(patch = {}) {
    setBusy(true);
    try {
      const body = { label: form.label.trim(), ...(list.price ? { price: form.price.trim() === '' ? null : Number(form.price) } : {}), ...(list.category ? { category: form.category || null } : {}), ...(list.usage ? { unit: form.unit || null, charged: form.charged, allergy_tags: form.allergy_tags.trim() || null } : {}), ...patch };
      await clinicService.updateOption(option.id, body);
      toast.success('Saved');
      flashSaved();
      await onSaved();
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`py-3 grid gap-2 ${list.price ? 'sm:grid-cols-[1fr_8rem_auto]' : 'sm:grid-cols-[1fr_auto]'} items-end ${option.active ? '' : 'opacity-60'}`}>
      <div className={`grid gap-2 ${list.category ? 'sm:grid-cols-[1fr_10rem]' : ''}`}>
        <Input label="Name" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
        {list.category && (
          <Select label="Kind" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
            <option value="">Other</option>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        )}
      </div>
      {list.price && (
        <Input label="Price (₱)" inputMode="decimal" placeholder="Not set" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => save()} loading={busy} success={saved} disabled={!dirty || !form.label.trim()}>Save</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => save({ active: !option.active })}>
          {option.active ? 'Hide' : 'Show again'}
        </Button>
      </div>
      {list.usage && (
        <div className="sm:col-span-full grid gap-2 sm:grid-cols-[8rem_1fr_auto] items-end">
          <Select label="Unit" value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}>
            <option value="">Not set</option>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
          <Input label="Allergy class (for warnings)" placeholder="e.g. nsaid,aspirin" value={form.allergy_tags} onChange={(e) => setForm((f) => ({ ...f, allergy_tags: e.target.value }))} />
          <label className="flex items-center gap-2 text-sm text-ink-700 h-10 cursor-pointer">
            <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-primary-600" checked={form.charged} onChange={(e) => setForm((f) => ({ ...f, charged: e.target.checked }))} />
            Charged (adds to the total)
          </label>
        </div>
      )}
    </li>
  );
}

function AddRow({ list, onAdded }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm, draft] = useDraftState(`settings:add:${list.group}`, { label: '', price: '', category: '', unit: 'pc', charged: true });
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await clinicService.createOption({
        option_group: list.group,
        label: form.label.trim(),
        ...(list.price && form.price.trim() !== '' ? { price: Number(form.price) } : {}),
        ...(list.category && form.category ? { category: form.category } : {}),
        ...(list.usage ? { unit: form.unit, charged: form.charged } : {})
      });
      toast.success('Added');
      draft.reset();
      setOpen(false);
      await onAdded();
    } catch (err) {
      toast.error(apiError(err, 'Could not add'));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <Button variant="secondary" size="sm" onClick={() => setOpen(true)}><Icon.Plus width={14} height={14} /> Add to this list</Button>;
  }
  return (
    <form onSubmit={submit} className={`grid gap-3 items-end ${list.price ? 'sm:grid-cols-[1fr_8rem_auto]' : 'sm:grid-cols-[1fr_auto]'}`}>
      <div className={`grid gap-3 ${list.category ? 'sm:grid-cols-[1fr_10rem]' : ''}`}>
        <Input label="New name" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} autoFocus />
        {list.category && (
          <Select label="Kind" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
            <option value="">Other</option>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        )}
      </div>
      {list.price && <Input label="Price (₱)" inputMode="decimal" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />}
      {list.usage && (
        <div className="sm:col-span-full grid gap-3 sm:grid-cols-[8rem_auto] items-end">
          <Select label="Unit" value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-ink-700 h-10 cursor-pointer">
            <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-primary-600" checked={form.charged} onChange={(e) => setForm((f) => ({ ...f, charged: e.target.checked }))} />
            Charged (adds to the total)
          </label>
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!form.label.trim()}>Add</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function RulesCard({ settings, onSaved }) {
  const toast = useToast();
  const days = String(settings.followup_offsets_hours || '').split(',').map((h) => Number(h) / 24).filter((d) => Number.isFinite(d) && d > 0).join(', ');
  const [form, setForm] = useDraftState('settings:rules', {
    min_stay_hours: settings.min_stay_hours || '24', days, require_consent: settings.require_consent !== 'false',
    ward_name: settings.ward_name || 'Ward', ward_beds: settings.ward_beds || '3', bed_price: settings.bed_price_per_night ?? ''
  });
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useButtonSuccess();

  async function save() {
    const dayList = form.days.split(',').map((d) => d.trim()).filter(Boolean).map(Number);
    if (dayList.some((d) => !Number.isFinite(d) || d <= 0 || !Number.isInteger(d))) {
      return toast.error('Follow-up days must be whole numbers like 3, 7');
    }
    if (!form.ward_name.trim()) return toast.error('Please give the ward a name.');
    if (!Number.isInteger(Number(form.ward_beds)) || Number(form.ward_beds) < 1) return toast.error('The number of beds must be 1 or more.');
    if (form.bed_price.trim() !== '' && !(Number(form.bed_price) >= 0)) return toast.error('The bed price must be a number.');
    setBusy(true);
    try {
      await clinicService.saveSettings({
        min_stay_hours: Number(form.min_stay_hours),
        followup_offsets_hours: dayList.map((d) => d * 24).join(','),
        require_consent: form.require_consent,
        ward_name: form.ward_name.trim(),
        ward_beds: Number(form.ward_beds),
        bed_price_per_night: form.bed_price.trim() === '' ? '' : Number(form.bed_price)
      });
      toast.success('Rules saved');
      flashSaved();
      await onSaved();
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Ward and beds</h3>
      <p className="text-sm text-ink-500 mb-4">The room where admitted patients stay. Each patient is given a bed.</p>
      <div className="grid sm:grid-cols-3 gap-4">
        <Input label="Name of the room" hint="Example: Ward" value={form.ward_name} onChange={(e) => setForm((f) => ({ ...f, ward_name: e.target.value }))} />
        <Input label="Number of beds" inputMode="numeric" hint="You cannot go below a bed that is in use." value={form.ward_beds} onChange={(e) => setForm((f) => ({ ...f, ward_beds: e.target.value }))} />
        <Input label="Price per bed per night (₱)" inputMode="decimal" placeholder="Not set" hint="Added to the bill automatically. A price change applies to all stays, including ones already admitted." value={form.bed_price} onChange={(e) => setForm((f) => ({ ...f, bed_price: e.target.value }))} />
      </div>
      <div className="mt-5 flex justify-end"><Button onClick={save} loading={busy} success={saved}>Save</Button></div>
    </Card>
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Clinic rules</h3>
      <p className="text-sm text-ink-500 mb-4">These are reminders for staff. They never block care.</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <Input label="Usual stay after delivery (hours)" inputMode="numeric" hint="Staff are reminded if a patient goes home sooner. PhilHealth asks for at least 24." value={form.min_stay_hours} onChange={(e) => setForm((f) => ({ ...f, min_stay_hours: e.target.value }))} />
        <Input label="Follow-up visits (days after going home)" hint="Example: 3, 7 means a check-up at 3 days and at 7 days." value={form.days} onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))} />
      </div>
      <label className="mt-4 flex items-start gap-2.5 text-sm text-ink-800 cursor-pointer">
        <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-ink-300 text-primary-600" checked={form.require_consent} onChange={(e) => setForm((f) => ({ ...f, require_consent: e.target.checked }))} />
        <span>Remind staff when informed consent has not been recorded</span>
      </label>
      <div className="mt-5 flex justify-end"><Button onClick={save} loading={busy} success={saved}>Save rules</Button></div>
    </Card>
    </div>
  );
}

function LetterheadCard({ settings, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useDraftState('settings:letterhead', {
    clinic_address: settings.clinic_address || '',
    clinic_tin: settings.clinic_tin || '',
    clinic_phone: settings.clinic_phone || ''
  });
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useButtonSuccess();

  async function save() {
    setBusy(true);
    try {
      await clinicService.saveSettings({
        clinic_address: form.clinic_address.trim(),
        clinic_tin: form.clinic_tin.trim(),
        clinic_phone: form.clinic_phone.trim()
      });
      toast.success('Letterhead saved');
      flashSaved();
      await onSaved();
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Receipt letterhead</h3>
      <p className="text-sm text-ink-500 mb-4">Printed at the top of transaction receipts so patients know where the charge comes from. Leave blank to hide.</p>
      <div className="grid sm:grid-cols-3 gap-4">
        <Input label="Address" placeholder="Street, barangay, city" value={form.clinic_address} onChange={(e) => setForm((f) => ({ ...f, clinic_address: e.target.value }))} />
        <Input label="TIN" placeholder="000-000-000-000" value={form.clinic_tin} onChange={(e) => setForm((f) => ({ ...f, clinic_tin: e.target.value }))} />
        <Input label="Phone" placeholder="(02) 8xxx-xxxx" value={form.clinic_phone} onChange={(e) => setForm((f) => ({ ...f, clinic_phone: e.target.value }))} />
      </div>
      <div className="mt-5 flex justify-end"><Button onClick={save} loading={busy} success={saved}>Save</Button></div>
    </Card>
  );
}

function QueueDisplayCard({ settings, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useDraftState('settings:queue-display', {
    queue_display_key: settings.queue_display_key || ''
  });
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useButtonSuccess();

  async function save() {
    setBusy(true);
    try {
      await clinicService.saveSettings({ queue_display_key: form.queue_display_key.trim() });
      toast.success('Display key saved');
      flashSaved();
      await onSaved();
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <Card>
      <h3 className="text-base sm:text-lg font-semibold text-ink-900">Queue TV display</h3>
      <p className="text-sm text-ink-500 mb-4">
        The waiting-area screen lives at <code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs">{origin}/display</code> — no login needed.
        Set a key to keep it private: the TV address becomes <code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs">/display?key=YOUR-KEY</code>. Leave blank for open access.
      </p>
      <Input
        label="Display key"
        placeholder="e.g. jlmc-tv-2026"
        value={form.queue_display_key}
        onChange={(e) => setForm((f) => ({ ...f, queue_display_key: e.target.value }))}
      />
      <div className="mt-5 flex justify-end"><Button onClick={save} loading={busy} success={saved}>Save</Button></div>
    </Card>
  );
}

export function ClinicSettings() {
  const { onOpenMenu } = useOutletContext();
  const { options, settings, loading, reload } = useClinicOptions();
  const [params] = useSearchParams();
  const [tab, setTab] = useDraftState('settings:tab', params.get('tab') === 'rules' ? 'rules' : 'lists');
  const [collapsedSections, setCollapsedSections] = useDraftState('settings:collapsed', { item: true, vitamin: true, package: true });

  // An explicit ?tab= link wins over the remembered tab.
  useEffect(() => {
    const p = params.get('tab');
    if (p === 'rules' || p === 'lists') setTab(p);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="h-full flex flex-col">
      <Topbar title="Clinic settings" onMenuClick={onOpenMenu} />
      <div className="flex-1 overflow-y-auto pt-3 md:pt-6 pb-6 md:pb-10">
        <div className="w-full px-4 md:px-8 space-y-4">
          <Tabs
            tabs={[{ key: 'lists', label: 'Lists and prices' }, { key: 'rules', label: 'Ward and rules' }]}
            active={tab}
            onChange={setTab}
          />
          {loading ? (
            <div className="space-y-3" aria-hidden="true">
              <Skeleton className="h-10 w-64 rounded-lg" />
              <Skeleton className="h-40 rounded-xl" />
              <Skeleton className="h-56 rounded-xl" />
            </div>
          ) : tab === 'rules' ? (
            <>
              <RulesCard settings={settings} onSaved={reload} />
              <LetterheadCard settings={settings} onSaved={reload} />
              <QueueDisplayCard settings={settings} onSaved={reload} />
            </>
          ) : (
            <>
              <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-sm text-sky-900">
                Hiding a choice only removes it from the forms. Old records keep what was saved. A price change applies to new records only.
              </div>
              {(() => {
                const missing = options
                  .filter((o) => o.active && o.price === null && o.charged !== false && LISTS.some((l) => l.group === o.option_group && l.price))
                  .map((o) => o.label);
                const bedMissing = !String(settings.bed_price_per_night ?? '').trim();
                if (!missing.length && !bedMissing) return null;
                return (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
                    <p className="font-semibold">Missing prices ({missing.length + (bedMissing ? 1 : 0)})</p>
                    <p className="mt-1">Totals stay "incomplete" until these have a price: {[...(bedMissing ? ['Bed per night (Ward and rules tab)'] : []), ...missing].join(', ')}.</p>
                  </div>
                );
              })()}
              {LISTS.map((list) => {
                const groups = list.groups || [list.group];
                const rows = options.filter((o) => groups.includes(o.option_group));
                const unpriced = list.price ? rows.filter((o) => o.active && o.price === null).length : 0;
                const collapsed = !!collapsedSections[list.group];
                return (
                  <Card key={list.group}>
                    <button
                      type="button"
                      onClick={() => setCollapsedSections((p) => ({ ...p, [list.group]: !p[list.group] }))}
                      className="w-full flex items-start justify-between gap-3 text-left"
                    >
                      <div>
                        <h3 className="text-base sm:text-lg font-semibold text-ink-900">{list.title}</h3>
                        <p className="text-sm text-ink-500">{list.help}</p>
                        {unpriced > 0 && <p className="mt-1 text-sm text-amber-700">{unpriced} {unpriced === 1 ? 'choice has' : 'choices have'} no price yet.</p>}
                      </div>
                      <span className="text-xs font-medium text-primary-700 whitespace-nowrap mt-1">
                        {collapsed ? `Show (${rows.length})` : 'Hide'}
                      </span>
                    </button>
                    {!collapsed && (
                      <>
                        <ul className="divide-y divide-ink-100 mt-2">
                          {rows.map((o) => <OptionRow key={o.id} option={o} list={list} onSaved={reload} />)}
                        </ul>
                        <div className="pt-3 border-t border-ink-100"><AddRow list={list} onAdded={reload} /></div>
                      </>
                    )}
                  </Card>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
