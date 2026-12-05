import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test } from '@playwright/test';
import { sendCommand } from '../support/iframe-sync-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(__dirname, '../fixtures/runtime-harness.html');
const fixtureUrl = pathToFileURL(fixturePath);

async function configureHarness(page, config) {
  await page.addInitScript((value) => {
    window.__syncHarnessConfig = value;
  }, config);
}

async function latestDeckConfig(page) {
  return page.evaluate(() => {
    const configs = window.Reveal.__debug.configured;
    return configs[configs.length - 1];
  });
}

async function waitForStudentRole(page) {
  await page.waitForFunction(
    () => window.RevealIframeSyncAPI.getStatus().role === 'student',
    undefined,
    { polling: 50 },
  );
}

async function waitForStudentBoundary(page, h) {
  await page.waitForFunction(
    ({ boundaryH }) => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.studentBoundary?.h === boundaryH;
    },
    { boundaryH: h },
    { polling: 50 },
  );
}

test('student pause lock keeps the deck paused, hides storyboard, and blocks local unpause', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
    window.dispatchEvent(new CustomEvent('reveal-storyboard-set', {
      detail: { open: true },
    }));
  });

  await expect(page.locator('body')).toHaveClass(/storyboard-open/);

  await sendCommand(page, 'pause');

  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeVisible();
  await expect(page.locator('body')).not.toHaveClass(/storyboard-open/);

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(true);
  expect(status.role).toBe('student');

  await page.evaluate(() => {
    window.Reveal.togglePause(false);
  });

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().paused === true);

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(true);

  await sendCommand(page, 'resume');

  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeHidden();

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(false);
});

test('student mirrors paused state from a relayed instructor setState payload', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 0, indexv: 0, indexf: -1, paused: true },
  });

  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeVisible();
  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(true);

  await page.evaluate(() => {
    window.Reveal.togglePause(false);
  });

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().paused === true);

  await sendCommand(page, 'setState', {
    state: { indexh: 0, indexv: 0, indexf: -1, paused: false },
  });

  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeHidden();
  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(false);
});

test('student role suppresses native Reveal pause UI affordances', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    const nativeOverlay = document.createElement('div');
    nativeOverlay.className = 'pause-overlay';
    nativeOverlay.textContent = 'Native pause overlay';
    document.body.appendChild(nativeOverlay);

    const nativeButton = document.createElement('button');
    nativeButton.className = 'resume-button';
    nativeButton.textContent = 'Resume presentation';
    document.body.appendChild(nativeButton);

    window.RevealIframeSyncAPI.setRole('student');
  });

  await expect(page.locator('.pause-overlay')).toBeHidden();
  await expect(page.locator('.resume-button')).toBeHidden();

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
  });

  await expect(page.locator('.pause-overlay')).toBeVisible();
  await expect(page.locator('.resume-button')).toBeVisible();
});

test('student follow-instructor mode auto-captures boundary from synced state after clearBoundary', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.releasedRegion).toEqual({ startH: 1, endH: 1 });
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoForward).toBe(false);
  expect(status.navigation.canGoRight).toBe(false);
  expect(status.navigation.canGoDown).toBe(false);
});

test('student follow-instructor mode keeps pulling forward on subsequent synced state updates', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.studentBoundary?.h === 2
      && status.releasedRegion?.startH === 2
      && status.releasedRegion?.endH === 2;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.releasedRegion).toEqual({ startH: 2, endH: 2 });
  expect(status.navigation.maxIndices).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.canGoRight).toBe(false);
});

test('student follow-instructor mode keeps pulling on next and prev commands after moving backward', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 0, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 0
      && status.indices.v === 0
      && status.studentBoundary?.h === 0;
  });

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'prev');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 0
      && status.indices.v === 0
      && status.studentBoundary?.h === 0;
  });

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
});

test('relative-only next commands seed instructor sync state for later stack-preserving follow mode', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1
      && status.studentBoundary?.h === 1;
  });

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
});

test('student stays on the top stack slide when instructor next moves deeper within the same stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoDown).toBe(true);
});

test('student stays on a lower stack child when instructor next advances the top stack slide', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(
    () => window.RevealIframeSyncAPI.getStatus().studentBoundary === null,
    undefined,
    { polling: 50 },
  );

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === -1
        && status.studentBoundary?.h === 1;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1
        && status.studentBoundary?.h === 1;
    },
    undefined,
    { polling: 50 },
  );

  await sendCommand(page, 'next');

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1
        && status.studentBoundary?.h === 1;
    },
    undefined,
    { polling: 50 },
  );

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
});

test('student stays on the top stack slide when instructor slide moves deeper within the same stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'slide', {
    h: 1,
    v: 1,
    f: -1,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoDown).toBe(true);
});

test('student local divergence inside a stack does not break subsequent instructor next pull-along', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.studentBoundary?.h === 1;
  });

  await page.evaluate(() => {
    window.Reveal.up();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'next');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.studentBoundary?.h === 2;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 2, v: 0, f: -1 });
});

