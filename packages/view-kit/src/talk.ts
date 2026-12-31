import type { View } from './client.js';

/** What a talk button says; the page's own words, in the person's language. */
export interface TalkWords {
  talk: string;
  /** While CLIO listens. */
  done: string;
}

/**
 * A button that has CLIO listen, and takes the words when pressed again. Put it where you want it.
 *
 * `aria-pressed` says that it listens, for the page's own style. The page decides where it goes:
 * `document.body.append(talkButton(view, { heard: () => face.hush() }))`.
 *
 * @param on.start CLIO listens now: a page that talks falls silent.
 * @param on.heard What became of the words.
 * @param on.failed It could not listen, with a sentence for the person.
 */
export function talkButton(
  view: Pick<View, 'listen' | 'stopListening' | 'offers'>,
  {
    words = { talk: 'Talk', done: 'Done' },
    ...on
  }: {
    words?: TalkWords;
    start?: () => void;
    heard?: (outcome: Awaited<ReturnType<View['listen']>>) => void;
    failed?: (message: string) => void;
  } = {},
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'clio-talk';
  // Without a conversation there is nobody to talk to.
  button.hidden = !view.offers('clio/listen');
  const show = (listens: boolean) => {
    button.setAttribute('aria-pressed', String(listens));
    button.textContent = listens ? words.done : words.talk;
  };
  show(false);
  let listens = false;
  button.addEventListener('click', () => {
    if (listens) {
      void view.stopListening();
      return;
    }
    listens = true;
    show(true);
    on.start?.();
    view
      .listen()
      .then(
        (outcome) => on.heard?.(outcome),
        (error: Error) => on.failed?.(error.message),
      )
      .finally(() => {
        listens = false;
        show(false);
      });
  });
  return button;
}
