/**
 * How to run this CLI again, the way the user ran it (F68, 2027-01-02): `npx -y @codeatlas/mcp` when it runs
 * through npx (npm sets `npm_command=exec` for the process), else the installed bin `codeatlas-mcp`. Setup and
 * doctor used to print `codeatlas-mcp …` to npx users, for whom that command does not exist.
 */
export function cliCommand(env: NodeJS.ProcessEnv = process.env): string {
    return env.npm_command === 'exec' ? 'npx -y @codeatlas/mcp' : 'codeatlas-mcp';
}
