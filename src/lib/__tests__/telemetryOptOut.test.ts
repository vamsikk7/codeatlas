/**
 * D-2 (2026-12-28): telemetry is OPT-IN. One predicate is shared by every
 * telemetry surface (extension Mixpanel, MCP Mixpanel, Sentry in the extension
 * host, the MCP server and the webview), so the privacy claim in PRIVACY.md
 * ("nothing leaves your machine unless you turn telemetry on") holds for all of them.
 */
import { describe, it, expect } from 'vitest';
import { isTelemetryOff } from '../telemetryOptOut';

describe('isTelemetryOff (opt-in)', () => {
    it('is OFF when nothing is set', () => {
        expect(isTelemetryOff({})).toBe(true);
    });

    describe('CODEATLAS_TELEMETRY opts in', () => {
        for (const v of ['1', 'true', 'on', 'yes']) {
            it(`turns telemetry on with "${v}"`, () => {
                expect(isTelemetryOff({ CODEATLAS_TELEMETRY: v })).toBe(false);
            });
        }
        for (const v of ['0', 'false', 'off', 'no', '', 'maybe']) {
            it(`stays off with "${v}"`, () => {
                expect(isTelemetryOff({ CODEATLAS_TELEMETRY: v })).toBe(true);
            });
        }
        it('is case-insensitive and tolerates surrounding whitespace', () => {
            expect(isTelemetryOff({ CODEATLAS_TELEMETRY: '  ON  ' })).toBe(false);
            expect(isTelemetryOff({ CODEATLAS_TELEMETRY: 'True' })).toBe(false);
        });
    });

    describe('a caller setting opts in (the extension\'s codeatlas.telemetry.enabled)', () => {
        it('turns telemetry on when the setting is true', () => {
            expect(isTelemetryOff({}, true)).toBe(false);
        });
        it('stays off when the setting is false', () => {
            expect(isTelemetryOff({}, false)).toBe(true);
        });
    });

    describe('DO_NOT_TRACK always wins', () => {
        for (const v of ['1', 'true', 'yes']) {
            it(`keeps telemetry off on "${v}" even when opted in`, () => {
                expect(isTelemetryOff({ DO_NOT_TRACK: v, CODEATLAS_TELEMETRY: '1' })).toBe(true);
                expect(isTelemetryOff({ DO_NOT_TRACK: v }, true)).toBe(true);
            });
        }
        it('ignores non-affirmative DO_NOT_TRACK values', () => {
            expect(isTelemetryOff({ DO_NOT_TRACK: '0', CODEATLAS_TELEMETRY: '1' })).toBe(false);
        });
        it('CODEATLAS_TELEMETRY=0 turns it off even when a setting opted in', () => {
            expect(isTelemetryOff({ CODEATLAS_TELEMETRY: '0' }, true)).toBe(true);
        });
    });
});
