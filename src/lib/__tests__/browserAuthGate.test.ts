import { describe, it, expect } from 'vitest';
import { workspaceAuthFields } from '../browserAuthGate';

describe('browserAuthGate — workspaceAuthFields (chip/gate ⟺ getUser invariant)', () => {
    // Regression guard for the VSIX bug where workspaceInfo sent a hardcoded
    // isAuthenticated:true (activation flag) while the diagram gate read
    // getUser()===null — the browser view showed a "Signed in" chip + enabled
    // cards while every diagram was blocked. Both surfaces now derive their
    // auth fields here, so `isAuthenticated` can never be true without a user.

    it('signed out (null/undefined user) → isAuthenticated false, NO identity fields', () => {
        for (const u of [null, undefined]) {
            const f = workspaceAuthFields(u);
            expect(f.isAuthenticated).toBe(false);
            expect(f.userEmail).toBeUndefined();
            expect(f.userId).toBeUndefined();
            expect(f.userFirstName).toBeUndefined();
            expect(f.userLastName).toBeUndefined();
        }
    });

    it('signed in → isAuthenticated true, identity carried through', () => {
        const f = workspaceAuthFields({ userId: 'user_123', email: 'a@b.com', firstName: 'Ada', lastName: 'Lovelace' });
        expect(f.isAuthenticated).toBe(true);
        expect(f.userId).toBe('user_123');
        expect(f.userEmail).toBe('a@b.com');
        expect(f.userFirstName).toBe('Ada');
        expect(f.userLastName).toBe('Lovelace');
    });

    it('INVARIANT: isAuthenticated is true iff an identity is present', () => {
        // The exact contradiction the bug produced (authenticated with no user)
        // is unrepresentable through this function.
        expect(workspaceAuthFields({ userId: 'u1' }).isAuthenticated).toBe(true);
        expect(workspaceAuthFields(null).isAuthenticated).toBe(false);
        const signedIn = workspaceAuthFields({ userId: 'u1', email: 'e@x.io' });
        expect(signedIn.isAuthenticated).toBe(!!signedIn.userId);
        const signedOut = workspaceAuthFields(null);
        expect(signedOut.isAuthenticated).toBe(!!signedOut.userId);
    });
});
