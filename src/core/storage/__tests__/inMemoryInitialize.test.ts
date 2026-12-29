/**
 * F31 (2026-12-29): `codeatlas.storage.inMemoryOnly` ("never writes
 * .codeatlas/state.db", offered for secret-sensitive projects and as a recovery
 * option) crashed the first index with "FOREIGN KEY constraint failed".
 *
 * Graph, file and other snapshot-keyed rows reference `snapshots(kind)`, and
 * only save() created those rows; setBaselineFromWorking() writes graphs
 * before the first save. On disk this went unnoticed: every flush exports the
 * sql.js database, which resets PRAGMA foreign_keys to off. In memory nothing
 * is exported, so the constraint held and initialize() threw.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setGrammarsDir, resetTreeSitterForTesting } from '../../parser/treeSitterParser';
import { SyncOrchestrator } from '../../sync/syncOrchestrator';
import { SnapshotStore } from '../snapshotStore';
import { CommentStore } from '../commentStore';

beforeAll(() => {
    resetTreeSitterForTesting();
    setGrammarsDir(path.join(process.cwd(), 'grammars'));
});

describe('in-memory store: first index (F31)', () => {
    it('indexes without a foreign-key error and writes no state.db', async () => {
        const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f31-inmem-'));
        fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'x', dependencies: { express: '4' } }));
        fs.writeFileSync(path.join(ws, 'src', 'app.js'), `
const app = require('express')();
app.get('/health', function health(req, res) { res.send('ok'); });
app.listen(3000);
`);
        const store = new SnapshotStore(ws, { inMemoryOnly: true });
        await store.load();
        await new SyncOrchestrator(ws, store, new CommentStore([])).initialize();

        const routes = Object.values(store.getWorking().apiIndex).map((a) => a.route);
        expect(routes).toContain('/health');
        expect(Object.keys(store.getBaseline().graphs).length).toBeGreaterThan(0);
        expect(fs.existsSync(path.join(ws, '.codeatlas', 'state.db'))).toBe(false);
        store.close();
        fs.rmSync(ws, { recursive: true, force: true });
    }, 60_000);
});
