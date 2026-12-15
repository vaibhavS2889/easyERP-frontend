import { Link } from 'react-router-dom';
import { all } from '../api/endpoints';
import type { Movement, MovementType, Product, Warehouse } from '../api/types';
import { Badge, type Tone } from '../components/ui';
import { qty } from '../lib/format';
import { useLoad } from '../session';

export const MOVEMENT_LABEL: Record<MovementType, string> = { RECEIPT: 'Receipt', ISSUE: 'Issue', TRANSFER: 'Transfer', ADJUSTMENT: 'Adjustment' };
const MOVEMENT_TONE: Record<MovementType, Tone> = { RECEIPT: 'good', ISSUE: 'warn', TRANSFER: 'info', ADJUSTMENT: 'neutral' };

export const MovementBadge = ({ type }: { type: MovementType }) => <Badge tone={MOVEMENT_TONE[type]}>{MOVEMENT_LABEL[type]}</Badge>;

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
