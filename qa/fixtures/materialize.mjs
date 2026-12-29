#!/usr/bin/env node
// qa/fixtures/materialize.mjs: copy a QA fixture to a temp dir, with real manifest names.
//
// The fixtures' dependency manifests are stored as `<name>.fixture` (package.json.fixture,
// requirements.txt.fixture, go.mod.fixture) so GitHub's dependency graph does not read them.
// They are never installed, but under their real names their version ranges (next ^14.2.0,
// fastify ^4.28.0, ...) raised Dependabot alerts on the public repo. The copy gets the real
// names back, which is what CodeAtlas detects frameworks and workspaces from.
//
// CLI: node qa/fixtures/materialize.mjs <fixture-name> [<destDir>]
//      prints the path of the copy (a new temp dir unless <destDir> is given).
// API: resolveWorkspace(arg) returns `arg` unchanged, or for `fixture:<name>` a fresh copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUFFIX = '.fixture';

export function listFixtures() {
    return fs.readdirSync(HERE, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

export function materialize(name, destDir) {
    const src = path.join(HERE, name);
    if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
        throw new Error(`unknown fixture "${name}" (have: ${listFixtures().join(', ')})`);
    }
    // A temp parent keeps the copy's own folder named after the fixture, so the
    // workspace name in screenshots and MCP output reads "mono-nx-polyglot".
    const dest = destDir
        ? path.resolve(destDir)
        : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-fixture-')), name);
    fs.cpSync(src, dest, {
        recursive: true,
        // Index state from a run inside the source tree is not part of the fixture.
        filter: (p) => !/(^|[\\/])(\.codeatlas[^\\/]*|var|node_modules)([\\/]|$)/.test(path.relative(src, p)),
    });
    const rename = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) rename(p);
            else if (e.name.endsWith(SUFFIX)) fs.renameSync(p, p.slice(0, -SUFFIX.length));
        }
    };
    rename(dest);
    return dest;
}

export function resolveWorkspace(arg) {
    if (arg.startsWith('fixture:')) return materialize(arg.slice('fixture:'.length));
    // A fixture used in place has no package.json / go.mod / requirements.txt (they are stored
    // as *.fixture), so it would be indexed as a different, broken project. Refuse it.
    const rel = path.relative(HERE, path.resolve(arg));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        throw new Error(`${arg} is a QA fixture; pass fixture:${rel.split(path.sep)[0]} so its manifests are restored`);
    }
    return arg;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [name, dest] = process.argv.slice(2);
    if (!name) {
        console.error(`usage: node qa/fixtures/materialize.mjs <fixture-name> [<destDir>]\nfixtures: ${listFixtures().join(', ')}`);
        process.exit(2);
    }
    console.log(materialize(name, dest));
}