test('student local divergence inside a stack does not break subsequent instructor slide pull-along', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.studentBoundary?.h === 1;
  });

  await page.evaluate(() => {
    window.Reveal.up();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'slide', {
    h: 2,
    v: 0,
    f: -1,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.studentBoundary?.h === 2;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 2, v: 0, f: -1 });
});

test('instructor slide updates on the top stack slide do not pull a down-stack student back up', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'slide', {
    h: 1,
    v: 0,
    f: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.studentBoundary?.h === 1;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
});

test('follow mode with studentCanNavigateForward enabled does not exact-lock the top boundary slide', async ({ page }) => {
  await configureHarness(page, {
    revealOptions: {
      iframeSync: {
        studentCanNavigateForward: true,
      },
    },
  });

  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1
      && status.navigation.canGoForward === false
      && status.navigation.canGoDown === true;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoDown === true;
  });
});

test('next and PageDown still advance horizontally for students when canGoRight is true but canGoForward is false', async ({ page }) => {
  await configureHarness(page, {
    revealOptions: {
      iframeSync: {
        studentCanNavigateForward: true,
      },
    },
  });

  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.navigation.canGoRight === true
      && status.navigation.canGoForward === false;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.navigation.canGoRight === true
      && status.navigation.canGoForward === false;
  });

  await page.keyboard.press('PageDown');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });
});

test('student follow-instructor mode exact-locks flat boundary slides before and after the first fragment', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.navigation.canGoForward === false;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.canGoForward).toBe(false);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoForward === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: 0 });
  expect(status.navigation.canGoForward).toBe(false);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoForward === false;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.prev();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.navigation.canGoForward === true;
  });

  await page.evaluate(() => {
    window.Reveal.right();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoForward === false;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 2 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 2
      && status.navigation.canGoForward === false;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 2;
  });
});

test('student can rewind off a flat boundary slide and return to the instructor revealed fragment', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false;
  });

  await page.evaluate(() => {
    window.Reveal.prev();
    window.Reveal.prev();
    window.Reveal.prev();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.navigation.canGoForward === true;
  });

  await page.evaluate(() => {
    window.Reveal.next();
    window.Reveal.next();
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false;
  });
});

test('student keeps local stack position when instructor moves within the same released stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(
    () => window.RevealIframeSyncAPI.getStatus().studentBoundary === null,
    undefined,
    { polling: 50 },
  );

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1
        && status.studentBoundary?.h === 1;
    },
    undefined,
    { polling: 50 },
  );

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1
        && status.studentBoundary?.h === 1;
    },
    undefined,
    { polling: 50 },
  );

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoUp).toBe(true);
  expect(status.navigation.canGoForward).toBe(false);
});

test('student stays on the top child when instructor moves deeper within the same released stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.studentBoundary?.h === 1;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  expect(status.navigation.canGoDown).toBe(true);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });
});

test('student keeps local lower stack child when instructor moves down and back up within the same released stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.navigation.canGoUp === true
      && status.navigation.canGoForward === false;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 1, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1;
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.navigation.canGoUp === true
      && status.navigation.canGoForward === false;
  });
});

test('top-slide sync does not clear suppressed future fragments while student remains on a lower stack child', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    const extra = document.createElement('p');
    extra.className = 'fragment';
    extra.textContent = 'Hidden future fragment';
    topSlide.appendChild(extra);
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  let suppressed = await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    return Array.from(topSlide.querySelectorAll('.fragment')).map((fragment) => fragment.classList.contains('syncdeck-suppressed-future'));
  });
  expect(suppressed).toEqual([false, true]);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  suppressed = await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    return Array.from(topSlide.querySelectorAll('.fragment')).map((fragment) => fragment.classList.contains('syncdeck-suppressed-future'));
  });
  expect(suppressed).toEqual([false, true]);

  await page.evaluate(() => {
    window.Reveal.up();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  suppressed = await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    return Array.from(topSlide.querySelectorAll('.fragment')).map((fragment) => fragment.classList.contains('syncdeck-suppressed-future'));
  });
  expect(suppressed).toEqual([false, false]);
});

test('setting a boundary ahead updates the release without pulling the student forward', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.studentBoundary?.h === 2
      && status.indices.h === 0
      && status.indices.v === 0;
  });
});

test('explicit horizontal release ranges reveal all fragments on flat slides inside the range', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 3, v: 0, f: -1 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 3);

  await page.evaluate(() => {
    window.Reveal.slide(2, 0, -1);
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 2
        && status.indices.v === 0
        && status.indices.f === 2
        && status.navigation.canGoForward === true;
    },
    undefined,
    { polling: 50 },
  );

  const fragmentState = await page.evaluate(() => {
    const slide = document.querySelector('.reveal .slides > section:nth-of-type(3)');
    const fragments = Array.from(slide.querySelectorAll('.fragment'));
    return {
      visibleCount: fragments.filter((fragment) => fragment.classList.contains('visible')).length,
      suppressedCount: fragments.filter((fragment) => fragment.classList.contains('syncdeck-suppressed-future')).length,
    };
  });

  expect(fragmentState).toEqual({ visibleCount: 3, suppressedCount: 0 });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 3
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await page.evaluate(() => {
    window.Reveal.prev();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 2;
  });
});

