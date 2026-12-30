/**
 * Data import from the client's own spreadsheet: no template to copy into. Finds the header row,
 * matches columns by their usual names (and remembers the user's choices), cleans the values
 * (units, states, GSTINs, numbers), and compares every row with what is already in easyERP, so the
 * same file can be imported again later to bring in only what changed.
 */
import { INDIAN_STATES, type Bom, type Party, type Product, type StockRow, type Warehouse } from '../api/types';
import { normalizeMobile } from './phone';

export type Target = 'products' | 'customers' | 'vendors' | 'stock' | 'boms';
export type Cell = string | number | boolean | Date | null | undefined;
export type Grid = Cell[][];

type Kind = 'text' | 'code' | 'decimal' | 'qty' | 'unit' | 'state' | 'gstin' | 'phone' | 'email';
export interface FieldDef { key: string; label: string; required?: boolean; kind: Kind; max?: number; synonyms: string[]; hint?: string }

const PARTY_FIELDS = (customer: boolean): FieldDef[] => [
  { key: 'name', label: customer ? 'Customer name' : 'Vendor name', required: true, kind: 'text', max: 200,
    synonyms: ['name', 'party', 'party name', 'ledger', 'ledger name', 'company', 'company name', 'firm', 'firm name', 'account name', 'particulars',
      ...(customer ? ['customer', 'customer name', 'buyer', 'client', 'client name'] : ['vendor', 'vendor name', 'supplier', 'supplier name', 'seller'])] },
  { key: 'gstin', label: 'GSTIN', kind: 'gstin', synonyms: ['gstin', 'gst', 'gst no', 'gst number', 'gstin no', 'gstin uin', 'gstin/uin', 'gst in', 'gst registration'] },
  { key: 'state', label: 'State', required: true, kind: 'state', synonyms: ['state', 'state name', 'place of supply', 'pos', 'gst state'], hint: 'Taken from the GSTIN when there is no state column' },
  { key: 'phone', label: 'Mobile', required: customer, kind: 'phone', synonyms: ['mobile', 'mobile no', 'mobile number', 'phone', 'phone no', 'phone number', 'contact', 'contact no', 'contact number', 'whatsapp', 'cell'] },
  { key: 'email', label: 'Email', kind: 'email', synonyms: ['email', 'e mail', 'email id', 'mail', 'email address'] },
  { key: 'address', label: 'Address', kind: 'text', max: 500, synonyms: ['address', 'address 1', 'address line 1', 'billing address', 'full address', 'location', 'city'] },
];

