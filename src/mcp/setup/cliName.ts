/**
 * How to run this CLI again (F68, 2027-01-02): always `npx -y @codeatlas/mcp`. Setup and doctor used to print
 * `codeatlas-mcp …`, which does not exist for npx users, nor after a local `npm install --save-dev` (the bin sits in
 * node_modules/.bin, not on PATH). The npx form works in every case: through npx, after a local install (npx uses
 * it) and after a global one. The bare `npx codeatlas-mcp` would look up an unscoped package of that name on npm.
 */
export function cliCommand(): string {
    return 'npx -y @codeatlas/mcp';
}
