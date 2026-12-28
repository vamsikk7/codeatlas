import * as path from 'path';

/**
 * Directory that holds a workspace's CodeAtlas state (state.db, locks, overlay
 * state). `storageDirName` is normally a name such as `.codeatlas` or
 * `.codeatlas-sa`, joined onto the workspace root. An ABSOLUTE path is used
 * as-is (F19, 2026-12-28): `--storage-dir /tmp/x` used to create
 * `<workspace>/tmp/x` inside the user's repository.
 */
export function resolveStorageDir(workspaceRoot: string, storageDirName: string): string {
    return path.isAbsolute(storageDirName) ? storageDirName : path.join(workspaceRoot, storageDirName);
}
