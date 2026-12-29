import { expect, test } from '@playwright/test';
import { open, signIn, watchErrors } from './helpers';

// The everyday flows of the old modules, done the way a user does them.

test('create a product, then open it', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/products');
  await page.getByRole('button', { name: '+ New product' }).click();
  const form = page.locator('.modal').last();
  await form.getByLabel('SKU').fill('E2E-BOLT');
  await form.getByLabel('Unit').fill('pcs');
  await form.getByLabel('Name').fill('Test bolt M10');
  await form.getByRole('button', { name: 'Create product' }).click();
  await expect(form).toBeHidden();
  await page.getByText('E2E-BOLT').first().click();
  await expect(page).toHaveURL(/#\/products\/[^/?]+$/);
  await expect(page.getByText('Test bolt M10').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('goods in is recorded and goods out cannot exceed stock', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'employee');
  await open(page, '/movements');

  await page.getByRole('button', { name: '+ New movement' }).click();
  let form = page.locator('.modal').last();
  await form.getByRole('radio', { name: 'Goods in' }).click();
  await form.getByLabel('Product').selectOption({ label: 'WASH-M8 · Flat Washer M8' });
  await form.getByLabel('Warehouse').selectOption({ label: 'MAIN · Main Warehouse' });
  await form.getByLabel('Quantity').fill('10');
  await form.getByLabel('Reference').fill('E2E-IN-1');
  await form.getByRole('button', { name: 'Record goods in' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('E2E-IN-1').first()).toBeVisible();

  await page.getByRole('button', { name: '+ New movement' }).click();
  form = page.locator('.modal').last();
  await form.getByRole('radio', { name: 'Goods out' }).click();
  await form.getByLabel('Product').selectOption({ label: 'WASH-M8 · Flat Washer M8' });
  await form.getByLabel('Warehouse').selectOption({ label: 'MAIN · Main Warehouse' });
  await form.getByLabel('Quantity').fill('99999999');
  await form.getByRole('button', { name: /Record goods out/ }).click();
  await expect(form.locator('.note.bad')).toBeVisible();
  expect(errors).toEqual([]);
});

test('create a sales quote and open it (no blank page)', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/sales');
  await page.getByRole('button', { name: '+ New quote' }).click();
  const form = page.locator('.modal').last();
  await form.getByLabel('Customer').selectOption({ label: 'Green Homes LLP' });
  const line = form.locator('table tbody tr').first();
  await line.locator('select').first().selectOption({ label: 'WASH-M8 · Flat Washer M8' });
  await line.locator('input[type=number]').first().fill('5');
  await form.getByRole('button', { name: 'Save quote' }).click();
  await expect(page).toHaveURL(/#\/sales\/[^/?]+$/);
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
  await expect(page.getByText('Green Homes LLP').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('create a purchase order and open it', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/purchase');
  await page.getByRole('button', { name: '+ New purchase order' }).click();
  const form = page.locator('.modal').last();
  await form.locator('select').first().selectOption({ index: 1 });
  const line = form.locator('table tbody tr').first();
  await line.locator('select').first().selectOption({ label: 'WASH-M8 · Flat Washer M8' });
  await line.locator('input[type=number]').first().fill('20');
  await form.getByRole('button', { name: /^Save/ }).click();
  await expect(page).toHaveURL(/#\/purchase\/[^/?]+$/);
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(0);
  expect(errors).toEqual([]);
});
