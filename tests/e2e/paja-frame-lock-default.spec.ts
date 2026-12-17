/**
 * The frame-creation lock (the realm locks, the napplet iframe security policy) is on by default in Paja, and turning
 * it off is loud: a CLI/console warning, the shell's opt-out warning, and an alert banner in the Security sidebar.
 * Screenshots are attached for PR review. See KEHTO_REALM_LOCK_OPT_OUT in docs/compatibility.md.
 */
import { expect, test, type Page } from '@playwright/test';
import { startPajaServer, type PajaServer } from '../../packages/paja/dist/index.js';
import { nappletFrame, openFlowTarget, startFlowTarget, type FlowTarget } from './helpers/paja-flows.js';
import { installPajaApprovalDriver } from './paja-approval-driver.js';

type LockSetting = 'on' | 'off' | 'auto' | undefined;

async function start(setting: LockSetting, domains: readonly string[] = []): Promise<{ target: FlowTarget; runtime: PajaServer }> {
  const target = await startFlowTarget(domains);
  const runtime = await startPajaServer({
    options: {
      targetUrl: target.url,
      port: 0,
      simulation: { relay: { mode: 'disabled' } },
      ...(setting ? { experimental: { nestedContextLock: setting } } : {}),
    },
  });
  return { target, runtime };
}

/** Try to mint a child browsing context from napplet code and show the outcome in the napplet itself. */
async function tryCreateIframe(page: Page): Promise<string> {
  return nappletFrame(page).locator('body').evaluate(() => {
    let outcome: string;
    try {
      const child = document.createElement('iframe');
      document.body.append(child);
      outcome = `iframe created (window.length = ${window.length})`;
    } catch (error) {
      outcome = `iframe blocked: ${error instanceof Error ? error.message : String(error)}`;
    }
    const status = document.getElementById('flow-status');
    if (status) status.textContent = outcome;
    return outcome;
  });
}

async function nappletSrcdoc(page: Page): Promise<string> {
  return page.locator('#napplet-frame').evaluate((frame) => (frame as HTMLIFrameElement).srcdoc);
}

async function captureSecurity(page: Page, name: string, testInfo: import('@playwright/test').TestInfo): Promise<void> {
  const section = page.locator('#paja-section-security');
  await section.scrollIntoViewIfNeeded();
  const path = testInfo.outputPath(`${name}-security-section.png`);
  await section.screenshot({ path });
  await testInfo.attach(`${name}-security-section`, { path, contentType: 'image/png' });
  const full = testInfo.outputPath(`${name}-paja.png`);
  await page.screenshot({ path: full });
  await testInfo.attach(`${name}-paja`, { path: full, contentType: 'image/png' });
}

test('locks every napplet by default, quietly', async ({ page }, testInfo) => {
  const warnings: string[] = [];
  page.on('console', (message) => { if (message.type() === 'warning') warnings.push(message.text()); });
  const { target, runtime } = await start(undefined);
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openFlowTarget(page, runtime);
    expect(await nappletSrcdoc(page)).toContain("require-trusted-types-for 'script'; trusted-types default");
    expect(await tryCreateIframe(page)).toMatch(/^iframe blocked: .*nested browsing context/);
    await expect(page.locator('#paja-nested-context-lock')).toHaveValue('');
    await expect(page.locator('#paja-nested-context-lock option[value=""]')).toHaveText('Host default (on)');
    await expect(page.locator('#paja-nested-context-lock-warning')).toBeHidden();
    await expect(page.locator('label[for="paja-nested-context-lock"]')).toHaveText('Frame-creation lock');
    expect(warnings.filter((line) => /FRAME_LOCK|REALM_LOCK/.test(line))).toEqual([]);
    await captureSecurity(page, 'default-on', testInfo);
  } finally {
    await runtime.close();
    await target.close();
  }
});

test('opting out shows a strong warning, lifts the in-realm lock, and the NIP-5D tripwire still revokes a child frame', async ({ page }, testInfo) => {
  const warnings: string[] = [];
  page.on('console', (message) => { if (message.type() === 'warning') warnings.push(message.text()); });
  const { target, runtime } = await start('off', ['storage']);
  try {
    await installPajaApprovalDriver(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openFlowTarget(page, runtime);
    expect(await nappletSrcdoc(page)).not.toContain('trusted-types');
    await expect(page.locator('#paja-nested-context-lock option[value=""]')).toHaveText('Host default (off)');
    const banner = page.locator('#paja-nested-context-lock-warning');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner).toHaveText(/^SECURITY WARNING: the frame-creation lock is OFF\./);
    expect(warnings.some((line) => line.startsWith('[KEHTO_PAJA_FRAME_LOCK_WEAKENED] SECURITY WARNING'))).toBe(true);
    expect(warnings.some((line) => line.startsWith('[KEHTO_REALM_LOCK_OPT_OUT] SECURITY: experimental.nestedContextLock is turned off'))).toBe(true);
    await captureSecurity(page, 'opted-out', testInfo);
    // Prevention is off, so napplet script can mint a child; detection is a NIP-5D MUST and stays on, so the next
    // envelope from the napplet's port revokes it (nostr-protocol/nips#2303 at a3b2cfbe).
    expect(await tryCreateIframe(page)).toMatch(/^iframe created/);
    await nappletFrame(page).locator('body').evaluate(() => {
      void (window as unknown as { napplet: { storage: { getItem(key: string): Promise<unknown> } } }).napplet.storage.getItem('probe').catch(() => undefined);
    }).catch(() => undefined);
    await expect.poll(() => page.evaluate(() => (window.__KEHTO_PAJA__?.getState().messageLog ?? [])
      .filter((entry) => entry.type === 'paja.napplet.revoked')
      .map((entry) => /"reason":"([a-z-]+)"/.exec(String(entry.preview))?.[1] ?? 'unknown'))).toContain('nested-context');
  } finally {
    await runtime.close();
    await target.close();
  }
});

test('a GUI override to auto warns, and Host default clears it', async ({ page }, testInfo) => {
  const { target, runtime } = await start(undefined);
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openFlowTarget(page, runtime);
    const select = page.locator('#paja-nested-context-lock');
    const banner = page.locator('#paja-nested-context-lock-warning');
    await select.selectOption('auto');
    await expect(banner).toHaveText(/^SECURITY WARNING: the frame-creation lock is limited/);
    await captureSecurity(page, 'gui-auto', testInfo);
    await select.selectOption('');
    await expect(banner).toBeHidden();
  } finally {
    await page.evaluate(() => localStorage.removeItem('kehto:paja:nested-context-lock'));
    await runtime.close();
    await target.close();
  }
});
