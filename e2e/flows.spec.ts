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
  await form.getByLabel('Warehouse').selectOption({ label: 'U1 · MAIN Main Warehouse' });
  await form.getByLabel('Quantity').fill('10');
  await form.getByLabel('Reference').fill('E2E-IN-1');
  await form.getByRole('button', { name: 'Record goods in' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('E2E-IN-1').first()).toBeVisible();

  await page.getByRole('button', { name: '+ New movement' }).click();
  form = page.locator('.modal').last();
  await form.getByRole('radio', { name: 'Goods out' }).click();
  await form.getByLabel('Product').selectOption({ label: 'WASH-M8 · Flat Washer M8' });
  await form.getByLabel('Warehouse').selectOption({ label: 'U1 · MAIN Main Warehouse' });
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

test('scrap report flags a material gap, and closing it needs a reason', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/production?tab=scrap');
  const row = page.locator('tbody tr', { hasText: 'WO-0006' });
  await expect(row.getByText('Over the limit')).toBeVisible();
  await row.getByRole('link', { name: 'WO-0006' }).click();
  await expect(page.getByText('Material balance', { exact: true })).toBeVisible();
  await page.locator('.next-step').getByRole('button', { name: 'Close' }).click();
  const form = page.locator('.modal').last();
  await expect(form.getByText('isn’t accounted for')).toBeVisible();
  await form.getByLabel('Why?').fill('Offcuts sold before weighing');
  await form.locator('button.btn.primary', { hasText: 'Close' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('Closed with 1 kg (6%) of material unaccounted for')).toBeVisible();
  expect(errors).toEqual([]);
});

test('send stock to another unit by challan and receive it there', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'manager');
  await open(page, '/stock?tab=units');
  await expect(page.locator('thead').getByText('U2', { exact: true })).toBeVisible();
  await open(page, '/transfers?new=1');
  const form = page.locator('.modal').last();
  await form.getByLabel('From *').selectOption({ label: 'U1 · MAIN Main Warehouse' });
  await form.getByLabel('To (another unit) *').selectOption({ label: 'U2 · U2-STORE Unit 2 store' });
  await form.getByLabel('Item 1').selectOption({ label: 'BOLT-M8 · Hex Bolt M8 x 40mm' });
  await form.getByLabel('Quantity 1').fill('10');
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/#\/transfers\/[^/?]+$/);
  await expect(page.getByText('In transit').first()).toBeVisible();
  await page.locator('.next-step').getByRole('button', { name: 'Receive' }).click();
  const rec = page.locator('.modal').last();
  await rec.getByRole('button', { name: 'Confirm receipt' }).click();
  await expect(rec).toBeHidden();
  await expect(page.getByText('Received', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('an invoice shows up in the Tally export and downloads as a Tally file', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/sales');
  await page.getByRole('cell', { name: 'Kumar Builders' }).first().click();
  await expect(page).toHaveURL(/#\/sales\/[^/?]+$/);
  await page.getByRole('button', { name: 'Deliver goods' }).first().click();
  await page.locator('.modal').last().getByRole('button', { name: 'Deliver from stock' }).click();
  await page.getByRole('button', { name: 'Raise invoice' }).first().click();
  await page.locator('.modal').last().getByRole('button', { name: 'Raise invoice' }).click();
  await expect(page.getByText('INV-0001').first()).toBeVisible();

  await page.getByRole('link', { name: 'Tally export' }).click();
  await expect(page.getByRole('heading', { name: 'Tally export' })).toBeVisible();
  const row = page.locator('tr', { hasText: 'INV-0001' });
  await expect(row).toContainText('Kumar Builders');
  await expect(row).toContainText('Output CGST');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download for Tally' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^demo-tally-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.xml$/);
  const xml = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  expect(xml).toContain('<TALLYREQUEST>Import Data</TALLYREQUEST>');
  expect(xml).toContain('<VOUCHERNUMBER>INV-0001</VOUCHERNUMBER>');
  // The file must parse as XML, or Tally refuses all of it.
  expect(await page.evaluate((x) => new DOMParser().parseFromString(x, 'application/xml').getElementsByTagName('parsererror').length, xml)).toBe(0);
  expect(errors).toEqual([]);
});

test('only managers and admins see the Tally export', async ({ page }) => {
  await signIn(page, 'employee');
  await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tally export' })).toHaveCount(0);
});

test('Tally ledger names saved by an admin are used by a manager too', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/accounts/tally');
  const card = page.locator('.card', { hasText: 'Tally ledger names' });
  await card.getByRole('button', { name: 'Change' }).click();
  await card.getByLabel('Bank (receipts and payments) *').fill('HDFC Bank');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('HDFC Bank');
  await expect(card).toContainText('Saved for everyone in the company');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Email').fill('manager@easyerp.local');
  await page.getByLabel('Password').fill('Demo1234!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await open(page, '/accounts/tally');
  await expect(page.locator('.card', { hasText: 'Tally ledger names' })).toContainText('HDFC Bank');
  expect(errors).toEqual([]);
});

test('import items from the client’s own Excel, then the same file again changes nothing', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/import');
  await page.getByLabel('Excel (.xlsx) or CSV file').setInputFiles('e2e/fixtures/item-master.xlsx');
  // The "Item Master" sheet and its header row (under a title) are found without asking.
  await expect(page.getByRole('combobox', { name: 'Sheet', exact: true })).toHaveValue('1');
  await expect(page.getByRole('combobox', { name: 'Item code (SKU) *' })).toHaveValue('1');
  const stats = page.locator('.stats');
  await expect(stats).toContainText('New2');
  await expect(stats).toContainText('Problems1');
  await expect(page.getByText('Cost price "abc" isn\'t a number')).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(page.getByText('2 saved · 1 not saved')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the rows not saved' }).click();
  expect((await download).suggestedFilename()).toBe('item-master-problems.csv');
  await page.getByRole('button', { name: 'Compare this file again' }).click();
  await expect(stats).toContainText('No change2');
  await expect(page.getByRole('button', { name: 'Nothing to import' })).toBeDisabled();
  await open(page, '/products');
  await expect(page.getByText('XL-BRK-01')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an assembly shows its tree, makes work orders for its in-house parts, and can be revised', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, 'admin');
  await open(page, '/production?tab=boms');
  await page.getByRole('cell', { name: /BRKT-ASSY/ }).click();
  const view = page.locator('.modal').last();
  await expect(view).toContainText('2 levels');
  await view.getByLabel('For how many pieces').fill('10');
  // 10 assemblies: 20 gussets of 0.18 kg CRCA each = 3.6 kg, 40 bolts.
  await expect(view.getByRole('row', { name: /CRCA-1.6/ }).first()).toContainText('3.6');
  await expect(view.getByRole('row', { name: /^BOLT-M8/ }).last()).toContainText('40');
  await view.getByRole('button', { name: 'Revise' }).click();
  const form = page.locator('.modal').last();
  await form.getByLabel('What changes in this revision *').fill('Drawing rev 2: 6 bolts');
  await form.getByLabel('Quantity 3').fill('6');
  await form.getByRole('button', { name: 'Make Rev B current' }).click();
  await expect(page.getByRole('row', { name: /BRKT-ASSY/ })).toContainText('Rev B');
  await expect(page.getByRole('row', { name: /BRKT-ASSY/ })).toContainText('6 pcs BOLT-M8');

  await open(page, '/production?new=1');
  const wo = page.locator('.modal').last();
  await wo.getByLabel('Part to make *').selectOption({ label: 'BRKT-ASSY · Bracket assembly LH' });
  await wo.getByLabel('Quantity (pcs) *').fill('50');
  await wo.getByRole('button', { name: 'Create draft' }).click();
  const parts = page.locator('.card', { hasText: 'Parts made in-house' });
  await expect(parts.getByRole('row', { name: /GUSSET-IN-R/ })).toContainText('100');
  // The demo has 50 stays in stock already, so only the gussets are to make.
  await expect(parts.getByRole('row', { name: /STAY-MTG/ })).toContainText('✓');
  await parts.getByRole('button', { name: 'Make a work order for these' }).click();
  await expect(parts).toContainText('Work orders for these parts');
  await expect(parts.getByRole('link', { name: /^WO-/ })).toHaveCount(1);
  await expect(parts.getByRole('row', { name: /GUSSET-IN-R/ })).toContainText('✓');
  await parts.getByRole('link', { name: /^WO-/ }).click();
  await expect(page.locator('.kv-grid').first()).toContainText('Makes parts for');
  await expect(parts.getByRole('button', { name: /Make .* for these/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