test('student can rewind off an explicit-boundary flat slide and return to the latest instructor fragment', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: -1 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 2);

  await page.evaluate(() => {
    window.Reveal.slide(2, 0, -1);
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.navigation.current.h === 2
        && status.navigation.current.v === 0
        && status.navigation.current.f === -1;
    },
    undefined,
    { polling: 50 },
  );

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 1 },
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 2
        && status.indices.v === 0
        && status.indices.f === 1
        && status.navigation.canGoForward === false;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.prev();
    window.Reveal.prev();
    window.Reveal.prev();
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.navigation.current.h === 1
        && status.navigation.current.v === 1
        && status.navigation.current.f === -1
        && status.navigation.canGoForward === true;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.next();
    window.Reveal.next();
    window.Reveal.next();
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 2
        && status.indices.v === 0
        && status.indices.f === 1
        && status.navigation.canGoForward === false;
    },
    undefined,
    { polling: 50 },
  );
});

test('student direct API bypass snaps back to explicit boundary and exact pullback lock', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 1);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.slide(3, 0, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });

  await page.evaluate(() => {
    window.Reveal.slide(1, 1, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 1, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
});

test('same-h top-slide fragment pullback exact-locks fragments and clears on boundary replacement', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, 0);
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === -1;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoForward).toBe(false);
  expect(status.navigation.canGoDown).toBe(true);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.navigation.canGoForward === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoForward).toBe(false);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.studentBoundary?.h === 2
      && status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.canGoForward).toBe(true);
});

test('explicit boundary exact-locks a flat slide to the instructor fragment position', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2 && status.indices.v === 0 && status.indices.f === -1;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 2, v: 0, f: -1 });
  expect(status.navigation.canGoForward).toBe(false);
  expect(status.navigation.canGoRight).toBe(false);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1
      && status.navigation.canGoForward === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: -1 });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2 && status.indices.v === 0 && status.indices.f === 0;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: 0 });
  expect(status.navigation.canGoForward).toBe(false);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoForward === false;
  });
});

test('same-h boundary reset leaves released stack children locally navigable', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === -1;
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 1, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoDown).toBe(false);
  expect(status.navigation.canGoForward).toBe(false);

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.navigation.canGoDown === false
      && status.navigation.canGoForward === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoDown).toBe(false);
  expect(status.navigation.canGoForward).toBe(false);
});

test('student descending into a lower stack child sees all fragments on that child', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    const lowerChild = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(2)');
    for (const label of ['Lower fragment A', 'Lower fragment B']) {
      const fragment = document.createElement('p');
      fragment.className = 'fragment';
      fragment.textContent = label;
      lowerChild.appendChild(fragment);
    }

    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === 1;
  });

  const lowerChildState = await page.evaluate(() => {
    const lowerChild = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(2)');
    const fragments = Array.from(lowerChild.querySelectorAll('.fragment'));
    return {
      visibleCount: fragments.filter((fragment) => fragment.classList.contains('visible')).length,
      suppressedCount: fragments.filter((fragment) => fragment.classList.contains('syncdeck-suppressed-future')).length,
      labels: fragments.map((fragment) => fragment.textContent?.trim() || ''),
    };
  });

  expect(lowerChildState.labels).toEqual(['Lower fragment A', 'Lower fragment B']);
  expect(lowerChildState.visibleCount).toBe(2);
  expect(lowerChildState.suppressedCount).toBe(0);
});

test('no-back mode treats the boundary as both min and max and snaps back to the last allowed position', async ({ page }) => {
  await configureHarness(page, {
    revealOptions: {
      iframeSync: {
        studentCanNavigateBack: false,
      },
    },
  });

  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().indices.h === 1);

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.capabilities.canNavigateBack).toBe(false);
  expect(status.navigation.minIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.maxIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoLeft).toBe(false);
  expect(status.navigation.canGoBack).toBe(false);
  expect(status.navigation.canGoDown).toBe(true);

  await page.evaluate(() => {
    window.Reveal.slide(1, 1, -1);
  });

  await page.waitForFunction(() => {
    const next = window.RevealIframeSyncAPI.getStatus();
    return next.indices.h === 1 && next.indices.v === 1;
  });

  await page.evaluate(() => {
    window.Reveal.slide(0, 0, -1);
  });

  await page.waitForFunction(() => {
    const next = window.RevealIframeSyncAPI.getStatus();
    return next.indices.h === 1 && next.indices.v === 1;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.minIndices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.navigation.canGoUp).toBe(false);
  expect(status.navigation.canGoLeft).toBe(false);
});

