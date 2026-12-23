import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Movement, MovementType, Product, Warehouse } from '../api/types';
import { Badge, type Tone } from '../components/ui';
import { qty } from '../lib/format';
import { useLoad } from '../session';

/** Everyday names for the four movement types; the API's names show in tooltips. */
export const MOVEMENT_LABEL: Record<MovementType, string> = { RECEIPT: 'Goods in', ISSUE: 'Goods out', TRANSFER: 'Move', ADJUSTMENT: 'Count' };
export const MOVEMENT_ACTION: Record<MovementType, string> = { RECEIPT: 'Goods in', ISSUE: 'Goods out', TRANSFER: 'Move stock', ADJUSTMENT: 'Count stock' };
export const MOVEMENT_TERM: Record<MovementType, string> = { RECEIPT: 'Receipt', ISSUE: 'Issue', TRANSFER: 'Transfer', ADJUSTMENT: 'Adjustment' };
export const MOVEMENT_SAVE: Record<MovementType, string> = { RECEIPT: 'Save goods in', ISSUE: 'Save goods out', TRANSFER: 'Save move', ADJUSTMENT: 'Save count' };
export const MOVEMENT_HINT: Record<MovementType, string> = {
  RECEIPT: 'A delivery or return arrived',
  ISSUE: 'Sold, used or sent away',
  TRANSFER: 'From one warehouse to another',
  ADJUSTMENT: 'Set what is really on the shelf',
};
const MOVEMENT_TONE: Record<MovementType, Tone> = { RECEIPT: 'good', ISSUE: 'warn', TRANSFER: 'info', ADJUSTMENT: 'count' };

const MV_PATH: Record<MovementType, string> = {
  RECEIPT: 'M12 4v12M6 10l6 6 6-6M4 20h16',
  ISSUE: 'M12 16V4M6 10l6-6 6 6M4 20h16',
  TRANSFER: 'M4 8h14l-4-4M20 16H6l4 4',
  ADJUSTMENT: 'M9 5h10M9 12h10M9 19h10M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2',
};
/** The coloured square icon for a movement type. */
export function MovementIcon({ type, small }: { type: MovementType; small?: boolean }) {
  return (
    <span className={`mv-icon mv-${type}${small ? ' sm' : ''}`} aria-hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={MV_PATH[type]} /></svg>
    </span>
  );
}

export const MovementBadge = ({ type }: { type: MovementType }) => <span title={MOVEMENT_TERM[type]}><Badge tone={MOVEMENT_TONE[type]} plain>{MOVEMENT_LABEL[type]}</Badge></span>;

/** "+10 into MAIN", "−2 from EAST", "5 MAIN → EAST". */
export function MovementEffect({ m }: { m: Movement }) {
  const q = `${qty(m.quantity)} ${m.product.unit}`;
  if (m.fromWarehouse && m.toWarehouse) return <span><strong>{q}</strong> · {m.fromWarehouse.code} → {m.toWarehouse.code}</span>;
  if (m.toWarehouse) return <span><strong className="text-good">+{q}</strong> into {m.toWarehouse.code}</span>;
  return <span><strong className="text-warn">−{q}</strong> from {m.fromWarehouse?.code}</span>;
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
