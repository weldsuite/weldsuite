/** Gives the keyboard back to the sheet: its editor takes every key while the grid is in use. */
export function focusSheet(): void {
  document.querySelector<HTMLTextAreaElement>('textarea[data-sheet-editor]')?.focus({ preventScroll: true });
}

/**
 * For a toolbar menu that closes (`onCloseAutoFocus`): the keyboard goes to
 * the sheet, not to the menu's button, so undo, the arrows and typing work
 * right away. Unless something has it already: a dialog the menu opened, or
 * the field that was clicked to close it.
 */
export function returnToSheet(event: Event): void {
  event.preventDefault();
  if (!document.activeElement || document.activeElement === document.body) focusSheet();
}