test('no-back mode blocks same-h fragment rewind and vertical up from the last allowed position', async ({ page }) => {
  await configureHarness(page, {
    revealOptions: {
      iframeSync: {
        studentCanNavigateBack: false,
      },
    },
  });

  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
  });

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  expect(status.navigation.canGoBack).toBe(false);
  expect(status.navigation.canGoUp).toBe(false);

  await page.evaluate(() => {
    window.Reveal.prev();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoBack === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  expect(status.navigation.canGoBack).toBe(false);
  expect(status.navigation.canGoLeft).toBe(false);

  await page.keyboard.press('ArrowLeft');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoLeft === false
      && status.navigation.canGoBack === false;
  });

  await page.evaluate(() => {
    window.Reveal.next();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1 && status.indices.f === -1;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoUp).toBe(false);
  expect(status.navigation.canGoBack).toBe(false);

  await page.evaluate(() => {
    window.Reveal.prev();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.navigation.canGoUp === false
      && status.navigation.canGoBack === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoUp).toBe(false);
  expect(status.navigation.canGoBack).toBe(false);
});

test('student keyboard handling enables only allowed directions and blocks overview keys', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await page.waitForFunction(() => {
    const configs = window.Reveal.__debug.configured;
    const config = configs[configs.length - 1];
    return config?.overview === false
      && config?.touch === false
      && config?.keyboard === false;
  });

  let config = await latestDeckConfig(page);
  expect(config.overview).toBe(false);
  expect(config.touch).toBe(false);
  expect(config.keyboard).toBe(false);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    const configs = window.Reveal.__debug.configured;
    const config = configs[configs.length - 1];
    return status.studentBoundary?.h === 1
      && config?.overview === false
      && config?.touch === true
      && config?.keyboard === false;
  });

  config = await latestDeckConfig(page);
  expect(config.overview).toBe(false);
  expect(config.touch).toBe(true);
  expect(config.keyboard).toBe(false);

  await page.evaluate(() => {
    window.Reveal.slide(1, 1, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1 && status.indices.v === 1;
  });

  config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(false);

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });
  expect(status.navigation.canGoUp).toBe(true);
  expect(status.navigation.canGoDown).toBe(false);
  expect(status.navigation.canGoForward).toBe(false);
  expect(status.overview).toBe(false);

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1
      && status.overview === false;
  });

  await page.keyboard.press('ArrowUp');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  for (const key of ['Escape', 'o', 'f']) {
    await page.keyboard.press(key);
  }

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1
      && status.overview === false;
  });

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.indices).toEqual({ h: 1, v: 0, f: -1 });
  expect(status.overview).toBe(false);
});

test('student non-arrow keyboard shortcuts preserve prev/next and h/l navigation semantics', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1;
  });

  await page.keyboard.press('PageUp');
  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('PageDown');
  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1;
  });

  await page.keyboard.press('Space');
  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false;
  });

  await page.keyboard.press('h');
  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('l');
  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1;
  });
});

test('instructor role keeps Reveal keyboard enabled for unrestricted shortcuts', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  let config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(true);

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
  });

  config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(true);
});

test('standalone role via API stays unrestricted and clears prior student boundary state', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 2, v: 0, f: -1 },
    releaseStartH: 0,
  });

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary?.h === 2);

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('standalone');
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.role === 'standalone'
      && status.studentBoundary === null
      && status.capabilities.canNavigateBack === true
      && status.capabilities.canNavigateForward === true;
  });

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.role).toBe('standalone');
  expect(status.studentBoundary).toBeNull();

  const config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(true);
  expect(config.touch).toBe(true);
  await expect(page.locator('.reveal .controls .navigate-right')).toHaveAttribute('aria-disabled', 'false');
  await expect(page.locator('.reveal .controls .navigate-right')).toHaveAttribute('data-syncdeck-visible', 'true');
});

test('instructor pause shortcuts toggle paused state with b and p', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
  });

  await page.keyboard.press('b');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().paused === true);

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(true);

  await page.keyboard.press('p');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().paused === false);

  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.paused).toBe(false);
});

test('student arrow keys still navigate when focus is on a control button', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1;
  });

  await page.locator('.reveal .controls .navigate-right').focus();
  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false;
  });
});

test('focused control buttons still activate via keyboard when Pointer Events are supported', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
    window.Reveal.slide(1, 0, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await page.locator('.reveal .controls .navigate-right').focus();
  await page.keyboard.press('Enter');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('Space');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });
});

test('right-arrow semantics fall back to next on fragment-only forward locks', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'clearBoundary');

  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', {
    state: { indexh: 2, indexv: 0, indexf: 1 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false
      && status.navigation.canGoRight === false;
  });

  await page.evaluate(() => {
    window.Reveal.left();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoForward === true
      && status.navigation.canGoRight === false;
  });

  let config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(false);
  await expect(page.locator('.reveal .controls .navigate-right')).toHaveAttribute('aria-disabled', 'false');

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === 1
      && status.navigation.canGoForward === false;
  });

  config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(false);
});

