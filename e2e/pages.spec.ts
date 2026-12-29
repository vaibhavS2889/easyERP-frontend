import { expect, test } from '@playwright/test';
import { open, signIn, watchErrors } from './helpers';

// Every page in a role's menu must open without crashing.
const MUST_HAVE = ['/', '/stock', '/movements', '/products', '/warehouses', '/purchase', '/sales', '/profile'];

for (const who of ['admin', 'manager', 'employee'] as const) {
  test(`${who}: every menu page opens`, async ({ page }) => {
    const errors = watchErrors(page);
    await signIn(page, who);
    const menu = await page.locator('nav a[href^="#/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.slice(1)));
    const routes = [...new Set(menu)].filter((r) => !r.startsWith('/planned'));
    for (const r of MUST_HAVE) expect(routes, `menu of ${who}`).toContain(r);
    for (const route of routes) await open(page, route);
    expect(errors).toEqual([]);
  });
}

test('employee cannot open admin pages', async ({ page }) => {
  await signIn(page, 'employee');
  for (const route of ['/users', '/company']) {
    await page.goto(`./#${route}`);
    await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
  }
});

test('platform owner: companies page opens', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'owner');
  await expect(page).toHaveURL(/#\/companies/);
  await expect(page.getByRole('heading', { name: 'Companies' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('deactivated user is refused', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('easyerp:backend', JSON.stringify({ mode: 'demo' })));
  await page.goto('./');
  await page.getByLabel('Email').fill('inactive@easyerp.local');
  await page.getByLabel('Password').fill('Demo1234!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('.note.bad')).toBeVisible();
});

test('detail pages open: product, purchase order, sale order, invoice', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  for (const [list, pattern] of [['/products', /#\/products\/[^/?]+$/], ['/purchase', /#\/purchase\/[^/?]+$/], ['/sales', /#\/sales\/[^/?]+$/]] as const) {
    await open(page, list);
    await page.locator('tbody tr.clickable').first().click();
    await expect(page).toHaveURL(pattern);
    await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
  }
  const invoice = page.getByRole('link', { name: /invoice/i }).first();
  if (await invoice.count()) {
    await invoice.click();
    await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
