/**
 * A session stream reconnected or reported a gap: a request event may have been
 * missed, so every viewer reports now and claims anything still waiting for it.
 * Live renderers (such as WebGL mesh viewports) can also listen for
 * `A2UI_VIEWERS_RECONNECTED_EVENT` to repaint or retry failed artifact reads.
 */
export const A2UI_VIEWERS_RECONNECTED_EVENT = 'clio:a2ui-viewers-reconnected';
