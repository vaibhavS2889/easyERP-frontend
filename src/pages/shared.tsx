import { Link } from 'react-router-dom';
import { useLoad, useSession } from '../session';
import { all } from '../api/endpoints';
import type { Movement, MovementType, Product, Warehouse } from '../api/types';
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