test('right-arrow does not stand in for down when only stack descent is available', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: 0 },
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0
      && status.navigation.canGoDown === true
      && status.navigation.canGoRight === false;
  });

  let config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(false);
  await expect(page.locator('.reveal .controls .navigate-right')).toHaveAttribute('aria-disabled', 'true');

  await page.evaluate(() => {
    window.Reveal.right();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.locator('.reveal .controls .navigate-right').click({ force: true });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  config = await latestDeckConfig(page);
  expect(config.keyboard).toBe(false);
});

test('instructor right-arrow and right control reveal fragments before horizontal moves and never descend a vertical stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
    window.Reveal.slide(1, 0, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, -1);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === -1;
  });

  await page.locator('.reveal .controls .navigate-right').click();

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.locator('.reveal .controls .navigate-right').click();

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 2
      && status.indices.v === 0
      && status.indices.f === -1;
  });
});

test('instructor sees a last-fragment cue and fragment boundary API updates', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.__fragmentBoundaryEvents = [];
    window.addEventListener('syncdeck-fragment-boundary-change', (event) => {
      window.__fragmentBoundaryEvents.push(event.detail);
    });

    window.RevealIframeSyncAPI.setRole('instructor');
    window.Reveal.slide(2, 0, -1);
  });

  await page.waitForFunction(() => {
    const boundary = window.RevealIframeSyncAPI.getFragmentBoundary();
    return boundary.indices.h === 2
      && boundary.fragmentIndex === -1
      && boundary.fragmentCount === 3
      && boundary.beforeFirstFragment === true
      && boundary.atLastFragment === false;
  });

  const cue = page.locator('[data-syncdeck-fragment-boundary-cue="true"]');
  await expect(cue).toBeVisible();
  await expect(cue).toHaveAttribute('data-syncdeck-complete', 'false');

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const boundary = window.RevealIframeSyncAPI.getFragmentBoundary();
    return boundary.indices.h === 2
      && boundary.fragmentIndex === 2
      && boundary.fragmentCount === 3
      && boundary.visibleFragmentCount === 3
      && boundary.atLastFragment === true
      && boundary.nextWillChangeSlide === true;
  });

  await expect(cue).toBeVisible();
  await expect(cue).toHaveAttribute('data-syncdeck-complete', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-syncdeck-last-fragment', 'true');

  const lastFragmentEvent = await page.evaluate(() => window.__fragmentBoundaryEvents.at(-1));
  expect(lastFragmentEvent.role).toBe('instructor');
  expect(lastFragmentEvent.indices).toEqual({ h: 2, v: 0, f: 2 });
  expect(lastFragmentEvent.atLastFragment).toBe(true);

  await page.keyboard.press('ArrowRight');

  await page.waitForFunction(() => {
    const boundary = window.RevealIframeSyncAPI.getFragmentBoundary();
    return boundary.indices.h === 3
      && boundary.fragmentCount === 0
      && boundary.atLastFragment === false;
  });

  await expect(cue).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-syncdeck-last-fragment', 'false');
});

test('up/down navigation stays vertical and does not consume fragments', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 1);

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === 0
        && status.navigation.canGoDown === true;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1;
    },
    undefined,
    { polling: 50 },
  );

  await page.evaluate(() => {
    window.Reveal.up();
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === 0;
    },
    undefined,
    { polling: 50 },
  );
});

test('up/down control buttons stay vertical and do not consume fragments', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 1);

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === 0
        && status.navigation.canGoDown === true;
    },
    undefined,
    { polling: 50 },
  );

  await page.locator('.reveal .controls .navigate-down').click();

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 1
        && status.indices.f === -1;
    },
    undefined,
    { polling: 50 },
  );

  await page.locator('.reveal .controls .navigate-up').click();

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === 0;
    },
    undefined,
    { polling: 50 },
  );
});

test('instructor up/down keys and controls stay vertical and do not consume fragments', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.keyboard.press('ArrowDown');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  await page.keyboard.press('ArrowUp');

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.locator('.reveal .controls .navigate-down').click();

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  await page.locator('.reveal .controls .navigate-up').click();

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });
});

test('descending from a fragmented top stack slide suppresses unrevealed future fragments until return', async ({ page }) => {
  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('instructor');
    window.Reveal.slide(1, 0, 0);
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  await page.evaluate(() => {
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    const extra = document.createElement('p');
    extra.className = 'fragment';
    extra.textContent = 'Hidden future fragment';
    topSlide.appendChild(extra);
    window.Reveal.slide(1, 0, 0);
    window.Reveal.down();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 1
      && status.indices.f === -1;
  });

  let suppressed = await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    return Array.from(topSlide.querySelectorAll('.fragment')).map((fragment) => fragment.classList.contains('syncdeck-suppressed-future'));
  });
  expect(suppressed).toEqual([false, true]);

  await page.evaluate(() => {
    window.Reveal.up();
  });

  await page.waitForFunction(() => {
    const status = window.RevealIframeSyncAPI.getStatus();
    return status.indices.h === 1
      && status.indices.v === 0
      && status.indices.f === 0;
  });

  suppressed = await page.evaluate(() => {
    const topSlide = document.querySelector('.reveal .slides > section:nth-of-type(2) > section:nth-of-type(1)');
    return Array.from(topSlide.querySelectorAll('.fragment')).map((fragment) => fragment.classList.contains('syncdeck-suppressed-future'));
  });
  expect(suppressed).toEqual([false, false]);
});

