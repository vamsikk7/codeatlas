/**
 * The text of an MCP tool or resource result (F65, 2027-01-02).
 *
 * Compact JSON: the calling agent pays for every byte it reads, and the indented
 * form (`JSON.stringify(x, null, 2)`) was 1.5 to 2 times larger for the same data.
 * `CODEATLAS_MCP_PRETTY_JSON=1` keeps the indented form for people reading raw
 * output. Read on every call, so a test or a debugging session can flip it.
 */
export function jsonText(value: unknown): string {
    return process.env.CODEATLAS_MCP_PRETTY_JSON === '1' ? JSON.stringify(value, null, 2) : JSON.stringify(value);
}
