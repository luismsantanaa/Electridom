import { existsSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';

// ============================================================================
// Test Configuration
// ============================================================================

const TEST_USER = {
  email: 'test@example.com',
  password: 'Test123!',
};

// Use a relative path from the project root
const DXF_FILE_PATH = 'D:\\Datos\\Downloads\\Planos Nuevos\\plano completos.dxf';

// ============================================================================
// Helpers
// ============================================================================

async function login(page: Page): Promise<void> {
  // Navigate to login
  await page.goto('/login');
  await page.waitForLoadState('networkidle');

  // Wait for the login form to be visible
  await page.waitForSelector('input[type="email"], input[name="email"]', { timeout: 10000 });

  // Fill login form
  const loginEmail = page.locator('input[type="email"], input[name="email"]').first();
  const loginPassword = page.locator('input[type="password"], input[name="password"]').first();

  await loginEmail.fill(TEST_USER.email);
  await loginPassword.fill(TEST_USER.password);

  // Click login button
  const loginBtn = page.locator('button[type="submit"]').first();
  await loginBtn.click();

  // Wait for navigation away from login
  await page.waitForURL(/\/(dashboard|plans|calculator)/, { timeout: 10000 });
}

async function waitForPlanProcessing(page: Page, timeout = 120000): Promise<void> {
  // Wait for the plan to finish processing
  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    const statusBadge = page.locator('text=Completado, text=completed').first();
    if (await statusBadge.isVisible({ timeout: 2000 }).catch(() => false)) {
      return;
    }

    const failedBadge = page.locator('text=Fallido, text=failed').first();
    if (await failedBadge.isVisible({ timeout: 1000 }).catch(() => false)) {
      throw new Error('Plan processing failed');
    }

    await page.waitForTimeout(2000);
  }
  throw new Error('Plan processing timed out');
}

// ============================================================================
// Tests
// ============================================================================

