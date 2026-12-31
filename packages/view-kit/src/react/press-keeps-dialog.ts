/**
 * Whether a press outside a dialog leaves it open: the press is on something that belongs to
 * what the dialog shows, such as a tutorial running on it (`data-keeps-dialog`, or the class
 * where only a class can be given, as on a toast).
 */
export function pressKeepsDialog(target: EventTarget | null): boolean {
  return (
    target instanceof Element && Boolean(target.closest('[data-keeps-dialog], .keeps-dialog'))
  );
}
