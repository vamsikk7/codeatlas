/**
 * @types/vscode must not be newer than engines.vscode.
 *
 * vsce refuses to package otherwise ("@types/vscode ^1.138.0 greater than
 * engines.vscode ^1.85.0"), and release.yml and `npm run publish:ovsx` package
 * with vsce. CI only type-checks and builds, so a Dependabot bump of
 * @types/vscode (f4c0a03, 2026-10-04) broke packaging without anyone seeing it
 * until 2026-12-29.
 *
 * The range must also stay on the engines floor (tilde or exact), not a caret:
 * `^1.85.0` installs the newest 1.x types, and then code can compile against API
 * that older VS Code builds, and the editors Open VSX serves, do not have.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'),
) as { engines: { vscode: string }; devDependencies: Record<string, string> };

function majorMinor(range: string): [number, number] {
    const m = /(\d+)\.(\d+)/.exec(range);
    if (!m) throw new Error(`unparseable version range: ${range}`);
    return [Number(m[1]), Number(m[2])];
}

describe('@types/vscode stays on the engines.vscode floor', () => {
    const types = manifest.devDependencies['@types/vscode'];
    const engines = manifest.engines.vscode;

    it('is not newer than engines.vscode (vsce refuses to package)', () => {
        const [tMaj, tMin] = majorMinor(types);
        const [eMaj, eMin] = majorMinor(engines);
        expect(tMaj * 1000 + tMin, `@types/vscode ${types} vs engines.vscode ${engines}`)
            .toBeLessThanOrEqual(eMaj * 1000 + eMin);
    });

    it('is pinned to a minor (tilde or exact), so newer types cannot be installed', () => {
        expect(types, `@types/vscode ${types}`).toMatch(/^(~|=)?\d+\.\d+\.\d+$/);
    });
});
