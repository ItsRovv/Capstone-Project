import { useEffect, useState } from 'react';
import { Modal } from './UI/Modal';
import { Button } from './UI/Button';
import { patientService } from '../services/patientService';
import { apiError } from '../services/api';
import { useDraftState, readFormDraft } from '../hooks/useFormDraft';

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
}

const blank = { first_name: '', last_name: '', date_of_birth: '', age: '', sex: 'Female' };

export function QuickPatientModal({ open, onClose, onCreated }) {
  const [form, setForm, draft] = useDraftState('quickpatient', blank);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (open) {
      setForm(readFormDraft('quickpatient') ?? blank);
      setError(null);
    }
  }, [open]);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function handleDobChange(value) {
    const computed = ageFromDob(value);
    setForm((f) => ({ ...f, date_of_birth: value, age: computed != null ? String(computed) : f.age }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError('First and last name are required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await patientService.create({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        date_of_birth: form.date_of_birth || null,
        age: form.age === '' ? null : Number(form.age),
        sex: form.sex || null
      });
      onCreated?.(created, {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim()
      });
      draft.clear();
      onClose();
    } catch (err) {
      setError(apiError(err, 'Could not add patient'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add patient" size="xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1">First name *</label>
            <input
              type="text"
              value={form.first_name}
              onChange={(e) => update('first_name', e.target.value)}
              className="input-base w-full"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1">Last name *</label>
            <input
              type="text"
              value={form.last_name}
              onChange={(e) => update('last_name', e.target.value)}
              className="input-base w-full"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1">Date of birth</label>
            <input
              type="date"
              value={form.date_of_birth}
              onChange={(e) => handleDobChange(e.target.value)}
              className="input-base w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1">Age</label>
            <input
              type="number"
              min="0"
              max="150"
              value={form.age}
              onChange={(e) => update('age', e.target.value)}
              className="input-base w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-600 uppercase tracking-wider mb-1">Sex</label>
            <select
              value={form.sex}
              onChange={(e) => update('sex', e.target.value)}
              className="input-base w-full"
            >
              <option value="Female">Female</option>
              <option value="Male">Male</option>
              <option value="Other">Other</option>
            </select>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Add patient</Button>
        </div>
      </form>
    </Modal>
  );
}
