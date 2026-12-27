import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * What a technician does from the first day: open an account, upload a plan, calculate,
 * save, sign out, come back, change it and compare. Runs against the whole application
 * (see "Whole application" in .github/workflows/ci.yml), without AI.
 */

const stamp = Date.now();
const account = {
  email: `tecnico-${stamp}@example.com`,
  username: `tecnico${stamp}`,
  secret: `Prueba-${stamp}!`,
};
const PLAN = fileURLToPath(new URL('./fixtures/casa.dxf', import.meta.url));
const PROJECT = `Casa de prueba ${stamp}`;

async function signIn(page: Page): Promise<void> {
  await page.getByLabel('Correo electrónico').fill(account.email);
  await page.locator('#password').fill(account.secret);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
}

const total = (page: Page) => page.getByText(/^[\d.,]+ k?VA$/).first().innerText();

test('from a plan to a saved, reopened and compared calculation', async ({ page }) => {
  test.setTimeout(180_000);
  const failures: string[] = [];
  page.on('pageerror', (error) => {
    console.error(error.stack);
    failures.push(error.message);
  });
  page.on('response', (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });

  await test.step('open an account', async () => {
    await page.goto('/register');
    await page.locator('#name').fill('Ana');
    await page.locator('#apellido').fill('Prueba');
    await page.locator('#username').fill(account.username);
    await page.locator('#email').fill(account.email);
    await page.locator('#password').fill(account.secret);
    await page.locator('button[type=submit]').click();
    await page.waitForURL('**/login**');
    await signIn(page);
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
  });

  await test.step('upload a plan and take its rooms to the calculator', async () => {
    await page.goto('/plans');
    await page.locator('input[type=file][accept*=".dxf"]').setInputFiles(PLAN);
    const calculate = page.getByRole('button', { name: 'Calcular con este plano' });
    await expect(calculate).toBeVisible({ timeout: 45_000 });
    await calculate.click();
    await expect(page.getByLabel('Nombre ambiente 5', { exact: true })).toBeVisible();
  });

  await test.step('calculate and save', async () => {
    await page.getByRole('button', { name: 'Calcular', exact: true }).click();
    await expect(page.getByText('Breaker principal').first()).toBeVisible();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByLabel('Nombre del proyecto').fill(PROJECT);
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  await test.step('sign out: the project asks for a session, and returns to it', async () => {
    await page.goto('/projects');
    await page.getByText(PROJECT).first().click();
    await page.waitForURL(/\/projects\/.+/);
    const address = page.url();
    await expect(page.getByText('Breaker principal').first()).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page.waitForURL('**/login**');
    await page.goto(address);
    await page.waitForURL('**/login**');
    await signIn(page);
    await page.waitForURL(address);
  });

  await test.step('download the report', async () => {
    const [report] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      page.getByRole('button', { name: 'Reporte PDF' }).click(),
    ]);
    expect(report.suggestedFilename()).toMatch(/\.pdf$/);
  });

  await test.step('change a room, save a second version and compare them', async () => {
    const before = await total(page);
    await page.getByRole('link', { name: 'Abrir en la Calculadora' }).click();
    await page.getByLabel('Área ambiente 1', { exact: true }).fill('90');
    await page.getByRole('button', { name: 'Calcular', exact: true }).click();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByLabel('Nota (opcional)').fill('Sala más grande');
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.goto('/projects');
    await page.getByText(PROJECT).first().click();
    await expect(page.getByText('Breaker principal').first()).toBeVisible();
    expect(await total(page)).not.toBe(before);
    await page.getByLabel('Versión para comparar').click();
    await page.getByRole('option').first().click();
    await expect(page.getByRole('columnheader', { name: 'v1' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'v2' })).toBeVisible();
  });

  expect(failures).toEqual([]);
});
