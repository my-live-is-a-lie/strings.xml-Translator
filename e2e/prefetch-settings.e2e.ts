import { expect, test } from '@playwright/test';
import { openAppWithProvider, openDrawer, trackErrors } from './helpers';

test('batch translation settings: default on, 10, dropdown lists 5..25, survives reload', async ({ page }) => {
  const errors = trackErrors(page);
  await openAppWithProvider(page);
  await openDrawer(page);
  await page.click('#drawer-usage-icon-btn');

  const toggle = page.locator('#prefetch-toggle');
  const value = page.locator('#prefetch-count');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(value).toHaveValue('10');

  // the two rows sit between "Show usage line" and "View today's usage"
  const y = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
  expect(await y('#usage-show-line-toggle')).toBeLessThan(await y('#prefetch-toggle'));
  expect(await y('#prefetch-count')).toBeGreaterThan(await y('#prefetch-toggle'));

  const options = await value.locator('option').allTextContents();
  expect(options[0]).toBe('5');
  expect(options[options.length - 1]).toBe('25');
  expect(options.length).toBe(21);
  await value.selectOption('25');
  await expect(value).toHaveValue('25');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(value).toBeDisabled();

  await page.reload();
  await openDrawer(page);
  await page.click('#drawer-usage-icon-btn');
  await expect(page.locator('#prefetch-toggle')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#prefetch-count')).toHaveValue('25');
  expect(errors).toEqual([]);
});
