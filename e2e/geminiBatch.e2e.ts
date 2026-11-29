import { expect, test } from '@playwright/test';
import { loadSample, mockBuiltInEngines, openDrawer, trackErrors } from './helpers';

// A Gemini provider with a fake Google endpoint: counts requests and answers like the real API would.
test('a Gemini bulk translation sends plain strings in batches, not one request per string', async ({ page }) => {
  const errors = trackErrors(page);
  const batches: number[] = [];
  const singles: string[] = [];
  await mockBuiltInEngines(page);
  // The page is on another origin than Google, so the fake answers the CORS preflight and sends CORS headers too.
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
  await page.route('**/generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (route.request().method() !== 'POST') {
      await route.fulfill({ headers: cors, json: { models: [] } }); // the model list the settings screen asks for
      return;
    }
    const body = route.request().postDataJSON() as { contents: Array<{ parts: Array<{ text: string }> }> };
    const prompt = body.contents[0].parts[0].text;
    const at = prompt.indexOf('Input:');
    if (at >= 0) {
      const items = JSON.parse(prompt.slice(at + 6)) as Array<{ id: number; text: string }>;
      batches.push(items.length);
      const reply = items.map((it) => ({ id: it.id, text: `ترجمة ${it.text}` }));
      await route.fulfill({ headers: cors, json: { candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } } });
      return;
    }
    if (!prompt.includes('Translate the following Android strings.xml value')) {
      // Not a translation (the app's own model probes): answer and do not count it.
      await route.fulfill({ headers: cors, json: { candidates: [{ content: { parts: [{ text: 'OK' }] } }] } });
      return;
    }
    const source = prompt.slice(prompt.indexOf('Source string:') + 'Source string:'.length).trim();
    singles.push(source);
    await route.fulfill({ headers: cors, json: { candidates: [{ content: { parts: [{ text: `ترجمة ${source}` }] } }] } });
  });

  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('custom_translation_providers_v1', JSON.stringify([{ id: 'g1', name: 'Gemini Test', type: 'gemini', apiKey: 'AIza-e2e-fake-key', enabled: true }]));
    localStorage.setItem('active_translation_provider_id_v1', 'g1');
  });
  await page.reload();
  await loadSample(page);
  await openDrawer(page);
  await page.click('#drawer-update-source-btn');
  const plain = Array.from({ length: 60 }, (_, i) => `<string name="plain_${i}">Plain sentence number ${i} here</string>`).join('');
  const special = '<string name="with_arg">Hello %1$s today</string><string name="with_tag">Click <b>here</b> now</string>';
  await page.fill('#update-source-text', `<resources>${plain}${special}</resources>`);
  await page.click('#update-source-apply');

  await page.getByText(/تحديد غير المترجم/).first().click();
  await page.click('#stringlist-bulk-translate-btn');
  await page.click('#bulk-provider-start');

  await expect.poll(() => batches.length, { timeout: 30000 }).toBeGreaterThanOrEqual(3);
  await expect.poll(() => singles.length, { timeout: 30000 }).toBe(2); // only the two strings with syntax
  await page.waitForTimeout(1500);
  expect(batches).toEqual([25, 25, 10]);
  expect(singles.sort()).toEqual(['Click <b>here</b> now', 'Hello %1$s today'].sort());
  await expect(page.locator('body')).toContainText('62/62'); // every string ended up translated
  await page.screenshot({ path: '/tmp/shots/gemini-batch-demo.png' });
  console.log(`DEMO RESULT: 62 strings -> ${batches.length} batch requests (${batches.join('+')} strings) + ${singles.length} single requests = ${batches.length + singles.length} requests`);
  expect(errors.filter((e) => !/Failed to load resource|net::ERR/.test(e))).toEqual([]);
});
