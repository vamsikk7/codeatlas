import { describe, it, expect } from 'vitest';
import { shouldAutoOpenBrowser } from '../autoOpenBrowser';

// The extension opens the system browser once, on first-ever activation.
// codeatlas.openBrowserOnFirstRun=false turns that off (2026-12-29): QA and CI
// runs in a fresh profile were opening tabs in the developer's own browser.
describe('shouldAutoOpenBrowser', () => {
    it('opens on first-ever activation when no tab is connected and the setting allows it', () => {
        expect(shouldAutoOpenBrowser({ hasEverOpened: false, hasClients: false, settingEnabled: true })).toBe(true);
    });
    it('never opens when the setting is off', () => {
        expect(shouldAutoOpenBrowser({ hasEverOpened: false, hasClients: false, settingEnabled: false })).toBe(false);
    });
    it('does not open again after the first time', () => {
        expect(shouldAutoOpenBrowser({ hasEverOpened: true, hasClients: false, settingEnabled: true })).toBe(false);
    });
    it('does not open when a tab is already connected', () => {
        expect(shouldAutoOpenBrowser({ hasEverOpened: false, hasClients: true, settingEnabled: true })).toBe(false);
    });
});
