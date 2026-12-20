import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { JLMCLogo } from './JLMCLogo';
import { peso, formatDateTime, formatDay } from '../lib/admission';
import { useAuth } from '../contexts/AuthContext';

// Print-only transaction receipt sized for an 80mm thermal roll
// (hidden on screen, shown by @media print). Black and white so it copies
// cleanly. Compact single-column layout: centered letterhead, label/amount
// rows, totals, and a one-line signature block.

function money(n) {
  return n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : peso(n);
}

function ChargeLine({ label, qty, unit, amount, note }) {
  return (
    <div className="flex items-start justify-between gap-2 py-[3px] border-b border-dashed border-neutral-400">
      <span className="min-w-0 text-[10px] leading-snug">
        {label}
        {qty !== '—' && qty !== undefined && qty !== null && Number(qty) > 1 && (
          <span className="text-neutral-600"> ×{qty}</span>
        )}
        {note && <span className="block text-[8px] italic text-neutral-600">{note}</span>}
      </span>
      <span className="shrink-0 text-right text-[10px] leading-snug">
        {amount}
        {unit && unit !== '—' && <span className="block text-[8px] text-neutral-600">@ {unit} ea</span>}
      </span>
    </div>
  );
}

export function ReceiptPrint({ transaction: t, patient, admission, consultation, settings = {} }) {
  const { user } = useAuth();
  // The receipt is dated and issued at the moment it's printed — mount time
  // is the print press, captured once so re-renders don't drift it.
  const printedAt = useRef(new Date()).current;
  const staffName = user?.name || '';
  // While mounted (only ever during receipt printing), claim an 80mm roll
  // page size and flag <body> during the print dialog so print CSS can hide
  // everything except this receipt (it is portaled outside #root).
  useEffect(() => {
    const pageStyle = document.createElement('style');
    pageStyle.textContent = '@page { size: 80mm 200mm; margin: 0; }';
    document.head.appendChild(pageStyle);
    const add = () => document.body.classList.add('print-receipt');
    const remove = () => document.body.classList.remove('print-receipt');
    window.addEventListener('beforeprint', add);
    window.addEventListener('afterprint', remove);
    return () => {
      window.removeEventListener('beforeprint', add);
      window.removeEventListener('afterprint', remove);
      document.body.classList.remove('print-receipt');
      pageStyle.remove();
    };
  }, []);

  if (!t) return null;

  const vitamins = Array.isArray(t.vitamins) ? t.vitamins : [];
  const packages = Array.isArray(t.packages) ? t.packages : [];
  const oopItems = vitamins.filter((v) => !v.covered && v.charged !== false);
  const coveredItems = vitamins.filter((v) => v.covered);
  const notCharged = vitamins.filter((v) => !v.covered && v.charged === false);

  const oopTotal = Number(t.total_amount || 0);
  const phTotal = Number(t.philhealth_total || 0);
  const billedTotal = oopTotal + phTotal;

  const letterhead = [
    settings.clinic_address || 'Tughan, Juban, Sorsogon 4703',
    settings.clinic_tin && `TIN: ${settings.clinic_tin}`,
    settings.clinic_phone
  ]
    .filter(Boolean)
    .join('  ·  ');

  const isStay = Boolean(t.admission_id);
  const context = isStay && admission
    ? `Admission stay — admitted ${formatDay(admission.admitted_at)}${admission.discharged_at ? ` · discharged ${formatDay(admission.discharged_at)}` : ''}${admission.bed_number ? ` · Bed ${admission.bed_number}` : ''}`
    : consultation
      ? `Consultation visit — ${formatDay(consultation.visit_date)}${consultation.consultation_type && consultation.consultation_type !== 'normal' ? ` (${consultation.consultation_type})` : ''}`
      : isStay ? 'Admission stay' : 'Clinic transaction';

  const patientName = patient
    ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim()
    : [admission?.first_name, admission?.last_name].filter(Boolean).join(' ');
  const patientMeta = [
    patient?.sex || admission?.sex,
    (() => {
      const age = patient?.age ?? (patient?.date_of_birth ? null : admission?.age);
      return age !== null && age !== undefined && age !== '' ? `${age} yrs old` : null;
    })()
  ].filter(Boolean).join(' · ');

  const coveredAmount = (v) => {
    const qty = Number(v.quantity || 1);
    const unit = Number(v.covered_price ?? v.price ?? 0);
    return unit > 0 ? unit * qty : null;
  };

  return createPortal(
    <div className="receipt-print-area hidden print:block text-black bg-white break-inside-avoid" style={{ width: '72mm', margin: '0 auto' }}>
      {/* Letterhead */}
      <header className="text-center">
        <div className="flex justify-center">
          <JLMCLogo size={42} />
        </div>
        <p className="text-[13px] font-bold leading-tight mt-1">Jean Lying-in Maternity Clinic</p>
        {letterhead && <p className="text-[8.5px] leading-tight mt-px">{letterhead}</p>}
        <p className="text-[11px] font-bold uppercase tracking-wide mt-1.5 border-y border-black py-[3px]">Transaction Receipt</p>
        <div className="flex justify-between text-[9px] mt-1">
          <span>No. R-{String(t.id).padStart(4, '0')}</span>
          <span>{formatDateTime(printedAt)}</span>
        </div>
      </header>

      {/* Customer */}
      <section className="mt-1.5 text-[10px] leading-snug">
        <p><span className="font-semibold">Customer:</span> {patientName || '—'}</p>
        {patientMeta && <p className="text-[9px] text-neutral-700">{patientMeta}</p>}
        <p className="text-[9px] text-neutral-700">{context}</p>
      </section>

      {/* Charges payable by the patient */}
      {oopItems.length > 0 ? (
        <section className="mt-1.5">
          <p className="text-[10px] font-bold uppercase border-b border-black pb-[2px]">Charges</p>
          {oopItems.map((v, i) => {
            const qty = Number(v.quantity || 1);
            const unit = Number(v.price || 0);
            return (
              <ChargeLine
                key={`${v.id}-${i}`}
                label={v.label}
                qty={qty}
                unit={v.no_price ? null : money(unit)}
                amount={v.no_price ? '—' : money(unit * qty)}
                note={v.no_price ? 'Price not set — amount may change' : null}
              />
            );
          })}
        </section>
      ) : (
        <p className="mt-1.5 text-[9px] italic">No items charged to the patient on this transaction.</p>
      )}

      {/* PhilHealth coverage — billed to PhilHealth, never collected */}
      {(coveredItems.length > 0 || packages.length > 0 || phTotal > 0) && (
        <section className="mt-1.5">
          <p className="text-[10px] font-bold uppercase border-b border-black pb-[2px]">Covered by PhilHealth</p>
          <p className="text-[8px] italic text-neutral-600">Billed to PhilHealth — not payable by patient</p>
          {coveredItems.map((v, i) => {
            const qty = Number(v.quantity || 1);
            const val = coveredAmount(v);
            return (
              <ChargeLine
                key={`cov-${v.id}-${i}`}
                label={v.label}
                qty={qty}
                unit={null}
                amount={val !== null ? money(val) : 'Covered'}
                note="Covered under PhilHealth"
              />
            );
          })}
          {packages.map((p, i) => (
            <ChargeLine
              key={`pkg-${p.code}-${i}`}
              label={p.label || p.code}
              qty="—"
              unit={null}
              amount={money(p.amount)}
            />
          ))}
        </section>
      )}

      {/* Items used but not charged — reference only */}
      {notCharged.length > 0 && (
        <section className="mt-1.5">
          <p className="text-[10px] font-bold uppercase border-b border-black pb-[2px]">Used — not charged</p>
          {notCharged.map((v, i) => (
            <p key={`${v.id}-${i}`} className="text-[9px] py-[2px] border-b border-dotted border-neutral-300">
              {v.label} <span className="text-neutral-600">× {Number(v.quantity || 1)}</span>
            </p>
          ))}
        </section>
      )}

      {/* Totals */}
      <section className="mt-1.5 border-t-2 border-black pt-1 text-[10px]">
        <div className="flex justify-between text-[9px]">
          <span>Total billed</span>
          <span>{money(billedTotal)}</span>
        </div>
        <div className="flex justify-between text-[9px]">
          <span>Less: PhilHealth share</span>
          <span>− {money(phTotal)}</span>
        </div>
        <div className="flex items-baseline justify-between mt-[3px] border-t border-black pt-[3px]">
          <span className="font-bold uppercase text-[11px]">Total payable</span>
          <span className="font-bold text-[14px]">{money(oopTotal)}</span>
        </div>
      </section>

      {/* Signature — single compact block */}
      <section className="mt-4 text-[9px] leading-snug">
        <p>Received by (patient / guardian): ______________________</p>
        <div className="flex gap-2 mt-1">
          <p className="flex-1">Issued by (staff): {staffName || '______________________'}</p>
          <p className="shrink-0">Date: {printedAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
        </div>
      </section>

      <footer className="mt-2 text-center text-[8px] leading-snug text-neutral-600">
        <p>This receipt is the clinic's record of the transaction.</p>
        <p>Items covered by PhilHealth or "not charged" are not payable. Keep this receipt.</p>
      </footer>
    </div>,
    document.body
  );
}
