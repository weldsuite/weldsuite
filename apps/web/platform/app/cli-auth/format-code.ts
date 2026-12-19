/** `abcd ef12` → `ABCD-EF12`, the way `weld login` shows the code in the terminal. */
export function formatCliCode(raw: string): string {
  const clean = raw.toUpperCase().replaceAll(/[^A-Z0-9]/g, '').slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}
