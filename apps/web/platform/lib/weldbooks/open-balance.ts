/** What is still to be paid on a document: nothing on a cancelled one, whatever its stored balance says. */
export function openBalance(document: Readonly<{ status?: string | null; balanceDue?: string | null }>): string {
  return document.status === 'cancelled' ? '0' : (document.balanceDue ?? '0');
}
