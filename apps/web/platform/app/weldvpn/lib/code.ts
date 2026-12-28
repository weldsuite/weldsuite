/** A typed or pasted code as WeldVPN shows it: `ABCD-EFGH`. */
export function formatVpnCode(raw: string): string {
  const code = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}
