import { DEFAULT_SETTINGS, type CompanySettings } from '../api/types';

/**
 * Money and dates follow the signed-in company's settings (currency, timezone, date format).
 * The session calls `applyCompanySettings` on sign-in; until then the API's defaults apply (INR, Asia/Kolkata, DD/MM/YYYY).
 */
let settings: CompanySettings = DEFAULT_SETTINGS;
let currencyFmt = makeCurrency(settings.currency);
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });

function makeCurrency(currency: string) {
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 2 });
  } catch {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
  }
}

function validZone(tz: string) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

export function applyCompanySettings(s: CompanySettings | null | undefined) {
  const next = { ...DEFAULT_SETTINGS, ...(s ?? {}) };
  if (!validZone(next.timezone)) next.timezone = DEFAULT_SETTINGS.timezone;
  settings = next;
  currencyFmt = makeCurrency(next.currency);
}

export const currentSettings = () => settings;

/** Prices from the API arrive as decimal strings; null means "not set". */
export const money = (n: number | string | null | undefined) => (n === null || n === undefined || n === '' ? '—' : currencyFmt.format(Number(n)));
export const qty = (n: number | string) => num.format(Number(n));
export const count = (n: number) => num.format(Math.round(n));

/** Short amounts for charts: ₹12.4 L / ₹1.2 Cr for INR, $12.4K / $1.2M otherwise. */
export function compact(n: number): string {
  if (settings.currency !== 'INR') {
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: settings.currency, notation: 'compact', maximumFractionDigits: 1 }).format(n);
    } catch { /* fall through to INR */ }
  }
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(1)} L`;
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1)} k`;
  return `${sign}₹${a.toFixed(0)}`;
}

/** Calendar parts of an instant in the company's timezone. */
function parts(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: settings.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { y: p.year, m: p.month, d: p.day, hh: p.hour, mm: p.minute };
}

function dateText(p: { y: string; m: string; d: string }) {
  switch (settings.dateFormat) {
    case 'MM/DD/YYYY': return `${p.m}/${p.d}/${p.y}`;
    case 'YYYY-MM-DD': return `${p.y}-${p.m}-${p.d}`;
    default: return `${p.d}/${p.m}/${p.y}`;
  }
}

export const fmtDate = (iso: string | null) => (iso ? dateText(parts(new Date(iso))) : '—');

export const fmtDateTime = (iso: string | null) => {
  if (!iso) return '—';
  const p = parts(new Date(iso));
  return `${dateText(p)} ${p.hh}:${p.mm}`;
};

/** Day and month only, for chart axes: "22/12", "12/22" or "12-22". */
export function fmtDayMonth(day: string) {
  const [, m, d] = day.split('-');
  if (settings.dateFormat === 'MM/DD/YYYY') return `${m}/${d}`;
  if (settings.dateFormat === 'YYYY-MM-DD') return `${m}-${d}`;
  return `${d}/${m}`;
}

/** The company-timezone calendar day (YYYY-MM-DD) an instant falls on. */
export function dayOf(d: Date | string) {
  const p = parts(typeof d === 'string' ? new Date(d) : d);
  return `${p.y}-${p.m}-${p.d}`;
}

/** Minutes the company timezone is ahead of UTC at instant `t`. */
function offsetAt(t: number) {
  const p = parts(new Date(t));
  const asUtc = Date.UTC(+p.y, +p.m - 1, +p.d, +p.hh, +p.mm);
  return Math.round((asUtc - Math.floor(t / 60000) * 60000) / 60000);
}

/** The instant a company-timezone day (YYYY-MM-DD) starts, as an ISO string. */
export function dayStart(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Two passes settle the offset even on a daylight-saving change.
  let t = guess - offsetAt(guess) * 60000;
  t = guess - offsetAt(t) * 60000;
  return new Date(t).toISOString();
}

/** The last millisecond of a company-timezone day. */
export const dayEnd = (day: string) => new Date(Date.parse(dayStart(addDays(day, 1))) - 1).toISOString();

/** Calendar arithmetic on YYYY-MM-DD strings. */
export function addDays(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The current hour in the company's timezone, for greetings. */
export const hourNow = () => Number(parts(new Date()).hh);
