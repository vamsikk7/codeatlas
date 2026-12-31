import { describe, it, expect } from 'vitest';
import { normRoutePath, sameRoutePath, isUnprefixedTwin } from '../routeTwins';

describe('routeTwins (F50, F52)', () => {
    it('drops a trailing slash but keeps the root', () => {
        expect(normRoutePath('/api/products/')).toBe('/api/products');
        expect(normRoutePath('/api/products')).toBe('/api/products');
        expect(normRoutePath('/')).toBe('/');
        expect(normRoutePath('//')).toBe('/');
        expect(sameRoutePath('/api/', '/api')).toBe(true);
        expect(sameRoutePath('/api', '/apis')).toBe(false);
    });

    it('matches the unprefixed per-file copy of a prefixed route', () => {
        expect(isUnprefixedTwin('/api/v1/cities/:cityID', '/:cityID', '/:cityID')).toBe(true);
        expect(isUnprefixedTwin('/api/products', '/', '/api/products/')).toBe(true);
        expect(isUnprefixedTwin('/api/articles/feed', '/feed', '/feed')).toBe(true);
        expect(isUnprefixedTwin('/api/articles/feed', '/feed', '/other')).toBe(false);
    });

    it('treats a bare "/" as a twin only for a route on the group\'s own path', () => {
        expect(isUnprefixedTwin('/api/v1/cities', '', '/')).toBe(true);
        expect(isUnprefixedTwin('/api/v1/cities', '/', '/')).toBe(true);
        expect(isUnprefixedTwin('/api/status', '/status', '/')).toBe(false);
        expect(isUnprefixedTwin('/api/status', undefined, '/')).toBe(false);
        expect(isUnprefixedTwin('/', '/', '/')).toBe(true);
    });
});
