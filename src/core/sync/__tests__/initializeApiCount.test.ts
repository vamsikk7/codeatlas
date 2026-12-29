/**
 * F36 (2026-12-29): the apiCount that initialize() reports must be the number
 * of entry points it actually stored.
 *
 * The count was kept by hand: incremented as entries were detected and only
 * sometimes decremented when a later pass removed them. The mobile pass that
 * drops non-screen @Composable components never decremented it, so on the
 * kotlin-android corpus repo initialize() reported 302 APIs while the index
 * held 98. That number feeds the "Ready — N APIs" message, analytics and the
 * verify:real baseline.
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

function write(root: string, rel: string, content: string): void {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
}

describe('initialize() apiCount equals the stored index (F36)', () => {
    it('does not count @Composable components that the mobile pass drops', async () => {
        const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f36-compose-'));
        write(ws, 'settings.gradle.kts', 'rootProject.name = "demo"\ninclude(":app")\n');
        write(ws, 'app/build.gradle.kts', `
plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
dependencies { implementation("androidx.compose.ui:ui:1.6.0"); implementation("androidx.navigation:navigation-compose:2.7.0") }
`);
        write(ws, 'app/src/main/java/com/example/demo/HomeScreen.kt', `
package com.example.demo
import androidx.compose.runtime.Composable

@Composable
fun HomeScreen() { PostCard() }

@Composable
fun PostCard() { }

@Composable
fun JumpToBottom() { }
`);
        const store = new SnapshotStore(ws);
        await store.load();
        const result = await new SyncOrchestrator(ws, store, new CommentStore([])).initialize();

        const stored = Object.keys(store.getWorking().apiIndex).length;
        const handlers = Object.values(store.getWorking().apiIndex).map((a) => a.handlerName);
        expect(handlers).toContain('HomeScreen');
        expect(handlers).not.toContain('PostCard');
        expect(result.apiCount).toBe(stored);
        store.close();
        fs.rmSync(ws, { recursive: true, force: true });
    }, 60_000);
});