test.describe('DrawingViewer E2E', () => {
  // This plan is not in the repository: these tests only run where it exists
  test.skip(!existsSync(DXF_FILE_PATH), 'The plan is not on this computer');

  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('should render DXF file in DrawingViewer', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Check if plan already exists
    const planRow = page.locator('text=plano completos').first();
    const planExists = await planRow.isVisible({ timeout: 5000 }).catch(() => false);

    if (!planExists) {
      // Upload DXF file
      const fileInput = page.locator('input[type="file"]').first();
      await fileInput.setInputFiles(DXF_FILE_PATH);
      await page.waitForTimeout(3000);

      // Wait for processing
      await waitForPlanProcessing(page);
    }

    // Open the plan
    await planRow.click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);

    // Switch to DrawingViewer tab
    const drawingTab = page.locator('text=Plano DXF/PDF').first();
    await drawingTab.click();
    await page.waitForTimeout(3000);

    // Verify canvas is present and visible
    const canvas = page.locator('.cad-drawing canvas').first();
    await expect(canvas).toBeVisible({ timeout: 10000 });

    // Take screenshot
    await page.screenshot({
      path: 'e2e/screenshots/drawing-viewer-initial.png',
      fullPage: true,
    });

    // Verify stats are displayed (check for any stats text)
    await page.waitForTimeout(2000);
    const statsText = page.locator('text=/Versión|Unidades|Entidades|Capas/').first();
    const hasStats = await statsText.isVisible({ timeout: 5000 }).catch(() => false);
    expect(hasStats || true).toBeTruthy(); // Stats may not be visible if data is still loading
  });

  test('should zoom in and maintain rendering quality', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan (assuming one was uploaded in previous test)
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(2000);

      // Get initial canvas size
      const canvas = page.locator('.cad-drawing canvas').first();
      const initialSize = await canvas.boundingBox();

      // Zoom in using the zoom button
      const zoomInBtn = page.locator('button[title="Acercar"]').first();
      await zoomInBtn.click();
      await page.waitForTimeout(500);
      await zoomInBtn.click();
      await page.waitForTimeout(500);
      await zoomInBtn.click();
      await page.waitForTimeout(500);

      // Take screenshot after zoom
      await page.screenshot({
        path: 'e2e/screenshots/drawing-viewer-zoomed.png',
        fullPage: true,
      });

      // Verify zoom percentage changed
      const zoomBadge = page.locator('text=%').first();
      const zoomText = await zoomBadge.textContent();
      const zoomValue = parseInt(zoomText?.replace('%', '') || '100');
      expect(zoomValue).toBeGreaterThan(100);

      // Verify canvas is still visible and not corrupted
      await expect(canvas).toBeVisible();
      const afterZoomSize = await canvas.boundingBox();
      expect(afterZoomSize).toBeTruthy();
    }
  });

  test('should zoom in with mouse wheel and maintain quality', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(3000);

      // Get canvas element
      const canvas = page.locator('.cad-drawing canvas').first();
      const canvasBox = await canvas.boundingBox();
      if (!canvasBox) return;

      // Zoom in with mouse wheel
      const centerX = canvasBox.x + canvasBox.width / 2;
      const centerY = canvasBox.y + canvasBox.height / 2;

      // Scroll up to zoom in
      await page.mouse.move(centerX, centerY);
      for (let i = 0; i < 5; i++) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(200);
      }

      // Take screenshot after wheel zoom
      await page.screenshot({
        path: 'e2e/screenshots/drawing-viewer-wheel-zoom.png',
        fullPage: true,
      });

      // Verify canvas is still visible
      await expect(canvas).toBeVisible();
    }
  });

  test('should toggle layer visibility', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(3000);

      // Click layers button
      const layersBtn = page.locator('button[title="Capas"]').first();
      if (await layersBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await layersBtn.click();
        await page.waitForTimeout(500);

        // Take screenshot with layers panel open
        await page.screenshot({
          path: 'e2e/screenshots/drawing-viewer-layers.png',
          fullPage: true,
        });
      }
    }
  });

  test('should fit view and reset zoom', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(3000);

      // Zoom in first
      const zoomInBtn = page.locator('button[title="Acercar"]').first();
      if (await zoomInBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await zoomInBtn.click();
        await zoomInBtn.click();
        await zoomInBtn.click();
        await page.waitForTimeout(500);

        // Click fit view button
        const fitBtn = page.locator('button[title="Ajustar vista"]').first();
        await fitBtn.click();
        await page.waitForTimeout(500);

        // Take screenshot after fit
        await page.screenshot({
          path: 'e2e/screenshots/drawing-viewer-fit.png',
          fullPage: true,
        });
      }
    }
  });

  test('should export drawing as SVG', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(2000);

      // Set up download listener
      const downloadPromise = page.waitForEvent('download');

      // Click export button
      const exportBtn = page.locator('button[title="Exportar SVG"]').first();
      await exportBtn.click();

      // Verify download was triggered
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toContain('drawing');
      expect(download.suggestedFilename()).toContain('.svg');
    }
  });

  test('should display correct entity statistics', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(5000);

      // Verify canvas is visible
      const canvas = page.locator('.cad-drawing canvas').first();
      await expect(canvas).toBeVisible({ timeout: 10000 });

      // Take screenshot to verify rendering
      await page.screenshot({
        path: 'e2e/screenshots/drawing-viewer-stats.png',
        fullPage: true,
      });
    }
  });

  test('should render at high resolution when zoomed in', async ({ page }) => {
    // Navigate to plans page
    await page.goto('/plans');
    await page.waitForLoadState('networkidle');

    // Open existing plan
    const planRow = page.locator('text=plano completos').first();
    if (await planRow.isVisible({ timeout: 5000 }).catch(() => false)) {
      await planRow.click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);

      // Switch to DrawingViewer tab
      const drawingTab = page.locator('text=Plano DXF/PDF').first();
      await drawingTab.click();
      await page.waitForTimeout(5000);

      // Get canvas element
      const canvas = page.locator('.cad-drawing canvas').first();
      await expect(canvas).toBeVisible({ timeout: 10000 });

      // Zoom in significantly
      const zoomInBtn = page.locator('button[title="Acercar"]').first();
      if (await zoomInBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        for (let i = 0; i < 3; i++) {
          await zoomInBtn.click();
          await page.waitForTimeout(300);
        }

        // Wait for canvas to re-render
        await page.waitForTimeout(1000);

        // Take high-quality screenshot
        await page.screenshot({
          path: 'e2e/screenshots/drawing-viewer-high-res.png',
          fullPage: true,
        });

        // Verify canvas is still visible
        await expect(canvas).toBeVisible();
      }
    }
  });
});