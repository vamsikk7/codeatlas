/**
 * F30 (2026-12-29): right after a full index, nothing has changed, so the
 * Knowledge Map must not mark nodes as added or modified.
 *
 * `initialize()` built `map:workspace` with no baseline, so every service,
 * cluster and API counted as new. A first-time user opening the map saw
 * "22 added · 1 modified" on js-express with the diff overlay on. The L1 graph
 * in the same pass already compares working against itself for this reason.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setGrammarsDir, resetTreeSitterForTesting } from '../../parser/treeSitterParser';
import { SyncOrchestrator } from '../syncOrchestrator';
import { SnapshotStore } from '../../storage/snapshotStore';
import { CommentStore } from '../../storage/commentStore';

beforeAll(() => {
    resetTreeSitterForTesting();
    setGrammarsDir(path.join(process.cwd(), 'grammars'));
});

describe('initialize() — Knowledge Map diff on a fresh index (F30)', () => {
    it('marks no map node as added, modified or deleted', async () => {
        const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f30-map-diff-'));
        fs.mkdirSync(path.join(ws, 'src', 'routes'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { express: '4' } }));
        fs.writeFileSync(path.join(ws, 'src', 'routes', 'users.js'), `
const router = require('express').Router();
router.get('/users', function listUsers(req, res) { res.json([]); });
router.post('/users', function createUser(req, res) { res.json({}); });
module.exports = router;
`);
        fs.writeFileSync(path.join(ws, 'src', 'app.js'), `
const express = require('express');
const app = express();
app.use('/api', require('./routes/users'));
app.listen(3000);
`);
        const store = new SnapshotStore(ws);
        await store.load();
        await new SyncOrchestrator(ws, store, new CommentStore([])).initialize();

        const map = store.getWorking().graphs['map:workspace'] as { nodes: Array<{ id: string; diff?: string }> } | undefined;
        expect(map, 'map:workspace is built').toBeDefined();
        expect(map!.nodes.length).toBeGreaterThan(0);
        const changed = map!.nodes
            .filter((n) => n.diff === 'added' || n.diff === 'modified' || n.diff === 'deleted')
            .map((n) => `${n.diff} ${n.id}`);
        expect(changed).toEqual([]);
        store.close();
        fs.rmSync(ws, { recursive: true, force: true });
    }, 60_000);
});
