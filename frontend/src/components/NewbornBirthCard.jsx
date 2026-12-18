import { Link } from 'react-router-dom';
import { Card, CardHeader } from './UI/Card';
import { GA_CLASS_LABELS } from './admission/AdmissionFields';
import { formatDateTime } from '../lib/admission';

export const DELIVERY_TYPE_LABELS = {
  nsd: 'Normal spontaneous delivery (NSD)',
  referred: 'Referred during labor/delivery',
  assisted: 'Assisted delivery',
  other: 'Other'
};

function Field({ label, value }) {
  if (!value) return null;
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <p className="text-sm font-medium text-ink-800">{value}</p>
    </div>
  );
}

// Shown on a baby patient's profile when she was born at the clinic — the data
// comes live from the mother's delivery record, so corrections there show here.
export function NewbornBirthCard({ patient }) {
  const birth = patient.birth_record;
  if (!birth) return null;
  const info = patient.personal_info || {};
  const ga = birth.delivery?.ga_class
    ? `${GA_CLASS_LABELS[birth.delivery.ga_class] || birth.delivery.ga_class}${birth.delivery.gestational_age_days ? ` · ${birth.delivery.gestational_age_days} days` : ''}`
    : (birth.delivery?.gestational_age_days ? `~${Math.round(birth.delivery.gestational_age_days / 7)} weeks` : null);

  return (
    <Card>
      <CardHeader title="Born at the clinic" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Field label="Born" value={birth.born_at || birth.delivery?.delivered_at ? formatDateTime(birth.born_at || birth.delivery.delivered_at) : null} />
        <Field label="Sex" value={birth.sex === 'Female' ? 'Girl' : birth.sex === 'Male' ? 'Boy' : birth.sex} />
        <Field label="Birth weight" value={birth.weight_grams ? `${(Number(birth.weight_grams) / 1000).toFixed(2)} kg` : null} />
        <Field label="Length" value={birth.length_cm ? `${birth.length_cm} cm` : null} />
        <Field
          label="Head / chest / abdomen"
          value={[birth.head_circumference_cm && `head ${birth.head_circumference_cm}`, birth.chest_circumference_cm && `chest ${birth.chest_circumference_cm}`, birth.abdominal_circumference_cm && `abdomen ${birth.abdominal_circumference_cm}`].filter(Boolean).join(' / ') || null}
        />
        <Field label="APGAR (1 / 5 min)" value={birth.apgar_1 !== null && birth.apgar_1 !== undefined ? `${birth.apgar_1} / ${birth.apgar_5 ?? '—'}` : null} />
        <Field label="Delivery" value={birth.delivery?.delivery_type ? DELIVERY_TYPE_LABELS[birth.delivery.delivery_type] || birth.delivery.delivery_type : null} />
        <Field label="Gestational age" value={ga} />
      </div>
      {(info.mother_name || info.mother_patient_id) && (
        <p className="mt-3 text-xs text-ink-500">
          Mother:{' '}
          {info.mother_patient_id ? (
            <Link to={`/patients/${info.mother_patient_id}`} className="font-medium text-primary-600 hover:underline">{info.mother_name || 'Open profile'}</Link>
          ) : (
            info.mother_name
          )}
        </p>
      )}
    </Card>
  );
}
