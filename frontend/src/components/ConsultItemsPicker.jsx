import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from './UI/Button';
import { VITAMINS } from '../constants/vitamins';
import { RX_PRESETS } from '../constants/rxPresets';
import { ancPackagesForConsultation, packageByCode } from '../constants/philhealthPackages';
import { clinicService } from '../services/admissionService';
import { patientService } from '../services/patientService';
import { allergyWarningsForItems } from '../lib/allergyCheck';

function formatCurrency(n) {
  return `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Items the prescriber picks during a consult. On save they become a
// consultation transaction (the "Send to Transactions" flow) — billing staff
// see them on the patient's statement without re-typing the prescription.
// `value`/`onChange` carry [{ id, label, price, quantity, custom, hint, covered }].
// `philhealth` = { consultationType, trimester, patientId } enables the coverage
// picker; `onMeta({ package, pin })` reports the availed package + member PIN.
export function ConsultItemsPicker({ type = 'normal', value = [], onChange, philhealth, onMeta, initialPackage }) {
  const [catalog, setCatalog] = useState(VITAMINS);
  const [pickId, setPickId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [pkgCode, setPkgCode] = useState(initialPackage || '');
  const [pinInput, setPinInput] = useState('');
  const [savedPin, setSavedPin] = useState(null);
  const [patientRecord, setPatientRecord] = useState(null);

  const pkg = packageByCode(pkgCode);
  const pkgOptions = useMemo(() => {
    if (!philhealth?.consultationType) return [];
    const all = ancPackagesForConsultation(philhealth.consultationType);
    // The package matching the visit's trimester sorts first — it's the usual pick.
    return [...all].sort((a, b) =>
      (b.trimester && String(b.trimester) === String(philhealth.trimester) ? 1 : 0) -
      (a.trimester && String(a.trimester) === String(philhealth.trimester) ? 1 : 0)
    );
  }, [philhealth?.consultationType, philhealth?.trimester]);

  // The member PIN lives on the patient profile — fetch once to show "on file"
  // instead of asking staff to retype it every visit.
  useEffect(() => {
    if (!philhealth?.patientId) return undefined;
    let cancelled = false;
    patientService.get(philhealth.patientId)
      .then((p) => {
        if (cancelled) return;
        const pin = p?.personal_info?.mother?.philhealth_pin || null;
        setSavedPin(pin || null);
        setPatientRecord(p || null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [philhealth?.patientId]);

  // Keep the latest onMeta in a ref so parents don't need useCallback —
  // an unstable callback would otherwise retrigger this effect every render.
  const onMetaRef = useRef(onMeta);
  onMetaRef.current = onMeta;
  useEffect(() => {
    onMetaRef.current?.({ package: pkgCode || null, pin: pinInput || null });
  }, [pkgCode, pinInput]);

  // Same source as the Transactions form — Clinic Settings manages this list.
  useEffect(() => {
    let cancelled = false;
    clinicService.options('vitamin')
      .then((opts) => {
        if (cancelled || !opts?.length) return;
        setCatalog(opts.map((o) => ({ id: o.code, label: o.label, price: Number(o.price || 0) })));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const preset = RX_PRESETS[type] || null;
  const selectedIds = useMemo(() => new Set(value.map((v) => v.id)), [value]);

  function upsert(item) {
    const existing = value.find((v) => v.id === item.id);
    if (existing) {
      onChange(value.map((v) => (v.id === item.id ? { ...v, ...item } : v)));
    } else {
      onChange([...value, { ...item, quantity: item.quantity || 1 }]);
    }
  }

  function toggle(item) {
    if (selectedIds.has(item.id)) {
      onChange(value.filter((v) => v.id !== item.id));
    } else {
      upsert(item);
    }
  }

  // One tap adds every preset item that isn't already selected. Catalog items
  // take their managed price; anything else is a ₱0 custom line for billing
  // to price later.
  function applyPreset() {
    const additions = preset.items
      .filter((p) => !selectedIds.has(p.vitaminId || `rx_${p.label}`))
      .map((p) => {
        const cat = p.vitaminId ? catalog.find((c) => c.id === p.vitaminId) : null;
        return cat
          ? { id: cat.id, label: cat.label, price: cat.price, quantity: 1, custom: false, hint: p.hint }
          : { id: `rx_${p.label}`, label: p.label, price: 0, quantity: 1, custom: true, hint: p.hint };
      });
    onChange([...value, ...additions]);
  }

  function setQuantity(id, quantity) {
    const q = Math.max(1, Math.floor(Number(quantity) || 1));
    onChange(value.map((v) => (v.id === id ? { ...v, quantity: q } : v)));
  }

  function addCatalogItem() {
    const cat = catalog.find((c) => c.id === pickId);
    if (!cat) return;
    toggle({ id: cat.id, label: cat.label, price: cat.price, quantity: 1, custom: false });
    setPickId('');
  }

  // Add the package's covered items at ₱0. Catalog matches reuse the catalog
  // id (and price, kept as covered_price for claim valuation); the rest become
  // custom covered lines.
  function addCoveredItems() {
    if (!pkg) return;
    const additions = [];
    for (const def of pkg.items) {
      const cat = catalog.find((c) => def.match.test(c.label));
      const id = cat ? cat.id : `ph_${def.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      if (value.some((v) => v.id === id) || additions.some((a) => a.id === id)) continue;
      additions.push({
        id,
        label: cat ? cat.label : def.label,
        hint: def.hint || '',
        price: cat ? Number(cat.price) || 0 : 0,
        covered_price: cat ? Number(cat.price) || 0 : 0,
        quantity: 1,
        custom: !cat,
        covered: true
      });
    }
    if (additions.length) onChange([...value, ...additions]);
  }

  function addCustomItem() {
    const name = customName.trim();
    const price = parseFloat(customPrice);
    if (!name) return;
    upsert({
      id: `rx_${name}_${Date.now()}`,
      label: name,
      price: Number.isFinite(price) && price >= 0 ? price : 0,
      quantity: 1,
      custom: true
    });
    setCustomName('');
    setCustomPrice('');
  }

  const lineTotal = (v) => Number(v.price || 0) * Number(v.quantity || 1);
  const oopTotal = value.filter((v) => !v.covered).reduce((s, v) => s + lineTotal(v), 0);
  const coveredTotal = value.filter((v) => v.covered).reduce((s, v) => s + lineTotal(v), 0);
  const allergyWarnings = allergyWarningsForItems(value, patientRecord);
  const hasPin = Boolean(savedPin || pinInput.trim());

  return (
    <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
      {philhealth && pkgOptions.length > 0 && (
        <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-3 space-y-2">
          {!savedPin && (
            <div>
              <label className="block text-xs font-semibold text-violet-800 mb-1">
                PhilHealth member PIN <span className="text-red-600">*</span>
                <span className="font-normal text-violet-600"> — required to claim a package; saved to the patient profile</span>
              </label>
              <input
                type="text"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="e.g. 12-345678901-2"
                className="w-full px-3 py-2 rounded-lg border border-violet-200 bg-white text-sm outline-none focus:border-violet-400"
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-bold text-violet-800 uppercase tracking-wider">
              PhilHealth coverage <span className="font-normal normal-case text-violet-600">— covered items are ₱0 for the patient</span>
            </p>
            <select
              value={pkgCode}
              onChange={(e) => setPkgCode(e.target.value)}
              disabled={!hasPin}
              title={hasPin ? undefined : 'Enter the PhilHealth member PIN first'}
              className="px-3 py-1.5 rounded-lg border border-violet-200 bg-white text-sm outline-none focus:border-violet-400 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="">Pay out-of-pocket (OOP)</option>
              {pkgOptions.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.short} — {p.label} ({formatCurrency(p.rate)})
                </option>
              ))}
            </select>
          </div>

          {pkg && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-violet-700">
                  {pkg.label} · bundled {formatCurrency(pkg.rate)} for {pkg.visits}
                  {pkg.trimester ? ` · ${pkg.trimester}${pkg.trimester === '1' ? 'st' : pkg.trimester === '2' ? 'nd' : 'rd'} trimester` : ''}
                </span>
                <Button type="button" variant="secondary" size="sm" onClick={addCoveredItems}>
                  + Add covered items
                </Button>
              </div>
              {savedPin ? (
                <p className="text-xs text-violet-700">
                  Member PIN on file: <span className="font-mono font-semibold">{savedPin}</span>
                </p>
              ) : (
                <p className="text-xs text-violet-700">
                  PIN entered for this visit — will be saved to the patient profile.
                </p>
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs font-bold text-teal-800 uppercase tracking-wider">
          Items &amp; prescriptions <span className="font-normal normal-case text-teal-600">— sent to Transactions on save</span>
        </p>
        {preset && value.length === 0 && (
          <Button type="button" variant="secondary" size="sm" onClick={applyPreset}>
            + {preset.label}
          </Button>
        )}
      </div>

      {allergyWarnings.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 space-y-1">
          {allergyWarnings.map((w) => (
            <p key={w.allergy} className="text-xs font-semibold text-red-800">
              {w.message} — review before giving.
            </p>
          ))}
        </div>
      )}

      {value.length > 0 && (
        <div className="rounded-lg border border-teal-200 bg-white divide-y divide-ink-100 overflow-hidden">
          {value.map((v) => (
            <div key={v.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink-900 truncate flex items-center gap-1.5">
                  {v.label}
                  {v.covered && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-violet-700 bg-violet-100 border border-violet-200 px-1.5 py-0.5 rounded flex-shrink-0">
                      PhilHealth
                    </span>
                  )}
                </p>
                {v.hint && <p className="text-xs text-ink-500 truncate">{v.hint}</p>}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={v.quantity}
                  onChange={(e) => setQuantity(v.id, e.target.value)}
                  className="w-14 px-2 py-1 rounded-md border border-ink-200 text-sm text-center outline-none focus:border-primary-400"
                  aria-label={`Quantity for ${v.label}`}
                />
                <span className={`text-sm font-semibold w-16 text-right ${v.covered ? 'text-violet-600' : 'text-ink-700'}`}>
                  {v.covered ? 'Covered' : formatCurrency(lineTotal(v))}
                </span>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x.id !== v.id))}
                  className="p-1 rounded-md hover:bg-red-100 text-ink-400 hover:text-red-600 transition-colors"
                  title="Remove"
                >
                  ×
                </button>
              </div>
            </div>
          ))}
          <div className="px-3 py-2 bg-teal-50/60 space-y-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-teal-800">Patient pays (OOP)</span>
              <span className="text-sm font-bold text-teal-800">{formatCurrency(oopTotal)}</span>
            </div>
            {coveredTotal > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-violet-700">Covered by PhilHealth</span>
                <span className="text-sm font-bold text-violet-700">{formatCurrency(coveredTotal)}</span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <select
          value={pickId}
          onChange={(e) => setPickId(e.target.value)}
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-ink-200 bg-white text-sm outline-none focus:border-primary-400"
        >
          <option value="">Add from vitamin list…</option>
          {catalog.map((c) => (
            <option key={c.id} value={c.id}>{c.label} — {formatCurrency(c.price)}</option>
          ))}
        </select>
        <Button type="button" variant="secondary" size="sm" onClick={addCatalogItem} disabled={!pickId}>
          Add
        </Button>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder="Other item or medicine…"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-ink-200 bg-white text-sm outline-none focus:border-primary-400"
        />
        <input
          type="number"
          min="0"
          step="0.01"
          value={customPrice}
          onChange={(e) => setCustomPrice(e.target.value)}
          placeholder="₱ price"
          className="w-24 px-3 py-2 rounded-lg border border-ink-200 bg-white text-sm outline-none focus:border-primary-400"
        />
        <Button type="button" variant="secondary" size="sm" onClick={addCustomItem} disabled={!customName.trim()}>
          + Add
        </Button>
      </div>
    </div>
  );
}
