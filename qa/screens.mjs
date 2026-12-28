#!/usr/bin/env node
// qa/screens.mjs: screenshot each browser-UI route of a running standalone server.
//
// Usage: node qa/screens.mjs <baseUrl> <outDir> [route ...]
//   e.g. node qa/screens.mjs http://localhost:7911 /tmp/shots home system-design features map health
//
// Each route is opened as `<baseUrl>/#/<route>` in a fresh page. The script waits for the
// network to go idle plus a settle delay, then writes `<NN>-<route>.png` and a `report.json`
// with the console errors and the visible text length for each screen, so an empty or broken
// screen shows up in the numbers and not only in the picture.
//
// Part of the QA harness (ops/decisions.md D-3). The PNGs are meant to be opened and looked at.

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [baseUrl, outDir, ...routesArg] = process.argv.slice(2);
if (!baseUrl || !outDir) {
    console.error('usage: node qa/screens.mjs <baseUrl> <outDir> [route ...]');
    process.exit(2);
}
const routes = routesArg.length ? routesArg : ['home'];
const SETTLE_MS = Number(process.env.QA_SETTLE_MS ?? 800);     // extra settle after READY (layout/animations)
const MAX_WAIT_MS = Number(process.env.QA_MAX_WAIT_MS ?? 20_000); // a screen not ready by then FAILS
const SLOW_MS = Number(process.env.QA_SLOW_MS ?? 5_000);          // ready later than this FAILS as 'slow'

// A screen FAILS when, after settling, it shows a sign-in prompt (CodeAtlas needs
// no account, ops D-1), is still a bare loading placeholder, or has almost no
// visible text. These are the failure modes seen in the 2026-12-28 baseline.
const FAIL_RULES = [
    { id: 'sign-in-prompt', test: (t) => /sign in to view|sign in to use|signInRequired/i.test(t) },
    { id: 'stuck-loading', test: (t) => /^\s*Loading[^\n]{0,40}…?\s*$/i.test(t) || /^\s*Connecting…?\s*$/i.test(t) },
    { id: 'near-empty', test: (t) => t.trim().length < 40 },
];

fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const report = [];

for (const [i, route] of routes.entries()) {
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    // Fully local (D-1/D-2): the UI must never contact a non-loopback host.
    const egress = [];
    page.on('request', (r) => {
        try {
            const u = new URL(r.url());
            if (/^(https?|wss?):$/.test(u.protocol) && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) egress.push(r.url());
        } catch { /* data:, blob: etc. */ }
    });
    const url = route === 'home' ? `${baseUrl}/` : `${baseUrl}/#/${route}`;
    let navError = null;
    const t0 = Date.now();
    try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    } catch (e) {
        navError = String(e?.message ?? e);
    }
    // Wait for the screen to be READY (no loading placeholder, real content),
    // polling rather than sleeping a fixed time; slow screens then show up as a
    // number (readyMs) instead of a false "stuck" failure.
    let readyMs = null;
    while (Date.now() - t0 < MAX_WAIT_MS) {
        const t = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
        if (!FAIL_RULES.some((r) => r.id !== 'sign-in-prompt' && r.test(t))) { readyMs = Date.now() - t0; break; }
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(SETTLE_MS);
    const file = path.join(outDir, `${String(i + 1).padStart(2, '0')}-${route.replace(/[^a-z0-9-]+/gi, '_')}.png`);
    await page.screenshot({ path: file });
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    const failed = FAIL_RULES.filter((r) => r.test(text)).map((r) => r.id);
    if (navError) failed.push('nav-error');
    if (readyMs !== null && readyMs > SLOW_MS) failed.push('slow');
    if (egress.length) failed.push('egress');
    report.push({
        route, url, file, navError, failed, readyMs,
        consoleErrors: errors,
        egress,
        textLength: text.length,
        textHead: text.replace(/\s+/g, ' ').slice(0, 240),
    });
    const tag = failed.length ? 'FAIL' : errors.length ? 'WARN' : 'OK  ';
    console.log(`${tag} ${route} -> ${file} (ready=${readyMs ?? 'never'}ms, errors=${errors.length}, text=${text.length}${failed.length ? `, ${failed.join(',')}` : ''})`);
    await page.close();
}

fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
await browser.close();
const failures = report.filter((r) => r.failed.length);
console.log(`${failures.length ? 'FAIL' : 'PASS'} qa/screens: ${report.length - failures.length}/${report.length} screens OK`);
process.exit(failures.length ? 1 : 0);
