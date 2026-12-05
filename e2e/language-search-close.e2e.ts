import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } });

async function startProject(page: Page) {
  const xml = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="a">Hello</string>\n</resources>`;
  await page.goto('/');
  await page.click('#header-right-drawer-btn');
  await page.click('#drawer-import-btn');
  await page.fill('#import-project-name', 'T');
  await page.getByRole('button', { name: /لصق نص XML|Paste XML/ }).click();
  await page.locator('textarea').last().fill(xml);
  await page.locator('select').first().selectOption('ar');
  await page.getByRole('button', { name: /بدء الترجمة|Start Translating/ }).click();
  await expect(page.locator('#editor-switch-lang-btn')).toBeVisible();
}

test('language dialog: search X clears then closes the search only, not the dialog', async ({ page }) => {
  await startProject(page);
  await page.locator('#editor-switch-lang-btn').tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('searchbox');
  await expect(dialog.locator('[data-locale="fr"]')).toHaveCSS('direction', 'ltr');
  await expect(dialog.getByRole('heading').first()).toHaveCSS('direction', 'rtl');
  await input.tap();
  await input.fill('fr');
  await dialog.getByRole('button', { name: /مسح النص|Clear search/ }).tap();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/search-focused.png` });
  await dialog.getByRole('button', { name: /إغلاق البحث|Close search/ }).tap();
  await expect(input).not.toBeFocused();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /إغلاق البحث|Close search/ })).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/search-closed-dialog-open.png` });
});

test('files button in the top bar has no down chevron', async ({ page }) => {
  await startProject(page);
  await expect(page.locator('#header-files-menu-btn, button:has(svg.lucide-folder-open)').first()).toBeVisible();
  await expect(page.locator('button:has(svg.lucide-folder-open) svg.lucide-chevron-down')).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/top-bar.png` });
});
