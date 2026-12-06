import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { startStaticServer } from '../support/static-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test.describe('iframe host fixture src validation', () => {
  let server;

  test.beforeAll(async () => {
    server = await startStaticServer(rootDir);
  });

  test.afterAll(async () => {
    await server?.close();
  });

  const hostPath = '/test/fixtures/iframe-host.html';

  function defaultSrc() {
    return `${server.baseUrl}/test/fixtures/runtime-harness.html`;
  }

  async function frameSrcFor(page, requested) {
    const query = requested === undefined ? '' : `?src=${encodeURIComponent(requested)}`;
    await page.goto(`${server.baseUrl}${hostPath}${query}`);
    return page.evaluate(() => document.getElementById('deck-frame').src);
  }

  test('uses the default harness when src is absent', async ({ page }) => {
    expect(await frameSrcFor(page)).toBe(defaultSrc());
  });

  test('accepts a relative same-origin src', async ({ page }) => {
    expect(await frameSrcFor(page, './bootstrap-harness.html'))
      .toBe(`${server.baseUrl}/test/fixtures/bootstrap-harness.html`);
  });

  test('accepts an absolute same-origin src', async ({ page }) => {
    const target = `${server.baseUrl}/test/fixtures/bootstrap-harness.html`;
    expect(await frameSrcFor(page, target)).toBe(target);
  });

  test('rejects a cross-origin src', async ({ page }) => {
    expect(await frameSrcFor(page, 'https://example.com/deck.html')).toBe(defaultSrc());
  });

  test('rejects a javascript: src', async ({ page }) => {
    let dialogOpened = false;
    page.on('dialog', async (dialog) => {
      dialogOpened = true;
      await dialog.dismiss();
    });
    expect(await frameSrcFor(page, 'javascript:alert(1)')).toBe(defaultSrc());
    expect(dialogOpened).toBe(false);
  });

  test('rejects a data: src', async ({ page }) => {
    expect(await frameSrcFor(page, 'data:text/html,<script>parent.x=1</script>'))
      .toBe(defaultSrc());
  });

  test('rejects a malformed src', async ({ page }) => {
    expect(await frameSrcFor(page, 'http://[')).toBe(defaultSrc());
  });
});
