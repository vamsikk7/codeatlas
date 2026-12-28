import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import { resolveStorageDir } from '../storageDir';
import { SnapshotStore } from '../snapshotStore';

// F19 (2026-12-28): `--storage-dir /abs/path` used to be path.join'ed onto the
// workspace root, creating <workspace>/var/folders/.../store inside the user's
// repo instead of using the absolute directory.
describe('resolveStorageDir', () => {
    const ws = path.join(os.tmpdir(), 'ws');

    it('joins a plain directory name onto the workspace root (default behaviour)', () => {
        expect(resolveStorageDir(ws, '.codeatlas-sa')).toBe(path.join(ws, '.codeatlas-sa'));
    });

    it('uses an absolute path as-is instead of nesting it inside the workspace', () => {
        const abs = path.join(os.tmpdir(), 'elsewhere', 'store');
        expect(resolveStorageDir(ws, abs)).toBe(abs);
    });

    it('SnapshotStore puts state.db under an absolute storage dir, not inside the workspace', () => {
        const abs = path.join(os.tmpdir(), 'elsewhere', 'store');
        const store = new SnapshotStore(ws, { inMemoryOnly: true, storageDirName: abs });
        expect(store.getDbPath()).toBe(path.join(abs, 'state.db'));
    });
});
