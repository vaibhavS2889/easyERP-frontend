import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useLoad, useSession } from '../session';
import { all } from '../api/endpoints';
import type { Movement, MovementType, Product, Unit, Warehouse } from '../api/types';
import { Badge, type Tone } from '../components/ui';
import { qty } from '../lib/format';

/** Plain words for the API's movement types: RECEIPT is goods in, ISSUE is goods out. */
export const MOVEMENT_LABEL: Record<MovementType, string> = { RECEIPT: 'Goods in', ISSUE: 'Goods out', TRANSFER: 'Transfer', ADJUSTMENT: 'Adjustment' };
const MOVEMENT_TONE: Record<MovementType, Tone> = { RECEIPT: 'good', ISSUE: 'neutral', TRANSFER: 'info', ADJUSTMENT: 'neutral' };
const MOVEMENT_ICON: Record<MovementType, string> = { RECEIPT: '↓', ISSUE: '↑', TRANSFER: '⇄', ADJUSTMENT: '±' };

export const MovementBadge = ({ type }: { type: MovementType }) => <Badge tone={MOVEMENT_TONE[type]} icon={MOVEMENT_ICON[type]}>{MOVEMENT_LABEL[type]}</Badge>;

/**
 * Why the stock moved, in plain words: "Delivered to Kumar Builders · SO-0001", with the order number
 * linking to that order (or work order) when its module is on. Otherwise the reference and note as typed.
 */
export function MovementReason({ m }: { m: { reference: string | null; note: string | null } }) {
  const { can } = useSession();
  const ref = m.reference;
  const area = ref && /^PO-\d+$/.test(ref) && can.module.purchase ? 'purchase' : ref && /^SO-\d+$/.test(ref) && can.module.sales ? 'sales' : ref && /^WO-\d+$/.test(ref) && can.module.production ? 'production' : null;
  const refEl = ref ? (area ? <Link className="link" to={`/${area}?search=${encodeURIComponent(ref)}`} onClick={(e) => e.stopPropagation()}>{ref}</Link> : <span>{ref}</span>) : null;
  if (!refEl && !m.note) return null;
  // Don't repeat a note that only says the same as the reference.
  const note = m.note && m.note.trim().toLowerCase() !== ref?.trim().toLowerCase() ? m.note : null;
  return <span>{note}{note && refEl ? ' · ' : ''}{refEl}</span>;
}

/** "+10 into MAIN", "−2 from EAST", "5 MAIN → EAST". */
export function MovementEffect({ m }: { m: Movement }) {
  const q = `${qty(m.quantity)} ${m.product.unit}`;
  if (m.fromWarehouse && m.toWarehouse) return <span>{q} · {m.fromWarehouse.code} → {m.toWarehouse.code}</span>;
  if (m.toWarehouse) return <span><span className="text-good">+{q}</span> into {m.toWarehouse.code}</span>;
  return <span><span className="text-bad">−{q}</span> from {m.fromWarehouse?.code}</span>;
}

export const ProductLink = ({ p }: { p: { id: string; sku: string; name: string } }) => (
  <Link to={`/products/${p.id}`} className="link" onClick={(e) => e.stopPropagation()}>
    <span className="mono">{p.sku}</span> · {p.name}
  </Link>
);

/** Every product and warehouse, for pickers and filters. */
export function useCatalog() {
  return useLoad(async (api) => {
    const [products, warehouses] = await Promise.all([
      all<Product>((p) => api.products(p)),
      all<Warehouse>((p) => api.warehouses(p)),
    ]);
    return { products, warehouses };
  }, []);
}

export const userName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;

const UNITS_CHANGED = 'easyerp:units-changed';
/** Tell every screen that shows units to load them again (the menu too). */
export const unitsChanged = () => window.dispatchEvent(new Event(UNITS_CHANGED));

/**
 * The company's plants and units. `supported` is false when the server has no units route (404), so
 * screens stay as they were; `enabled` is the company's "multiple units" setting.
 */
export function useUnits(active = true) {
  const r = useLoad(async (api) => {
    if (!active) return null;
    try { return await api.units(); } catch (e) { if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null; throw e; }
  }, [active]);
  const { reload } = r;
  useEffect(() => {
    window.addEventListener(UNITS_CHANGED, reload);
    return () => window.removeEventListener(UNITS_CHANGED, reload);
  }, [reload]);
  const items: Unit[] = r.data?.items ?? [];
  return { supported: !!r.data, enabled: !!r.data?.enabled, items, loading: r.loading, error: r.error, reload };
}

/** "U1 · MAIN Main Warehouse" when the company works with units, else "MAIN · Main Warehouse". */
export function whLabel(w: { code: string; name: string; unitId?: string | null }, units: { enabled: boolean; items: Unit[] }) {
  const u = units.enabled && w.unitId ? units.items.find((x) => x.id === w.unitId) : undefined;
  return u ? `${u.code} · ${w.code} ${w.name}` : `${w.code} · ${w.name}`;
}

/**
 * <option>s for a warehouse picker, labelled with the unit when the company has units on.
 * sameUnitAs: only warehouses in that warehouse's unit (a plain transfer can't cross units).
 */
export function WarehouseOptions({ warehouses, sameUnitAs }: { warehouses: { id: string; code: string; name: string; unitId?: string | null }[]; sameUnitAs?: string }) {
  const units = useUnits();
  const from = sameUnitAs ? warehouses.find((w) => w.id === sameUnitAs) : undefined;
  const list = units.enabled && from ? warehouses.filter((w) => w.unitId === from.unitId) : warehouses;
  return <>{list.map((w) => <option key={w.id} value={w.id}>{whLabel(w, units)}</option>)}</>;
}
