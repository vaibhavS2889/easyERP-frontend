/**
 * Tally export: turns invoiced sales, billed purchases and their payments into a file TallyPrime
 * (or Tally.ERP 9) can import (Gateway of Tally → Import → Vouchers), plus a day-book CSV for the CA.
 *
 * Tally's sign rule: a debit is a negative AMOUNT with ISDEEMEDPOSITIVE Yes, a credit positive with No.
 * Everything here works on whole paise, so no rounding drifts between the lines and the total.
 */
import type { Order, Party } from '../api/types';

export interface TallyLedgers {
  company: string;
  sales: string;
  purchase: string;
  outCgst: string;
  outSgst: string;
  outIgst: string;
  inCgst: string;
  inSgst: string;
  inIgst: string;
  bank: string;
  roundOff: string;
}

export const DEFAULT_LEDGERS: Omit<TallyLedgers, 'company'> = {
  sales: 'Sales',
  purchase: 'Purchase',
  outCgst: 'Output CGST',
  outSgst: 'Output SGST',
  outIgst: 'Output IGST',
  inCgst: 'Input CGST',
  inSgst: 'Input SGST',
  inIgst: 'Input IGST',
  bank: 'Bank',
  roundOff: 'Round Off',
};

export const LEDGER_LABELS: [keyof Omit<TallyLedgers, 'company'>, string][] = [
  ['sales', 'Sales'], ['purchase', 'Purchase'],
  ['outCgst', 'Output CGST'], ['outSgst', 'Output SGST'], ['outIgst', 'Output IGST'],
  ['inCgst', 'Input CGST'], ['inSgst', 'Input SGST'], ['inIgst', 'Input IGST'],
  ['bank', 'Bank (receipts and payments)'], ['roundOff', 'Round off'],
];

export type VoucherType = 'Sales' | 'Purchase' | 'Receipt' | 'Payment';
export const VOUCHER_TYPES: VoucherType[] = ['Sales', 'Purchase', 'Receipt', 'Payment'];

/** One line of a voucher: a ledger and its amount in paise, + for debit and − for credit. */
export interface Entry { ledger: string; paise: number; bill?: { name: string; type: 'New Ref' | 'Agst Ref' | 'On Account' } }

export interface Voucher {
  type: VoucherType;
  date: string;
  /** Our number: the invoice (sales), the PO (purchase), or the order plus the payment's place. */
  number: string;
  /** Sales: the SO; purchase: the vendor's bill number; receipt and payment: what the user typed. */
  reference: string | null;
  party: Pick<Party, 'name' | 'gstin' | 'state'>;
  partyKind: 'CUSTOMER' | 'VENDOR';
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  narration: string;
  entries: Entry[];
}

export const toPaise = (s: string | number) => Math.round(Number(s) * 100);
export const rupees = (p: number) => (p / 100).toFixed(2);

const within = (day: string, from: string, to: string) => day >= from && day <= to;

