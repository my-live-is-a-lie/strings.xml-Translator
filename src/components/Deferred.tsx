import React, { Suspense } from 'react';

/**
 * The Suspense boundary for one screen that loads on demand (a dialog, the editor, the table view).
 *
 * The fallback is empty on purpose: the screen is either a dialog that was closed a moment ago or a panel
 * that fills its own box, so showing a spinner or a placeholder would only add a flash to the page. The
 * boundary is per screen, so a chunk that is still downloading never replaces the app shell around it.
 */
export const Deferred: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Suspense fallback={null}>{children}</Suspense>
);