export const TARGETS: Record<Target, { label: string; what: string; fields: FieldDef[] }> = {
  products: {
    label: 'Items', what: 'Your item or part master: code, name, unit, rates, reorder level',
    fields: [
      { key: 'sku', label: 'Item code (SKU)', required: true, kind: 'code', max: 64,
        synonyms: ['sku', 'code', 'item code', 'item no', 'item number', 'part no', 'part number', 'part code', 'material code', 'material no', 'product code', 'stock code', 'alias', 'drawing no'] },
      { key: 'name', label: 'Item name', required: true, kind: 'text', max: 200,
        synonyms: ['name', 'item', 'item name', 'product', 'product name', 'material', 'material name', 'part name', 'stock item', 'stock item name', 'particulars', 'description of goods'] },
      { key: 'description', label: 'Description', kind: 'text', max: 2000, synonyms: ['description', 'details', 'specification', 'spec', 'remarks', 'size', 'grade'] },
      { key: 'category', label: 'Category', kind: 'text', max: 100, synonyms: ['category', 'group', 'item group', 'stock group', 'product group', 'type', 'item type', 'class'] },
      { key: 'unit', label: 'Unit', kind: 'unit', max: 20, synonyms: ['unit', 'units', 'uom', 'unit of measure', 'unit of measurement', 'base unit', 'base units', 'per'], hint: 'Nos and Pcs become pcs, Kgs kg, Mtr m. Blank: pcs' },
      { key: 'costPrice', label: 'Cost price', kind: 'decimal', synonyms: ['cost', 'cost price', 'purchase price', 'purchase rate', 'buying price', 'rate purchase', 'std cost', 'standard cost'] },
      { key: 'salePrice', label: 'Sale price', kind: 'decimal', synonyms: ['sale price', 'selling price', 'sales price', 'sale rate', 'sales rate', 'selling rate', 'price', 'rate', 'mrp'] },
      { key: 'reorderLevel', label: 'Reorder level', kind: 'qty', synonyms: ['reorder', 'reorder level', 'reorder qty', 're order level', 'min stock', 'minimum stock', 'min qty', 'minimum qty', 'safety stock', 'min level'] },
    ],
  },
  customers: { label: 'Customers', what: 'Who you sell to: name, GSTIN, state, mobile', fields: PARTY_FIELDS(true) },
  vendors: { label: 'Vendors', what: 'Who you buy from: name, GSTIN, state', fields: PARTY_FIELDS(false) },
  stock: {
    label: 'Opening stock', what: 'How much of each item is in each warehouse today',
    fields: [
      { key: 'sku', label: 'Item code (SKU)', required: true, kind: 'code', max: 64,
        synonyms: ['sku', 'code', 'item code', 'item no', 'part no', 'part number', 'material code', 'product code', 'stock code', 'alias'] },
      { key: 'warehouse', label: 'Warehouse', kind: 'text', synonyms: ['warehouse', 'godown', 'location', 'store', 'stores', 'warehouse code', 'site'], hint: 'Code or name. Blank: the warehouse you pick' },
      { key: 'quantity', label: 'Quantity', required: true, kind: 'qty',
        synonyms: ['qty', 'quantity', 'stock', 'opening', 'opening qty', 'opening stock', 'opening balance', 'closing stock', 'closing qty', 'closing balance', 'balance', 'balance qty', 'on hand', 'physical stock', 'available'] },
    ],
  },
  boms: {
    label: 'Bills of materials', what: 'One row per part that goes in: the part it goes into, the part or material, and how much per piece. Parts that have their own rows become a level below',
    fields: [
      { key: 'parent', label: 'Part it goes into (SKU)', required: true, kind: 'code', max: 64,
        synonyms: ['parent', 'parent code', 'parent item', 'parent part', 'parent sku', 'assembly', 'assembly code', 'assembly no', 'fg code', 'fg item', 'finished good', 'finished part', 'main part', 'bom of', 'product code', 'item code', 'part no'] },
      { key: 'component', label: 'Part or material (SKU)', required: true, kind: 'code', max: 64,
        synonyms: ['component', 'component code', 'child', 'child code', 'child part', 'child item', 'child sku', 'rm code', 'raw material', 'raw material code', 'material', 'material code', 'input', 'consumed item', 'sub part', 'sub assembly'] },
      { key: 'quantity', label: 'Quantity per piece', required: true, kind: 'qty',
        synonyms: ['qty', 'quantity', 'qty per', 'qty per piece', 'quantity per', 'per piece', 'qty pc', 'usage', 'consumption', 'gross weight', 'gross wt', 'input qty', 'required qty', 'bom qty'] },
    ],
  },
};

// ─── Reading the sheet ───

export const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function cellText(c: Cell): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  if (typeof c === 'number') return Number.isInteger(c) ? String(c) : String(Math.round(c * 1e6) / 1e6);
  return String(c).replace(/\u00a0/g, ' ').trim();
}

