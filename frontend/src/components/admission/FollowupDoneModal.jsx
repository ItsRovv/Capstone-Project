import { useEffect, useState } from 'react';
import { Modal } from '../UI/Modal';
import { Button } from '../UI/Button';
import { Textarea } from '../UI/Input';
import { useToast } from '../UI/Toast';
import { admissionService } from '../../services/admissionService';
import { apiError } from '../../services/api';
import { formatDay } from '../../lib/admission';
import { useDraftState, readFormDraft } from '../../hooks/useFormDraft';

// Marks a postpartum follow-up visit as done, with an optional short note.
export function FollowupDoneModal({ followup, patientName, onClose, onDone }) {
  const toast = useToast();
  const draftKey = followup?.id ? `followupdone:${followup.id}` : null;
  const [notes, setNotes, draft] = useDraftState(draftKey, '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNotes(draftKey ? (readFormDraft(draftKey) ?? '') : '');
  }, [followup?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setSaving(true);
    try {
      // The server queues the patient for a postnatal consult as part of
      // marking the visit done — clinical roles can't write to the queue.
      const res = await admissionService.completeFollowup(followup.id, notes.trim() || null);
      draft.clear();
      if (res?.queued?.queue_number != null) {
        toast.success(`Follow-up recorded — queued for postnatal consultation #${String(res.queued.queue_number).padStart(2, '0')}`);
      } else {
        toast.success('Follow-up visit recorded');
      }
      onClose();
      onDone?.();
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={Boolean(followup)}
      onClose={onClose}
      size="sm"
      title="Follow-up visit done"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving}>Mark as done</Button>
        </>
      }
    >
      {followup && (
        <div className="space-y-4">
          <p className="text-sm text-ink-700">
            {patientName ? <span className="font-medium">{patientName}</span> : 'This patient'} was due on {formatDay(followup.due_at)}.
          </p>
          <Textarea
            label="How is she and the baby doing? (optional)"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Example: Feeling well, baby feeding well, no fever."
          />
        </div>
      )}
    </Modal>
  );
}
