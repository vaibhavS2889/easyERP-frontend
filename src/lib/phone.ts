/**
 * Mobile numbers anywhere in the world, so SMS can be sent later. Uses libphonenumber's mobile
 * metadata: a number must be a valid mobile number for its country (landlines are refused).
 * Stored in international form with the country code, e.g. "+91 98765 43210" or "+44 7911 123456".
 */
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/mobile';

const MAIN: Record<string, CountryCode> = { 1: 'US', 7: 'RU', 39: 'IT', 44: 'GB', 47: 'NO', 61: 'AU', 212: 'MA', 262: 'RE', 290: 'SH', 358: 'FI', 590: 'GP', 599: 'CW' };

export const MOBILE_HINT = 'Enter a valid mobile number for the chosen country, e.g. +91 98765 43210';

/** The number in international form, or null when it isn't a valid mobile number. Without a + it is read as `country`. */
export function normalizeMobile(raw: string, country: CountryCode = 'IN'): string | null {
  const n = parsePhoneNumberFromString(raw.trim(), country);
  return n && n.isValid() ? n.formatInternational() : null;
}

/** A stored number split back into its country and the rest, for editing. */
export function splitMobile(stored: string | null | undefined, fallback: CountryCode = 'IN'): { country: CountryCode; national: string } {
  const n = stored ? parsePhoneNumberFromString(stored) : undefined;
  if (!n) return { country: fallback, national: stored ?? '' };
  // Codes shared by several countries (+44 with Guernsey, +1 with Canada…) show the main one.
  const country = MAIN[n.countryCallingCode] ?? n.country ?? fallback;
  return { country, national: n.formatNational() };
}

/** Every country with its calling code, by name; India first. */
export function countryOptions(): { code: CountryCode; label: string }[] {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* old browsers: codes only */ }
  const all = getCountries().map((code) => ({ code, name: names?.of(code) ?? code, dial: getCountryCallingCode(code) }));
  all.sort((a, b) => (a.code === 'IN' ? -1 : b.code === 'IN' ? 1 : a.name.localeCompare(b.name)));
  return all.map((c) => ({ code: c.code, label: `${c.name} (+${c.dial})` }));
}

export const dialCode = (c: CountryCode) => `+${getCountryCallingCode(c)}`;
export type { CountryCode };
