import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// D-2 (2026-12-28): crash reporting from the browser UI is OPT-IN. The webview
// starts Sentry only after the host (extension or standalone server) reports that
// the user turned telemetry on, never at boot on its own.
const init = vi.fn();
vi.mock('@sentry/react', () => ({ init, captureException: vi.fn(), setTag: vi.fn(), setContext: vi.fn() }));

describe('initSentryBrowser (opt-in)', () => {
    beforeEach(async () => {
        init.mockClear();
        (globalThis as any).CODEATLAS_SENTRY_DSN = 'https://public@example.ingest.sentry.io/1';
        const mod = await import('../sentryBrowser');
        mod._resetForTests();
    });
    afterEach(() => {
        delete (globalThis as any).CODEATLAS_SENTRY_DSN;
    });

    it('does not start Sentry without the host\'s consent, even with a DSN', async () => {
        const mod = await import('../sentryBrowser');
        await mod.initSentryBrowser();
        expect(init).not.toHaveBeenCalled();
    });

    it('starts Sentry once the host reports telemetry is on', async () => {
        const mod = await import('../sentryBrowser');
        mod.setTelemetryConsent(true);
        await mod.initSentryBrowser();
        expect(init).toHaveBeenCalledTimes(1);
    });

    it('stays off when the host reports telemetry is off', async () => {
        const mod = await import('../sentryBrowser');
        mod.setTelemetryConsent(false);
        await mod.initSentryBrowser();
        expect(init).not.toHaveBeenCalled();
    });
});
