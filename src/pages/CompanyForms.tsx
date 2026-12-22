import { DATE_FORMATS, MODULES, type CompanySettings, type DateFormat, type ModuleName } from '../api/types';
import { Field } from '../components/ui';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'];
const COMMON_ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

function zones(): string[] {
  const all = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([...COMMON_ZONES, ...all])];
}

/** How a date and an amount will look with these settings, so admins can see the effect before saving. */
export function settingsPreview(s: CompanySettings) {
  let amount: string;
  try {
    amount = new Intl.NumberFormat(s.currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: s.currency }).format(123456.5);
  } catch {
    amount = `${s.currency} 123,456.50`;
  }
  let p: Record<string, string> = {};
  try {
    p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: s.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
  } catch {
    return `${amount} · unknown timezone`;
  }
  const date = s.dateFormat === 'MM/DD/YYYY' ? `${p.month}/${p.day}/${p.year}` : s.dateFormat === 'YYYY-MM-DD' ? `${p.year}-${p.month}-${p.day}` : `${p.day}/${p.month}/${p.year}`;
  return `${amount} · now ${date} ${p.hour}:${p.minute}`;
}

/** Currency, timezone and date format. The API reports every settings problem under `settings`. */
export function SettingsFields({ value, onChange, error }: { value: CompanySettings; onChange: (s: CompanySettings) => void; error?: string[] }) {
  const set = <K extends keyof CompanySettings>(k: K, v: CompanySettings[K]) => onChange({ ...value, [k]: v });
  return (
    <>
      <div className="grid-3">
        <Field label="Currency" hint="3-letter ISO code">
          <input list="currencies" value={value.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} required />
          <datalist id="currencies">{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Timezone">
          <select value={value.timezone} onChange={(e) => set('timezone', e.target.value)}>
            {[...new Set([value.timezone, ...zones()])].map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </Field>
        <Field label="Date format">
          <select value={value.dateFormat} onChange={(e) => set('dateFormat', e.target.value as DateFormat)}>
            {DATE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </Field>
      </div>
      {error?.length ? <div className="field-error">{error.join(' · ')}</div> : <div className="field-hint">Preview: {settingsPreview(value)}</div>}
    </>
  );
}

export function ModulePicker({ value, onChange, error }: { value: ModuleName[]; onChange: (m: ModuleName[]) => void; error?: string[] }) {
  return (
    <fieldset className="module-picker">
      <legend className="field-label">Modules</legend>
      {MODULES.map((m) => (
        <label key={m.key} className="check">
          <input type="checkbox" checked={value.includes(m.key)} onChange={(e) => onChange(e.target.checked ? [...value, m.key] : value.filter((x) => x !== m.key))} />
          <span><strong>{m.label}</strong> <span className="muted small">{m.help}</span></span>
        </label>
      ))}
      <span className="field-hint">Users, profiles and company settings are always included. Sales, purchase and accounts will appear here as the API adds them.</span>
      {error?.length ? <span className="field-error">{error[0]}</span> : null}
    </fieldset>
  );
}

export const moduleLabel = (m: ModuleName) => MODULES.find((x) => x.key === m)?.label ?? m;