/** Vouchers for every invoice, bill and payment dated from `from` to `to` (YYYY-MM-DD, both included). */
export function buildVouchers(orders: Order[], L: TallyLedgers, from: string, to: string, types: VoucherType[] = VOUCHER_TYPES): Voucher[] {
  const out: Voucher[] = [];
  const want = new Set(types);
  for (const o of orders) {
    if (o.status === 'CANCELLED') continue;
    const sale = o.kind === 'SALE';
    const partyKind = sale ? 'CUSTOMER' : 'VENDOR';
    const party = { name: o.party.name, gstin: o.party.gstin, state: o.party.state };
    const doc = o.document;
    const docType: VoucherType = sale ? 'Sales' : 'Purchase';
    if (doc && want.has(docType) && within(doc.date.slice(0, 10), from, to)) {
      const taxable = toPaise(doc.subtotal), tax = toPaise(doc.tax), total = toPaise(doc.total);
      const intra = o.taxSplit === 'INTRA';
      const cgst = intra ? Math.round(tax / 2) : 0, sgst = intra ? tax - cgst : 0, igst = intra ? 0 : tax;
      const round = total - taxable - tax;
      // A sale debits the customer and credits sales and output tax; a purchase the other way round.
      const d = sale ? -1 : 1;
      const entries: Entry[] = [
        { ledger: party.name, paise: -d * total, bill: { name: doc.number, type: 'New Ref' } },
        { ledger: sale ? L.sales : L.purchase, paise: d * taxable },
        ...(cgst ? [{ ledger: sale ? L.outCgst : L.inCgst, paise: d * cgst }] : []),
        ...(sgst ? [{ ledger: sale ? L.outSgst : L.inSgst, paise: d * sgst }] : []),
        ...(igst ? [{ ledger: sale ? L.outIgst : L.inIgst, paise: d * igst }] : []),
        ...(round ? [{ ledger: L.roundOff, paise: d * round }] : []),
      ];
      out.push({
        type: docType, date: doc.date.slice(0, 10), number: sale ? doc.number : o.number, reference: sale ? o.number : doc.number,
        party, partyKind, taxable, cgst, sgst, igst, total,
        narration: sale ? `Invoice ${doc.number} against ${o.number}` : `Bill ${doc.number} against ${o.number}`, entries,
      });
    }
    const payType: VoucherType = sale ? 'Receipt' : 'Payment';
    if (!want.has(payType)) continue;
    o.payments.forEach((p, i) => {
      if (!within(p.date.slice(0, 10), from, to)) return;
      const amount = toPaise(p.amount);
      const bill = doc ? { name: doc.number, type: 'Agst Ref' as const } : { name: o.number, type: 'On Account' as const };
      out.push({
        type: payType, date: p.date.slice(0, 10), number: `${o.number}/${i + 1}`, reference: p.reference,
        party, partyKind, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: amount,
        narration: `${sale ? 'Received from' : 'Paid to'} ${party.name} for ${doc ? doc.number : o.number}${p.reference ? ` (${p.reference})` : ''}`,
        // A receipt debits the bank and credits the customer; a payment debits the vendor and credits the bank.
        entries: sale
          ? [{ ledger: L.bank, paise: amount }, { ledger: party.name, paise: -amount, bill }]
          : [{ ledger: party.name, paise: amount, bill }, { ledger: L.bank, paise: -amount }],
      });
    });
  }
  const order: Record<VoucherType, number> = { Sales: 0, Purchase: 1, Receipt: 2, Payment: 3 };
  return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.type] - order[b.type] || a.number.localeCompare(b.number));
}

/** Ledger names used by more than one party kind: Tally keeps one ledger per name. */
export function nameClashes(vouchers: Voucher[]): string[] {
  const kinds = new Map<string, Set<string>>();
  for (const v of vouchers) kinds.set(v.party.name, (kinds.get(v.party.name) ?? new Set()).add(v.partyKind));
  return [...kinds].filter(([, k]) => k.size > 1).map(([n]) => n);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tag = (name: string, value: string | null | undefined) => (value ? `<${name}>${esc(value)}</${name}>` : '');
const tallyDate = (day: string) => day.replace(/-/g, '');

function ledgerMaster(name: string, parent: string, extra = '') {
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(name)}" ACTION="Create"><NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST><PARENT>${esc(parent)}</PARENT>${extra}</LEDGER></TALLYMESSAGE>`;
}

export interface XmlOptions { partyLedgers: boolean; accountLedgers: boolean }

