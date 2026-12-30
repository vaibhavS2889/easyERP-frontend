/**
 * Multi-level bills of materials, worked out from the BOMs the API already serves: a material that has
 * an active BOM of its own is a part made in-house, so its BOM is one level down. From that: the tree,
 * the total raw material for N pieces, a loop check, the in-house parts to make for a work order, and
 * revision letters (old, inactive BOMs of the same part are the earlier revisions).
 */
import type { Bom, ProductRef } from '../api/types';

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The active BOM of each part. */
export function indexBoms(boms: Bom[]): Map<string, Bom> {
  const m = new Map<string, Bom>();
  for (const b of boms) if (b.isActive) m.set(b.product.id, b);
  return m;
}

export interface BomNode {
  product: ProductRef;
  /** For the pieces asked for at the top. */
  quantity: number;
  /** Per one piece of the part above. */
  perParent: number;
  /** Its own BOM when it is made in-house; null for bought material. */
  bom: Bom | null;
  children: BomNode[];
  /** It contains itself further down: the tree stops here. */
  loop: boolean;
  level: number;
}

/** The whole tree for `quantity` pieces made with `bom`. */
export function explode(index: Map<string, Bom>, bom: Bom, quantity = 1): BomNode {
  const walk = (b: Bom, product: ProductRef, q: number, per: number, level: number, path: string[]): BomNode => {
    const node: BomNode = { product, quantity: r3(q), perParent: per, bom: b, children: [], loop: false, level };
    for (const m of b.materials) {
      const per2 = Number(m.quantity);
      const sub = index.get(m.product.id) ?? null;
      if (sub && path.includes(m.product.id)) {
        node.children.push({ product: m.product, quantity: r3(q * per2), perParent: per2, bom: sub, children: [], loop: true, level: level + 1 });
      } else if (sub) {
        node.children.push(walk(sub, m.product, q * per2, per2, level + 1, [...path, m.product.id]));
      } else {
        node.children.push({ product: m.product, quantity: r3(q * per2), perParent: per2, bom: null, children: [], loop: false, level: level + 1 });
      }
    }
    return node;
  };
  return walk(bom, bom.product, quantity, 1, 0, [bom.product.id]);
}

export const depth = (n: BomNode): number => (n.children.length ? 1 + Math.max(...n.children.map(depth)) : 0);
export const hasLoop = (n: BomNode): boolean => n.loop || n.children.some(hasLoop);

export interface Total { product: ProductRef; quantity: number }
/** Everything bought that goes in (summed over all levels), and the parts made in-house on the way. */
export function totals(root: BomNode): { raw: Total[]; made: Total[] } {
  const raw = new Map<string, Total>(), made = new Map<string, Total>();
  const add = (m: Map<string, Total>, n: BomNode) => {
    const t = m.get(n.product.id);
    if (t) t.quantity = r3(t.quantity + n.quantity); else m.set(n.product.id, { product: n.product, quantity: n.quantity });
  };
  const walk = (n: BomNode) => {
    for (const c of n.children) {
      if (c.bom) { add(made, c); if (!c.loop) walk(c); } else add(raw, c);
    }
  };
  walk(root);
  const bySku = (a: Total, b: Total) => a.product.sku.localeCompare(b.product.sku);
  return { raw: [...raw.values()].sort(bySku), made: [...made.values()].sort(bySku) };
}

/**
 * Would saving a BOM for `partId` with these materials make a part contain itself? Returns the chain,
 * e.g. ["ASSY-1", "SUB-2", "ASSY-1"], or null.
 */
export function findLoop(boms: Bom[], partId: string, materialIds: string[], skuOf: (id: string) => string, replacing?: string): string[] | null {
  const index = indexBoms(boms.filter((b) => b.id !== replacing && b.product.id !== partId));
  const seen = new Set<string>();
  const walk = (pid: string, path: string[]): string[] | null => {
    if (pid === partId) return [...path, skuOf(pid)];
    if (seen.has(pid)) return null;
    seen.add(pid);
    const b = index.get(pid);
    if (!b) return null;
    for (const m of b.materials) {
      const hit = walk(m.product.id, [...path, skuOf(pid)]);
      if (hit) return hit;
    }
    return null;
  };
  for (const id of materialIds) {
    seen.clear();
    const hit = walk(id, [skuOf(partId)]);
    if (hit) return hit;
  }
  return null;
}

export interface SubPartPlan {
  product: ProductRef;
  bom: Bom;
  level: number;
  /** The part it goes into. */
  into: string;
  need: number;
  inStock: number;
  /** Still to come from open work orders for this part. */
  inProduction: number;
  toMake: number;
}

/**
 * The in-house parts a work order needs, level by level: what is needed, what is in the store it is
 * taken from or still being made, and what is left to make. A shortfall one level up is what the level
 * below has to supply, so parts already in stock aren't made twice.
 */
export function planSubParts(
  index: Map<string, Bom>, bom: Bom, quantity: number,
  stockOf: (productId: string, warehouseId: string) => number,
  openOf: (productId: string) => number,
): SubPartPlan[] {
  const out: SubPartPlan[] = [];
  const left = new Map<string, number>(); // stock and open work orders not yet counted against a need
  const take = (key: string, start: () => number, want: number) => {
    const have = left.has(key) ? left.get(key)! : start();
    const used = Math.min(have, want);
    left.set(key, have - used);
    return used;
  };
  const walk = (b: Bom, q: number, level: number, path: string[]) => {
    for (const m of b.materials) {
      const sub = index.get(m.product.id);
      if (!sub || path.includes(m.product.id)) continue;
      const need = r3(q * Number(m.quantity));
      const inStock = r3(take(`s:${m.product.id}:${b.rmWarehouse.id}`, () => stockOf(m.product.id, b.rmWarehouse.id), need));
      const inProduction = r3(take(`w:${m.product.id}`, () => openOf(m.product.id), need - inStock));
      const toMake = Math.max(0, Math.ceil(r3(need - inStock - inProduction)));
      out.push({ product: m.product, bom: sub, level, into: b.product.sku, need, inStock, inProduction, toMake });
      if (toMake > 0) walk(sub, toMake, level + 1, [...path, m.product.id]);
    }
  };
  walk(bom, quantity, 1, [bom.product.id]);
  return out;
}

/** "Rev A", "Rev B"… by when each BOM of a part was made; the newest active one is current. */
export function revisions(boms: Bom[]): Map<string, { letter: string; of: number }> {
  const byPart = new Map<string, Bom[]>();
  for (const b of boms) byPart.set(b.product.id, [...(byPart.get(b.product.id) ?? []), b]);
  const out = new Map<string, { letter: string; of: number }>();
  for (const list of byPart.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.code.localeCompare(b.code));
    list.forEach((b, i) => out.set(b.id, { letter: letter(i), of: list.length }));
  }
  return out;
}
const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/** Work orders made for the in-house parts of another one carry this in their notes. */
export const forNote = (number: string, sku: string) => `For ${number} (${sku})`;
export const isFor = (notes: string | null, number: string) => !!notes && notes.startsWith(`For ${number} (`);
