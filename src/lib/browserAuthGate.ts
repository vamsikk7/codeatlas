/**
 * Auth fields carried on the `workspaceInfo` payload for the localhost browser
 * view (VSIX `:7742` and the standalone `:7842`).
 *
 * There is no sign-in gate any more: CodeAtlas is fully local and every screen
 * works with no account (ops D-1, 2026-12-28). These fields only describe an
 * optional stored session. They decide nothing about access.
 */

/** Minimal shape of a stored Clerk session, as read from either auth service. */
export interface WorkspaceAuthUser {
    userId?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
}

/** The auth-related fields carried on every `workspaceInfo` payload. */
export interface WorkspaceAuthFields {
    isAuthenticated: boolean;
    userEmail?: string;
    userId?: string;
    userFirstName?: string;
    userLastName?: string;
}

/**
 * Single source of truth for the auth fields on a `workspaceInfo` payload,
 * shared by the extension (:7742) and the standalone (:7842) browser views.
 *
 * `isAuthenticated` is DERIVED from the presence of a user — it can never be
 * `true` without an accompanying identity. This is the invariant that keeps the
 * diagram gate (which reads `getUser()`) and the webview chip + gate banner
 * (which read `isAuthenticated`) from ever disagreeing. The extension used to
 * send a module-level flag hardcoded `true` at activation, which reported
 * signed-in while the gate blocked every diagram — routing both surfaces
 * through this function makes that class of drift impossible.
 */
export function workspaceAuthFields(user: WorkspaceAuthUser | null | undefined): WorkspaceAuthFields {
    return {
        isAuthenticated: !!user,
        userEmail: user?.email,
        userId: user?.userId,
        userFirstName: user?.firstName,
        userLastName: user?.lastName,
    };
}
