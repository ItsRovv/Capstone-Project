import { useCallback, useEffect, useMemo, useState } from 'react';
import { admissionService, clinicService } from '../services/admissionService';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

// Plain-language names for every stage of a stay.
export const STATUS_META = {
  admitted: { label: 'Admitted', tone: 'info' },
  in_labor: { label: 'In labor', tone: 'warning' },
  delivered: { label: 'Delivered', tone: 'success' },
  discharged: { label: 'Discharged', tone: 'success' },
  referred: { label: 'Referred', tone: 'danger' }
};

export const ACTIVE_STATUSES = ['admitted', 'in_labor', 'delivered'];
export const isActiveStatus = (s) => ACTIVE_STATUSES.includes(s);

// Who may admit, deliver, discharge. Consultants and the owner midwife record
// clinical entries; admission staff also runs the admission paperwork and
// item checklists; clinical staff only view.
export const CLINICAL_ROLES = ['clinical_consultant', 'midwife_staff'];
export const ADMISSION_OPS_ROLES = [...CLINICAL_ROLES, 'admission_staff'];
export const canRecordClinical = (role) => CLINICAL_ROLES.includes(role);
export const canManageAdmission = (role) => ADMISSION_OPS_ROLES.includes(role);

export const peso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function formatDateTime(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

export function formatDay(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// "3 hours ago", "2 days ago" — easier to read at a glance than a timestamp.
export function timeAgo(d, now = Date.now()) {
  if (!d) return '';
  const mins = Math.round((now - new Date(d).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

// Value for <input type="datetime-local"> in the user's own time zone.
export function toLocalInput(d = new Date()) {
  const date = new Date(d);
  const off = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - off).toISOString().slice(0, 16);
}

export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : undefined);

// A follow-up is "overdue" when it is past due and not yet done.
export function followupState(f, now = Date.now()) {
  if (f.done_at) return 'done';
  return new Date(f.due_at).getTime() < now ? 'overdue' : 'upcoming';
}

export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * The ward at a glance: which beds are taken, by whom, and which are free.
 */
export function useWard() {
  const [ward, setWard] = useState(null);
  const [error, setError] = useState(null);
  const reload = useCallback(async () => {
    try {
      setWard(await admissionService.ward());
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useAutoRefresh(() => { reload(); }, 3000);
  return { ward, error, reload, loading: !ward && !error };
}

export const nightsText = (n) => `${n} night${n === 1 ? '' : 's'}`;

// The Admission and Discharge module's own fixed lists. They used to be editable in
// Clinic Settings; they belong to this module now (same items, same order).
export const MODULE_LISTS = {
  discharge_reason: [
    { code: 'improved', label: 'Improved - went home well' },
    { code: 'transferred', label: 'Transferred to another facility' },
    { code: 'hama', label: 'Went home against medical advice' },
    { code: 'absconded', label: 'Left without notice' },
    { code: 'expired', label: 'Passed away' },
    { code: 'well_baby', label: 'Well baby - discharged with mother' }
  ],
  // "assisted" and "other" only stay so old records keep their wording; the form does not offer them.
  delivery_type: [
    { code: 'nsd', label: 'Normal spontaneous delivery (NSD)' },
    { code: 'referred', label: 'Referred during labor/delivery' },
    { code: 'assisted', label: 'Assisted delivery', legacy: true },
    { code: 'other', label: 'Other', legacy: true }
  ],
  // Keep in step with RISK_FLAGS in backend/services/admissionService.js.
  risk_flag: [
    { code: 'previous_cs', label: 'Previous cesarean section', group: 'history', detail: 'Risk of the scar tearing during labor. Plan hospital delivery and do not let labor run long here.' },
    { code: 'preeclampsia_history', label: 'Past pre-eclampsia or eclampsia', group: 'history', detail: 'It can happen again this pregnancy. Watch for headache, blurred vision, swelling, and rising blood pressure.' },
    { code: 'stillbirth_history', label: 'Past stillbirth or 3 or more miscarriages', group: 'history', detail: 'Needs close monitoring of the baby during labor and right after birth.' },
    { code: 'diabetes', label: 'Diabetes', group: 'history', detail: 'May mean a bigger baby and blood sugar problems. Watch for a large bump and difficult delivery.' },
    { code: 'heart_disease', label: 'Heart disease', group: 'history', detail: 'Labor puts heavy strain on the heart. Watch for breathlessness, chest pain, and swelling.' },
    { code: 'severe_anemia', label: 'Severe anemia', group: 'history', detail: 'Less oxygen for mother and baby; may need a transfusion. Watch for paleness, weakness, and fast pulse.' },
    { code: 'multiple_pregnancy', label: 'Twins or more', group: 'today', detail: 'Higher risk of early labor and bleeding. Refer unless delivery is very close.' },
    { code: 'placenta_previa', label: 'Placenta covering the cervix (placenta previa)', group: 'today', detail: 'The placenta covers the cervix — heavy bleeding risk. Refer; do not do a vaginal exam.' },
    { code: 'hypertension', label: 'High blood pressure', group: 'today', detail: 'Can turn into pre-eclampsia. Recheck blood pressure often; refer if it keeps rising.' },
    { code: 'bleeding', label: 'Heavy bleeding', group: 'today', detail: 'Find the cause of the bleeding before labor continues.' },
    { code: 'breech', label: 'Breech or abnormal presentation', group: 'today', detail: 'The baby is bottom-first — not safe for a normal delivery here. Refer.' },
    { code: 'preterm', label: 'Preterm (under 37 weeks)', group: 'today', detail: 'The baby may come too early and needs hospital care.' },
    { code: 'reduced_fetal_movement', label: 'Reduced baby movement', group: 'today', detail: 'The baby is moving less than usual — check the heartbeat; refer if it stays reduced.' },
    { code: 'severe_headache', label: 'Severe headache or blurred vision', group: 'today', detail: 'Possible pre-eclampsia warning. Check blood pressure and urine; refer if high.' },
    { code: 'fever', label: 'Fever', group: 'today', detail: 'Infection risk for mother and baby — check temperature and start antibiotics if advised.' },
    { code: 'prolonged_rupture', label: 'Waters broke a long time ago', group: 'today', detail: 'Infection risk grows the longer labor takes after the waters break. Refer if labor is not progressing.' }
  ],
  newborn_care: [
    { code: 'drying', label: 'Dried and wrapped right away' },
    { code: 'skin_to_skin', label: 'Skin-to-skin with mother' },
    { code: 'cord_care', label: 'Cord clamped and cared for' },
    { code: 'breastfeeding', label: 'Breastfeeding started' },
    { code: 'vitamin_k', label: 'Vitamin K injection given' },
    { code: 'bcg', label: 'BCG vaccine given' },
    { code: 'hepatitis_b', label: 'Hepatitis B vaccine given' },
    { code: 'newborn_screening', label: 'Newborn screening done' },
    { code: 'eye_prophylaxis', label: 'Eye ointment given' }
  ]
};

// Warning signs that make a normal birth here unsafe: refer, or record a reason to continue.
export const REFERRAL_LEVEL_FLAGS = ['placenta_previa', 'previous_cs', 'multiple_pregnancy', 'breech', 'preterm'];
export const referralLevelFlags = (flags = []) => (flags || []).filter((c) => REFERRAL_LEVEL_FLAGS.includes(c));

/**
 * Loads the clinic's editable lists and rules once. Forms use this so a change
 * made in Settings shows up everywhere without a code change.
 */
export function useClinicOptions() {
  const [options, setOptions] = useState([]);
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Only the first load shows a spinner; later reloads update in place.
  const reload = useCallback(async () => {
    try {
      const [opts, sets] = await Promise.all([clinicService.options(undefined, { all: true }), clinicService.settings()]);
      setOptions(opts);
      setSettings(Object.fromEntries(sets.map((s) => [s.setting_key, s.setting_value])));
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const byGroup = useMemo(() => {
    // The module's fixed lists first; editable lists (items, packages) from the API.
    const groups = { ...MODULE_LISTS };
    for (const o of options) {
      if (o.active && !MODULE_LISTS[o.option_group]) (groups[o.option_group] ||= []).push(o);
    }
    return groups;
  }, [options]);

  // Shows the clinic's own wording for a saved code, even if the choice was hidden later.
  const labelFor = useCallback(
    (group, code) => MODULE_LISTS[group]?.find((o) => o.code === code)?.label
      || options.find((o) => o.option_group === group && o.code === code)?.label
      || code || '—',
    [options]
  );

  return { options, byGroup, settings, labelFor, loading, error, reload };
}