test('student touch swipe uses top-slide fragments within the boundary and blocks horizontal escape', async ({ page }) => {
  test.fixme(
    true,
    'Synthetic touch swipe events are not reliable in headless Playwright browsers.',
  );

  await page.goto(fixtureUrl.toString());

  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);

  await sendCommand(page, 'setStudentBoundary', {
    indices: { h: 1, v: 0, f: 0 },
    releaseStartH: 0,
  });
  await waitForStudentBoundary(page, 1);

  await sendCommand(page, 'setState', {
    state: { indexh: 1, indexv: 0, indexf: -1 },
  });

  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === -1;
    },
    undefined,
    { polling: 50 },
  );

  async function swipeLeft() {
    return page.evaluate(() => {
      function touchPoint(clientX, clientY) {
        return {
          identifier: 1,
          target: document.body,
          clientX,
          clientY,
        };
      }

      function createTouchLikeEvent(type, { touches = [], changedTouches = [] } = {}) {
        const event = new Event(type, {
          bubbles: true,
          cancelable: true,
        });

        Object.defineProperties(event, {
          touches: { configurable: true, value: touches },
          changedTouches: { configurable: true, value: changedTouches },
        });

        return event;
      }

      const startEvent = createTouchLikeEvent('touchstart', {
        touches: [touchPoint(200, 100)],
      });

      const moveEvent = createTouchLikeEvent('touchmove', {
        touches: [touchPoint(150, 100)],
      });

      const endEvent = createTouchLikeEvent('touchend', {
        changedTouches: [touchPoint(150, 100)],
      });

      window.dispatchEvent(startEvent);
      const prevented = !window.dispatchEvent(moveEvent);
      window.dispatchEvent(endEvent);
      return {
        prevented,
        moveDefaultPrevented: moveEvent.defaultPrevented,
      };
    });
  }

  let swipe = await swipeLeft();
  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1 && status.indices.v === 0 && status.indices.f === 0;
    },
    undefined,
    { polling: 50 },
  );
  expect(swipe.prevented).toBe(true);
  expect(swipe.moveDefaultPrevented).toBe(true);

  swipe = await swipeLeft();
  await page.waitForFunction(
    () => {
      const status = window.RevealIframeSyncAPI.getStatus();
      return status.indices.h === 1
        && status.indices.v === 0
        && status.indices.f === 0;
    },
    undefined,
    { polling: 50 },
  );

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.indices).toEqual({ h: 1, v: 0, f: 0 });
  expect(swipe.prevented).toBe(true);
  expect(swipe.moveDefaultPrevented).toBe(true);
});

test('chalkboard commands are routed to the chalkboard API and student role enables read-only mode', async ({ page }) => {
  await configureHarness(page, {
    chalkboardMock: true,
  });

  await page.addInitScript(() => {
    if (!window.__syncHarnessConfig?.chalkboardMock) return;
    const calls = [];
    window.__chalkboardCalls = calls;
    window.RevealChalkboard = {
      configure(...args) {
        calls.push({ method: 'configure', args });
      },
      toggleChalkboard(...args) {
        calls.push({ method: 'toggleChalkboard', args });
      },
      toggleNotesCanvas(...args) {
        calls.push({ method: 'toggleNotesCanvas', args });
      },
      clear(...args) {
        calls.push({ method: 'clear', args });
      },
      reset(...args) {
        calls.push({ method: 'reset', args });
      },
      replayStroke(...args) {
        calls.push({ method: 'replayStroke', args });
      },
      loadState(...args) {
        calls.push({ method: 'loadState', args });
      },
      getData() {
        calls.push({ method: 'getData', args: [] });
        return { board: 'snapshot' };
      },
    };
  });

  await page.goto(fixtureUrl.toString());

  await sendCommand(page, 'setRole', { role: 'student' });

  await sendCommand(page, 'toggleChalkboard');
  await sendCommand(page, 'toggleNotesCanvas');
  await sendCommand(page, 'clearChalkboard');
  await sendCommand(page, 'resetChalkboard');
  await sendCommand(page, 'chalkboardStroke', {
    mode: 1,
    slide: { h: 1, v: 0, f: -1 },
    event: { type: 'draw', x1: 10, y1: 12, x2: 18, y2: 20, color: 0, board: 0, time: 42 },
  });
  await sendCommand(page, 'chalkboardState', {
    storage: { board: 'restored' },
  });

  await page.waitForFunction(() => window.__chalkboardCalls.length === 7);

  const calls = await page.evaluate(() => window.__chalkboardCalls);
  expect(calls).toEqual([
    { method: 'configure', args: [{ readOnly: true }] },
    { method: 'toggleChalkboard', args: [] },
    { method: 'toggleNotesCanvas', args: [] },
    { method: 'clear', args: [] },
    { method: 'reset', args: [] },
    {
      method: 'replayStroke',
      args: [
        1,
        { h: 1, v: 0, f: -1 },
        { type: 'draw', x1: 10, y1: 12, x2: 18, y2: 20, color: 0, board: 0, time: 42 },
      ],
    },
    { method: 'loadState', args: [{ board: 'restored' }] },
  ]);
});