/** A CSV (or semicolon- or tab-separated) file as rows of cells. */
export function parseCsv(text: string): Grid {
  const src = text.replace(/^\ufeff/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Grid = [];
  let row: Cell[] = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const score = (header: string, f: FieldDef) => {
  const h = norm(header);
  if (!h) return 0;
  if (f.synonyms.includes(h)) return 3;
  if (f.synonyms.some((s) => s.length > 3 && (h.startsWith(`${s} `) || h.endsWith(` ${s}`)))) return 2;
  return 0;
};

/** The row that reads most like headers (title rows above it are skipped), within the first 15. */
export function findHeaderRow(grid: Grid, target: Target): number {
  let best = 0, bestScore = -1;
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const cells = grid[r].map(cellText);
    const s = TARGETS[target].fields.reduce((sum, f) => sum + (cells.some((c) => score(c, f) > 0) ? 1 : 0), 0);
    if (s > bestScore) { best = r; bestScore = s; }
  }
  return best;
}

/** Column index for each field (or -1): remembered choices first, then the usual names. */
export function guessMapping(headers: string[], target: Target, remembered: Record<string, string> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  const fields = TARGETS[target].fields;
  for (const f of fields) {
    const want = Object.entries(remembered).find(([, key]) => key === f.key)?.[0];
    const i = want === undefined ? -1 : headers.findIndex((h) => norm(h) === want);
    if (i >= 0) { out[f.key] = i; used.add(i); }
  }
  for (const strength of [3, 2]) {
    for (const f of fields) {
      if (out[f.key] !== undefined) continue;
      const i = headers.findIndex((h, idx) => !used.has(idx) && score(h, f) === strength);
      if (i >= 0) { out[f.key] = i; used.add(i); }
    }
  }
  for (const f of fields) out[f.key] ??= -1;
  return out;
}

/** What to remember for next time: the header's normalised text → the field it fills. */
export function mappingToRemember(headers: string[], mapping: Record<string, number>): Record<string, string> {
  return Object.fromEntries(Object.entries(mapping).filter(([, i]) => i >= 0 && headers[i]).map(([key, i]) => [norm(headers[i]), key]));
}

/** The sheet that best fits: one named like the target, else the one with the most matching headers. */
export function pickSheet(sheets: { sheet: string; data: Grid }[], target: Target): number {
  const names: Record<Target, string[]> = {
    products: ['item', 'items', 'product', 'products', 'stock item', 'stock items', 'material', 'materials', 'parts', 'part master', 'item master'],
    customers: ['customer', 'customers', 'debtors', 'sundry debtors', 'buyers', 'clients'],
    vendors: ['vendor', 'vendors', 'supplier', 'suppliers', 'creditors', 'sundry creditors'],
    stock: ['stock', 'opening stock', 'closing stock', 'inventory', 'stock summary'],
    boms: ['bom', 'boms', 'bill of materials', 'bills of materials', 'bom master', 'structure', 'product structure'],
  };
  const byName = sheets.findIndex((s) => names[target].includes(norm(s.sheet)));
  if (byName >= 0) return byName;
  let best = 0, bestScore = -1;
  sheets.forEach((s, i) => {
    const headers = (s.data[findHeaderRow(s.data, target)] ?? []).map(cellText);
    const n = Object.values(guessMapping(headers, target)).filter((x) => x >= 0).length;
    if (n > bestScore) { best = i; bestScore = n; }
  });
  return best;
}

// ─── Cleaning values ───

const UNIT_ALIASES: Record<string, string> = {
  nos: 'pcs', no: 'pcs', 'no s': 'pcs', number: 'pcs', numbers: 'pcs', pc: 'pcs', pcs: 'pcs', piece: 'pcs', pieces: 'pcs', each: 'pcs', ea: 'pcs', unit: 'pcs', units: 'pcs',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', ton: 't', tons: 't', tonne: 't', tonnes: 't', mt: 't',
  m: 'm', mtr: 'm', mtrs: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm', rmt: 'm', mm: 'mm', ft: 'ft', feet: 'ft',
  l: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', ml: 'ml',
  set: 'set', sets: 'set', pair: 'pair', pairs: 'pair', prs: 'pair', box: 'box', boxes: 'box', bag: 'bag', bags: 'bag',
  roll: 'roll', rolls: 'roll', sheet: 'sheet', sheets: 'sheet', can: 'can', cans: 'can', drum: 'drum', drums: 'drum', sqm: 'sq m', 'sq m': 'sq m', sqft: 'sq ft', 'sq ft': 'sq ft',
};
export const cleanUnit = (s: string) => UNIT_ALIASES[norm(s)] ?? s.trim().toLowerCase();

const STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};
const STATE_ABBR: Record<string, string> = {
  mh: 'Maharashtra', gj: 'Gujarat', ka: 'Karnataka', tn: 'Tamil Nadu', dl: 'Delhi', 'new delhi': 'Delhi', up: 'Uttar Pradesh', mp: 'Madhya Pradesh', rj: 'Rajasthan', hr: 'Haryana',
  pb: 'Punjab', wb: 'West Bengal', ts: 'Telangana', tg: 'Telangana', ap: 'Andhra Pradesh', kl: 'Kerala', ga: 'Goa', or: 'Odisha', orissa: 'Odisha', br: 'Bihar', jh: 'Jharkhand',
  cg: 'Chhattisgarh', uk: 'Uttarakhand', uttaranchal: 'Uttarakhand', hp: 'Himachal Pradesh', jk: 'Jammu and Kashmir', 'j k': 'Jammu and Kashmir', as: 'Assam', pondicherry: 'Puducherry',
};
export function cleanState(s: string): string | null {
  const n = norm(s).replace(/^\d+\s*/, '');
  if (!n) return null;
  const exact = INDIAN_STATES.find((x) => norm(x) === n || norm(x) === n.replace(/ & /g, ' and '));
  if (exact) return exact;
  if (STATE_ABBR[n]) return STATE_ABBR[n];
  const code = s.trim().match(/^(\d{2})\b/)?.[1];
  return (code && STATE_CODES[code]) || null;
}
export const stateFromGstin = (g: string | null) => (g ? STATE_CODES[g.slice(0, 2)] ?? null : null);

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** "₹ 1,23,456.50" → "123456.50"; null when it isn't a number. */
export function cleanNumber(c: Cell, places: number): string | null {
  if (typeof c === 'number') return Number.isFinite(c) ? stripZeros(c.toFixed(places)) : null;
  const s = cellText(c).replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return stripZeros(Number(s).toFixed(places));
}
const stripZeros = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** SKU: upper case; spaces and slashes become dashes, as the API allows only letters, digits, ".", "_" and "-". */
export function cleanCode(s: string): { value: string; changed: boolean } {
  const v = s.trim().toUpperCase().replace(/[\s/\\]+/g, '-').replace(/[^A-Z0-9._-]/g, '');
  return { value: v, changed: v !== s.trim().toUpperCase() };
}