/** The import file: party ledgers first (if asked), then the vouchers. */
export function toTallyXml(vouchers: Voucher[], L: TallyLedgers, opt: XmlOptions = { partyLedgers: true, accountLedgers: false }, parties: Party[] = []): string {
  const msgs: string[] = [];
  if (opt.accountLedgers) {
    msgs.push(ledgerMaster(L.sales, 'Sales Accounts'), ledgerMaster(L.purchase, 'Purchase Accounts'), ledgerMaster(L.bank, 'Bank Accounts'), ledgerMaster(L.roundOff, 'Indirect Expenses'));
    const duty = (name: string, head: string) => ledgerMaster(name, 'Duties & Taxes', `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${head}</GSTDUTYHEAD>`);
    msgs.push(duty(L.outCgst, 'Central Tax'), duty(L.outSgst, 'State Tax'), duty(L.outIgst, 'Integrated Tax'), duty(L.inCgst, 'Central Tax'), duty(L.inSgst, 'State Tax'), duty(L.inIgst, 'Integrated Tax'));
  }
  if (opt.partyLedgers) {
    const seen = new Set<string>();
    for (const v of vouchers) {
      if (seen.has(v.party.name)) continue;
      seen.add(v.party.name);
      const full = parties.find((p) => p.name === v.party.name);
      const address = full?.address ? `<ADDRESS.LIST TYPE="String"><ADDRESS>${esc(full.address)}</ADDRESS></ADDRESS.LIST>` : '';
      msgs.push(ledgerMaster(v.party.name, v.partyKind === 'CUSTOMER' ? 'Sundry Debtors' : 'Sundry Creditors',
        `<ISBILLWISEON>Yes</ISBILLWISEON>${address}<COUNTRYNAME>India</COUNTRYNAME>${tag('LEDSTATENAME', v.party.state)}`
        + `<GSTREGISTRATIONTYPE>${v.party.gstin ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>${tag('PARTYGSTIN', v.party.gstin)}`));
    }
  }
  for (const v of vouchers) {
    const lines = v.entries.map((e) => {
      const debit = e.paise > 0;
      const amount = rupees(-e.paise); // Tally: debit negative, credit positive
      const bill = e.bill ? `<BILLALLOCATIONS.LIST><NAME>${esc(e.bill.name)}</NAME><BILLTYPE>${e.bill.type}</BILLTYPE><AMOUNT>${amount}</AMOUNT></BILLALLOCATIONS.LIST>` : '';
      return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(e.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>${e.ledger === v.party.name ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${amount}</AMOUNT>${bill}</ALLLEDGERENTRIES.LIST>`;
    }).join('');
    const gst = v.type === 'Sales' || v.type === 'Purchase' ? `${tag('PARTYGSTIN', v.party.gstin)}${tag('STATENAME', v.party.state)}${tag('PLACEOFSUPPLY', v.party.state)}` : '';
    msgs.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
      + `<DATE>${tallyDate(v.date)}</DATE><EFFECTIVEDATE>${tallyDate(v.date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME>`
      + `<VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>${tag('REFERENCE', v.reference)}<PARTYLEDGERNAME>${esc(v.party.name)}</PARTYLEDGERNAME>${gst}`
      + `<NARRATION>${esc(v.narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${lines}</VOUCHER></TALLYMESSAGE>`);
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>'
    + `<REQUESTDESC><REPORTNAME>All Masters</REPORTNAME>${L.company ? `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(L.company)}</SVCURRENTCOMPANY></STATICVARIABLES>` : ''}</REQUESTDESC>`
    + `<REQUESTDATA>\n${msgs.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}

/** The same vouchers as a day book the CA can open in Excel. */
export function toDayBookCsv(vouchers: Voucher[]): string {
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = ['Date', 'Voucher type', 'Number', 'Reference', 'Party', 'GSTIN', 'State', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Narration'];
  const rows = vouchers.map((v) => [v.date, v.type, v.number, v.reference ?? '', v.party.name, v.party.gstin ?? '', v.party.state,
    rupees(v.taxable), rupees(v.cgst), rupees(v.sgst), rupees(v.igst), rupees(v.total), v.narration]);
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Every voucher's debits equal its credits. */
export const balanced = (v: Voucher) => v.entries.reduce((s, e) => s + e.paise, 0) === 0;