async function recordStatusReasons(page) {
  await page.evaluate(() => {
    window.__statusReasons = [];
    window.addEventListener('reveal-iframesync-status', (event) => {
      window.__statusReasons.push(event.detail?.reason);
    });
  });
}

async function waitForIndices(page, h, v, f) {
  await page.waitForFunction(
    (expected) => {
      const current = window.RevealIframeSyncAPI.getStatus().navigation.current;
      return current.h === expected.h && current.v === expected.v && current.f === expected.f;
    },
    { h, v, f },
    { polling: 50 },
  );
}

test('syncInstructorPosition advances the follow boundary and fragment lock without moving a student who stepped back', async ({ page }) => {
  await page.goto(fixtureUrl.toString());
  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);
  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', { state: { indexh: 2, indexv: 0, indexf: 1 } });
  await waitForIndices(page, 2, 0, 1);

  // The student steps back a fragment; the instructor then reveals the next two.
  await page.evaluate(() => {
    window.Reveal.prev();
  });
  await waitForIndices(page, 2, 0, 0);
  await recordStatusReasons(page);
  await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 2, indexv: 0, indexf: 2 } });
  await page.waitForFunction(() => window.__statusReasons.includes('syncInstructorPosition'));

  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: 0 });
  expect(status.studentBoundary).toEqual({ h: 2, v: 0, f: -1 });

  // Forward reaches the instructor's fragment and stops there.
  await page.evaluate(() => {
    window.Reveal.next();
    window.Reveal.next();
  });
  await waitForIndices(page, 2, 0, 2);
  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.canGoForward).toBe(false);

  // Back again, then the instructor moves to the next slide: the student stays,
  // and the boundary moves with the instructor.
  await page.evaluate(() => {
    window.Reveal.prev();
  });
  await waitForIndices(page, 2, 0, 1);
  await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 3, indexv: 0, indexf: -1 } });
  await waitForStudentBoundary(page, 3);
  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 2, v: 0, f: 1 });

  await page.evaluate(() => {
    window.Reveal.next();
    window.Reveal.next();
  });
  await waitForIndices(page, 3, 0, -1);
});

test('syncInstructorPosition does not replace an explicit boundary', async ({ page }) => {
  await page.goto(fixtureUrl.toString());
  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);
  await sendCommand(page, 'setStudentBoundary', { indices: { h: 3, v: 0, f: -1 }, releaseStartH: 0 });
  await waitForStudentBoundary(page, 3);
  await page.evaluate(() => {
    window.Reveal.slide(0, 0, -1);
  });
  await waitForIndices(page, 0, 0, -1);

  await recordStatusReasons(page);
  await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 1, indexv: 0, indexf: -1 } });
  await sendCommand(page, 'pause');
  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeVisible();
  await sendCommand(page, 'resume');
  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeHidden();

  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.studentBoundary).toEqual({ h: 3, v: 0, f: -1 });
  expect(status.navigation.current).toEqual({ h: 0, v: 0, f: -1 });
});

test('non-position commands keep the exact lock for a student behind it on the boundary slide', async ({ page }) => {
  await page.goto(fixtureUrl.toString());
  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);
  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  await sendCommand(page, 'setState', { state: { indexh: 2, indexv: 0, indexf: 2 } });
  await waitForIndices(page, 2, 0, 2);
  await page.evaluate(() => {
    window.Reveal.prev();
  });
  await waitForIndices(page, 2, 0, 1);

  // A relayed non-position command (pause/resume here; chalkboard strokes take the
  // same path) must not re-lock the student at their own fragment.
  await sendCommand(page, 'pause');
  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeVisible();
  await sendCommand(page, 'resume');
  await expect(page.locator('[data-reveal-sync-pause-overlay="true"]')).toBeHidden();
  await page.evaluate(() => {
    window.Reveal.next();
  });
  await waitForIndices(page, 2, 0, 2);

  // An explicit boundary at the instructor's fragment, sent while the student is
  // behind it on that slide, keeps its requested lock too.
  await page.evaluate(() => {
    window.Reveal.prev();
  });
  await waitForIndices(page, 2, 0, 1);
  await sendCommand(page, 'setStudentBoundary', { indices: { h: 2, v: 0, f: 2 }, releaseStartH: 0 });
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().navigation.canGoForward === true);
  await page.evaluate(() => {
    window.Reveal.next();
  });
  await waitForIndices(page, 2, 0, 2);
  const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.canGoForward).toBe(false);
});

