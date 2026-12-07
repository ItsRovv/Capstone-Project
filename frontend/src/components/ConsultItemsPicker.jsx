import { useEffect, useMemo, useState } from 'react';
import { Button } from './UI/Button';
import { VITAMINS } from '../constants/vitamins';
import { RX_PRESETS } from '../constants/rxPresets';
import { clinicService } from '../services/admissionService';

function formatCurrency(n) {
  return `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Items the prescriber picks during a consult. On save they become a
// consultation transaction (the "Send to Transactions" flow) — billing staff
// see them on the patient's statement without re-typing the prescription.
// `value`/`onChange` carry [{ id, label, price, quantity, custom, hint }].
export function ConsultItemsPicker({ type = 'normal', value = [], onChange }) {
  const [catalog, setCatalog] = useState(VITAMINS);
  const [pickId, setPickId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');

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

  const total = value.reduce((sum, v) => sum + Number(v.price || 0) * Number(v.quantity || 1), 0);

  return (
    <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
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

      {value.length > 0 && (
        <div className="rounded-lg border border-teal-200 bg-white divide-y divide-ink-100 overflow-hidden">
          {value.map((v) => (
            <div key={v.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink-900 truncate">{v.label}</p>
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
                <span className="text-sm font-semibold text-ink-700 w-16 text-right">{formatCurrency(Number(v.price || 0) * Number(v.quantity || 1))}</span>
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
          <div className="flex items-center justify-between px-3 py-2 bg-teal-50/60">
            <span className="text-xs font-semibold text-teal-800">Total</span>
            <span className="text-sm font-bold text-teal-800">{formatCurrency(total)}</span>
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
