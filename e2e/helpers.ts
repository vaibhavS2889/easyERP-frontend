import { expect, type Page } from '@playwright/test';

export const ACCOUNTS = {
  owner: { email: 'owner@easyerp.local', password: 'Owner1234!' },
  admin: { email: 'admin@easyerp.local', password: 'ChangeMe123!' },
  manager: { email: 'manager@easyerp.local', password: 'Demo1234!' },
  employee: { email: 'employee@easyerp.local', password: 'Demo1234!' },
  inactive: { email: 'inactive@easyerp.local', password: 'Demo1234!' },
} as const;

/** Collects crashes so a test fails on any uncaught page error. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Opens the app on fresh demo data (each test gets its own browser storage). */
export async function signIn(page: Page, who: keyof typeof ACCOUNTS) {
  await page.addInitScript(() => localStorage.setItem('easyerp:backend', JSON.stringify({ mode: 'demo' })));
  await page.goto('./');
  await page.getByLabel('Email').fill(ACCOUNTS[who].email);
  await page.getByLabel('Password').fill(ACCOUNTS[who].password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeHidden();
}

/** Goes to a hash route and checks the page drew without the error screen. */
export async function open(page: Page, route: string) {
  await page.goto(`./#${route}`);
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
}
