import { useEffect } from 'react';
import { toast } from 'sonner';

/**
 * A dialog takes over from the notices shown before it opened: a toast left
 * over from the action that led here would otherwise sit on the dialog's
 * title or actions. Toasts raised while the dialog is open still show.
 */
/* Render it inside the dialog's content, which mounts only while it is open. */
export function DismissToastsOnOpen() {
  useEffect(() => {
    toast.dismiss();
  }, []);
  return null;
}