// ─── Rows → records → plan ───

export interface SourceRow { line: number; cells: string[] }
export type Action = 'create' | 'update' | 'same' | 'error';
export interface PlanRow {
  line: number;
  action: Action;
  /** What the row will send; for stock: { productId, warehouseId, quantity, current }. */
  data: Record<string, string | null>;
  /** The record it updates, if any. */
  id?: string;
  changes: { field: string; from: string; to: string }[];
  errors: string[];
  notes: string[];
  label: string;
  cells: string[];
}

export interface Existing {
  products?: Product[];
  parties?: Party[];
  boms?: Bom[];
  warehouses?: Warehouse[];
  stock?: StockRow[];
}

export interface PlanOptions {
  /** Stock rows without a warehouse column go here. */
  defaultWarehouseId?: string;
  /** Leave records that already exist alone. */
  createOnly?: boolean;
}

const fieldLabel = (t: Target, k: string) => TARGETS[t].fields.find((f) => f.key === k)?.label ?? k;
const same = (a: string | null | undefined, b: string | null | undefined, kind: Kind) =>
  kind === 'decimal' || kind === 'qty' ? (a === null || a === undefined || a === '' ? b === null || b === undefined || b === '' : b !== null && b !== undefined && Number(a) === Number(b))
    : (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** Turn the sheet's data rows into a plan: what each row creates, changes, leaves alone or can't do. */
export function buildPlan(target: Target, rows: SourceRow[], mapping: Record<string, number>, existing: Existing, opt: PlanOptions = {}): PlanRow[] {
  const fields = TARGETS[target].fields;
  const seen = new Map<string, number>();
  const out: PlanRow[] = [];
  for (const r of rows) {
    if (r.cells.every((c) => !c.trim())) continue;
    const raw = (k: string) => (mapping[k] >= 0 ? (r.cells[mapping[k]] ?? '').trim() : '');
    const errors: string[] = [], notes: string[] = [];
    const data: Record<string, string | null> = {};
    for (const f of fields) {
      const v = raw(f.key);
      if (!v) { if (f.required && !(f.key === 'state' && target !== 'products')) errors.push(`${f.label} is empty`); continue; }
      if (f.max && v.length > f.max) { errors.push(`${f.label} is longer than ${f.max} characters`); continue; }
      switch (f.kind) {
        case 'code': { const c = cleanCode(v); if (!c.value) errors.push(`${f.label} has no letters or digits`); else { if (c.changed) notes.push(`${f.label} "${v}" becomes ${c.value}`); data[f.key] = c.value; } break; }
        case 'decimal': case 'qty': {
          const n = cleanNumber(v, f.kind === 'qty' ? 3 : 2);
          if (n === null) errors.push(`${f.label} "${v}" isn't a number`); else if (Number(n) < 0) errors.push(`${f.label} can't be negative`); else data[f.key] = n;
          break;
        }
        case 'unit': data[f.key] = cleanUnit(v); break;
        case 'state': { const s = cleanState(v); if (s) data[f.key] = s; else errors.push(`State "${v}" isn't an Indian state`); break; }
        case 'gstin': { const g = v.toUpperCase().replace(/\s+/g, ''); if (/^(na|nil|none|unregistered|urd|-)$/i.test(g)) break; if (GSTIN_RE.test(g)) data[f.key] = g; else errors.push(`GSTIN "${v}" isn't 15 characters like 27AABCS1234F1Z5`); break; }
        case 'phone': { const m = normalizeMobile(v); if (m) data[f.key] = m; else errors.push(`Mobile "${v}" isn't a valid number`); break; }
        case 'email': if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) data[f.key] = v.toLowerCase(); else errors.push(`Email "${v}" isn't valid`); break;
        default: data[f.key] = v;
      }
    }
    const row: PlanRow = { line: r.line, action: 'create', data, changes: [], errors, notes, label: '', cells: r.cells };

    if (target === 'products') {
      row.label = `${data.sku ?? raw('sku')} · ${data.name ?? raw('name')}`;
      const key = data.sku;
      const found = key ? existing.products?.find((p) => p.sku.toUpperCase() === key) : undefined;
      if (found) {
        row.id = found.id;
        for (const f of fields) {
          if (f.key === 'sku' || data[f.key] === undefined) continue; // a blank cell leaves the field as it is
          const now = (found as unknown as Record<string, string | null>)[f.key];
          if (!same(now, data[f.key], f.kind)) row.changes.push({ field: fieldLabel(target, f.key), from: now ?? '—', to: data[f.key] ?? '—' });
        }
        row.action = row.changes.length ? 'update' : 'same';
      } else if (!errors.length) {
        if (!data.unit) { data.unit = 'pcs'; notes.push('No unit: pcs'); }
        data.reorderLevel ??= '0';
      }
      if (key) dedupe(seen, key, row, 'item code');
    } else if (target === 'customers' || target === 'vendors') {
      if (!data.state) {
        const fromGst = stateFromGstin(data.gstin ?? null);
        if (fromGst) { data.state = fromGst; if (mapping.state >= 0) notes.push(`State taken from the GSTIN: ${fromGst}`); } else if (!errors.some((e) => e.startsWith('State'))) errors.push('State is empty, and there is no GSTIN to take it from');
      }
      if (data.gstin && data.state && stateFromGstin(data.gstin) && stateFromGstin(data.gstin) !== data.state) notes.push(`GSTIN is from ${stateFromGstin(data.gstin)}, state says ${data.state}`);
      row.label = data.name ?? raw('name');
      const kind = target === 'customers' ? 'CUSTOMER' : 'VENDOR';
      const mine = existing.parties?.filter((p) => p.kind === kind) ?? [];
      const found = (data.gstin && mine.find((p) => p.gstin === data.gstin)) || (data.name && mine.find((p) => norm(p.name) === norm(data.name))) || undefined;
      if (found) {
        row.id = found.id;
        for (const f of fields) {
          if (data[f.key] === undefined) continue;
          const now = (found as unknown as Record<string, string | null>)[f.key];
          if (!same(now, data[f.key], f.kind)) row.changes.push({ field: fieldLabel(target, f.key), from: now ?? '—', to: data[f.key] ?? '—' });
        }
        row.action = row.changes.length ? 'update' : 'same';
      }
      const key = data.gstin ?? (data.name ? norm(data.name) : null);
      if (key) dedupe(seen, key, row, data.gstin ? 'GSTIN' : 'name');
    } else {
      const sku = data.sku;
      const product = sku ? existing.products?.find((p) => p.sku.toUpperCase() === sku) : undefined;
      const whText = raw('warehouse');
      const wh = whText
        ? existing.warehouses?.find((w) => w.isActive && (w.code.toUpperCase() === whText.toUpperCase() || norm(w.name) === norm(whText)))
        : existing.warehouses?.find((w) => w.id === opt.defaultWarehouseId);
      row.label = `${sku ?? raw('sku')} · ${wh ? wh.code : whText || '—'}`;
      if (sku && !product) errors.push(`No item with code ${sku}: import the items first`);
      if (!wh) errors.push(whText ? `No warehouse called "${whText}"` : 'Pick a warehouse for rows without one');
      if (product && wh && data.quantity !== undefined) {
        const current = existing.stock?.find((s) => s.product.id === product.id && s.warehouse.id === wh.id)?.quantity ?? '0';
        row.data = { productId: product.id, warehouseId: wh.id, quantity: data.quantity, current, unit: product.unit };
        row.id = `${product.id}:${wh.id}`;
        if (Number(current) === Number(data.quantity)) row.action = 'same';
        else { row.action = Number(current) === 0 ? 'create' : 'update'; row.changes.push({ field: 'On hand', from: current, to: data.quantity! }); }
        dedupe(seen, row.id, row, 'item and warehouse');
      }
    }
    if (row.errors.length) row.action = 'error';
    else if (opt.createOnly && row.action === 'update') { row.action = 'same'; row.notes.push('Already there: left as it is'); }
    out.push(row);
  }
  return out;
}

