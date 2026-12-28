/**
 * Whether the extension should open the system browser on activation.
 *
 * It opens once, on first-ever activation, when no browser tab is already
 * connected. The `codeatlas.openBrowserOnFirstRun` setting (default true) turns
 * it off: QA and CI runs in a fresh profile, where every activation is "first",
 * were opening tabs in the developer's own browser.
 */
export function shouldAutoOpenBrowser(input: { hasEverOpened: boolean; hasClients: boolean; settingEnabled: boolean }): boolean {
    return input.settingEnabled && !input.hasEverOpened && !input.hasClients;
}
