import { useState } from 'react';

/**
 * False until `open` first turns true, then true for good.
 *
 * A dialog that mounts only when it is first opened keeps its code out of the startup bundle, and staying
 * mounted afterwards keeps its closing animation and its state exactly as they were when it was mounted
 * with the app. The update happens during the render that opens it (React's own pattern for adjusting
 * state when a prop changes), so the dialog is there in that same frame.
 */
export function useEverOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened;
}