function dedupe(seen: Map<string, number>, key: string, row: PlanRow, what: string) {
  const first = seen.get(key);
  if (first !== undefined) row.errors.push(`Same ${what} as row ${first}`);
  else seen.set(key, row.line);
}

/** Rows of the sheet below the header, with their line number in the file (1-based, as Excel shows). */
export function dataRows(grid: Grid, headerRow: number): SourceRow[] {
  return grid.slice(headerRow + 1).map((cells, i) => ({ line: headerRow + i + 2, cells: cells.map(cellText) }));
}

export const counts = (plan: PlanRow[]) => ({
  create: plan.filter((r) => r.action === 'create').length,
  update: plan.filter((r) => r.action === 'update').length,
  same: plan.filter((r) => r.action === 'same').length,
  error: plan.filter((r) => r.action === 'error').length,
});

/** The rows that couldn't go in, with the reason, to fix in Excel and upload again. */
export function errorsCsv(headers: string[], rows: { line: number; cells: string[]; reason: string }[]): string {
  const cell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [['Row', ...headers, 'Problem'], ...rows.map((r) => [String(r.line), ...headers.map((_, i) => r.cells[i] ?? ''), r.reason])]
    .map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/**
 * Bills of materials from rows of (part, material, quantity per piece): one plan row per part. A part
 * with an active BOM is compared with it, so importing the same sheet again changes nothing; a changed
 * list of materials becomes a new revision when saved. A material can be a part that has its own rows
 * (or BOM), which makes it an assembly; a part that would contain itself is refused.
 */
export function buildBomPlan(rows: SourceRow[], mapping: Record<string, number>, existing: Existing): PlanRow[] {
  const products = existing.products ?? [];
  const bySku = new Map(products.map((p) => [p.sku.toUpperCase(), p]));
  const active = new Map((existing.boms ?? []).filter((b) => b.isActive).map((b) => [b.product.id, b]));
  const groups = new Map<string, { line: number; lines: number[]; cells: string[]; items: { sku: string; qty: string; line: number }[]; errors: string[] }>();
  const order: string[] = [];
  for (const r of rows) {
    if (r.cells.every((c) => !c.trim())) continue;
    const raw = (k: string) => (mapping[k] >= 0 ? (r.cells[mapping[k]] ?? '').trim() : '');
    const parent = cleanCode(raw('parent')).value, comp = cleanCode(raw('component')).value;
    const q = raw('quantity');
    const key = parent || `#${r.line}`;
    if (!groups.has(key)) { groups.set(key, { line: r.line, lines: [], cells: r.cells, items: [], errors: [] }); order.push(key); }
    const g = groups.get(key)!;
    g.lines.push(r.line);
    if (!parent) { g.errors.push(`Row ${r.line}: the part it goes into is empty`); continue; }
    if (!comp) { g.errors.push(`Row ${r.line}: the part or material is empty`); continue; }
    const n = q ? cleanNumber(q, 3) : null;
    if (n === null || Number(n) <= 0) { g.errors.push(`Row ${r.line}: quantity "${q}" isn't a number above 0`); continue; }
    if (comp === parent) { g.errors.push(`Row ${r.line}: a part can't be made from itself`); continue; }
    const dup = g.items.find((x) => x.sku === comp);
    if (dup) { g.errors.push(`Row ${r.line}: ${comp} is already on row ${dup.line}`); continue; }
    g.items.push({ sku: comp, qty: n, line: r.line });
  }
  // The materials each part will have after the import, to find loops across the sheet and easyERP.
  const after = new Map<string, string[]>();
  for (const b of active.values()) after.set(b.product.sku.toUpperCase(), b.materials.map((m) => m.product.sku.toUpperCase()));
  for (const [k, g] of groups) if (!k.startsWith('#')) after.set(k, g.items.map((x) => x.sku));
  const loopFrom = (start: string): string[] | null => {
    const walk = (sku: string, path: string[]): string[] | null => {
      for (const c of after.get(sku) ?? []) {
        if (c === start) return [...path, c];
        if (path.includes(c)) continue;
        const hit = walk(c, [...path, c]);
        if (hit) return hit;
      }
      return null;
    };
    return walk(start, [start]);
  };
  const out: PlanRow[] = [];
  for (const key of order) {
    const g = groups.get(key)!;
    const row: PlanRow = { line: g.line, action: 'create', data: {}, changes: [], errors: [...g.errors], notes: [], label: key.startsWith('#') ? '—' : key, cells: g.cells };
    const part = bySku.get(key);
    if (!key.startsWith('#')) {
      if (!part) row.errors.push(`No item with code ${key}: import the items first`);
      for (const it of g.items) if (!bySku.has(it.sku)) row.errors.push(`Row ${it.line}: no item with code ${it.sku}`);
      const loop = loopFrom(key);
      if (loop) row.errors.push(`${loop.join(' → ')}: a part can't contain itself`);
    }
    if (part) {
      row.label = `${part.sku} · ${part.name}`;
      row.data = { productId: part.id, materials: JSON.stringify(g.items.map((x) => ({ productId: bySku.get(x.sku)?.id ?? '', quantity: x.qty }))) };
      const madeHere = g.items.filter((x) => groups.has(x.sku) || [...active.values()].some((b) => b.product.sku.toUpperCase() === x.sku));
      if (madeHere.length) row.notes.push(`Assembly: ${madeHere.map((x) => x.sku).join(', ')} ${madeHere.length === 1 ? 'is' : 'are'} made in-house`);
      const cur = active.get(part.id);
      if (cur) {
        row.id = cur.id;
        const now = new Map(cur.materials.map((m) => [m.product.sku.toUpperCase(), m.quantity]));
        for (const it of g.items) {
          const was = now.get(it.sku);
          if (was === undefined) row.changes.push({ field: it.sku, from: '—', to: it.qty });
          else if (Number(was) !== Number(it.qty)) row.changes.push({ field: it.sku, from: was, to: it.qty });
          now.delete(it.sku);
        }
        for (const [sku, was] of now) row.changes.push({ field: sku, from: was, to: 'taken out' });
        row.action = row.changes.length ? 'update' : 'same';
        if (row.changes.length) row.notes.push(`Saved as a new revision of ${cur.code}; its steps and stores are kept`);
      } else row.notes.push(`${g.items.length} material${g.items.length === 1 ? '' : 's'} per piece${g.items.length ? `: ${g.items.map((x) => `${x.qty} ${x.sku}`).join(', ')}` : ''}`);
    }
    if (row.errors.length) row.action = 'error';
    out.push(row);
  }
  return out;
}