test('syncInstructorPosition updates the remembered top-slide fragment restored when a student returns up a stack', async ({ page }) => {
  await page.goto(fixtureUrl.toString());
  await page.evaluate(() => {
    window.RevealIframeSyncAPI.setRole('student');
  });
  await waitForStudentRole(page);
  await sendCommand(page, 'clearBoundary');
  await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

  // The instructor is on the stack's top slide before its fragment; the student
  // goes down to the lower child and stays there.
  await sendCommand(page, 'setState', { state: { indexh: 1, indexv: 0, indexf: -1 } });
  await waitForIndices(page, 1, 0, -1);
  await page.evaluate(() => {
    window.Reveal.down();
  });
  await waitForIndices(page, 1, 1, -1);

  // The instructor reveals the top slide's fragment, then moves to the next slide.
  await recordStatusReasons(page);
  await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 1, indexv: 0, indexf: 0 } });
  await page.waitForFunction(() => window.__statusReasons.includes('syncInstructorPosition'));
  await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 2, indexv: 0, indexf: -1 } });
  await waitForStudentBoundary(page, 2);
  let status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 1, f: -1 });

  // Returning up restores the fragment the instructor revealed.
  await page.evaluate(() => {
    window.Reveal.up();
  });
  await waitForIndices(page, 1, 0, 0);
  status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
  expect(status.navigation.current).toEqual({ h: 1, v: 0, f: 0 });
});

/**
 * Waits until every command already posted to the runtime has been handled:
 * messages to a window are dispatched in order, so a sentinel posted now arrives
 * after them.
 */
async function flushCommands(page) {
  await page.evaluate(() => new Promise((resolve) => {
    const id = Math.random();
    const onMessage = (event) => {
      if (event.data?.type === 'test-flush' && event.data.id === id) {
        window.removeEventListener('message', onMessage);
        resolve();
      }
    };
    window.addEventListener('message', onMessage);
    window.postMessage({ type: 'test-flush', id }, '*');
  }));
}

for (const role of ['instructor', 'standalone']) {
  test(`syncInstructorPosition is a no-op for the ${role} role`, async ({ page }) => {
    await page.goto(fixtureUrl.toString());
    await page.evaluate((nextRole) => {
      window.RevealIframeSyncAPI.setRole(nextRole);
    }, role);
    await page.waitForFunction((nextRole) => window.RevealIframeSyncAPI.getStatus().role === nextRole, role);
    await sendCommand(page, 'setState', { state: { indexh: 1, indexv: 0, indexf: -1 } });
    await waitForIndices(page, 1, 0, -1);
    const before = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());

    await recordStatusReasons(page);
    await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 2, indexv: 0, indexf: 2 } });
    await flushCommands(page);

    const after = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
    expect(after.navigation.current).toEqual({ h: 1, v: 0, f: -1 });
    expect(after.studentBoundary).toEqual(before.studentBoundary);
    expect(after.studentBoundary).toBeNull();
    expect(await page.evaluate(() => window.__statusReasons)).not.toContain('syncInstructorPosition');

    // Nothing was recorded either: after switching to the student role, host next steps
    // from the last synced position 1/0/-1 (slide 1's first child has a fragment), not
    // from the ignored instructor position (which would reach 3/0/-1).
    await page.evaluate(() => {
      window.RevealIframeSyncAPI.setRole('student');
    });
    await waitForStudentRole(page);
    await sendCommand(page, 'next');
    await flushCommands(page);
    expect((await page.evaluate(() => window.RevealIframeSyncAPI.getStatus())).navigation.current).toEqual({ h: 1, v: 0, f: 0 });
  });
}

for (const { direction, expected } of [
  { direction: 'next', expected: { h: 3, v: 0, f: -1 } },
  { direction: 'prev', expected: { h: 2, v: 0, f: 1 } },
]) {
  test(`host ${direction} after syncInstructorPosition steps from the recorded instructor position`, async ({ page }) => {
    await page.goto(fixtureUrl.toString());
    await page.evaluate(() => {
      window.RevealIframeSyncAPI.setRole('student');
    });
    await waitForStudentRole(page);
    await sendCommand(page, 'clearBoundary');
    await page.waitForFunction(() => window.RevealIframeSyncAPI.getStatus().studentBoundary === null);

    await sendCommand(page, 'setState', { state: { indexh: 2, indexv: 0, indexf: 1 } });
    await waitForIndices(page, 2, 0, 1);

    // The student steps back; the instructor reveals the last fragment.
    await page.evaluate(() => {
      window.Reveal.prev();
    });
    await waitForIndices(page, 2, 0, 0);
    await sendCommand(page, 'syncInstructorPosition', { state: { indexh: 2, indexv: 0, indexf: 2 } });
    await flushCommands(page);
    await waitForIndices(page, 2, 0, 0);

    // A relative host command steps from 2/0/2, not from the earlier synced 2/0/1.
    await sendCommand(page, direction);
    await waitForIndices(page, expected.h, expected.v, expected.f);
    const status = await page.evaluate(() => window.RevealIframeSyncAPI.getStatus());
    expect(status.navigation.current).toEqual(expected);
  });
}
