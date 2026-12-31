import type { ViewResult } from '@clio/core/v3';

type AnswerNow = NonNullable<ViewResult<'clio/answer'>['answer']>;

/** What the agent has written so far of one answer. */
export interface Answer {
  /** Another one is another answer. */
  id: string;
  /** All of its text, one paragraph for each time it wrote. */
  text: string;
  /** What was added to the text since the last time, to read aloud as it comes. */
  added: string;
  /** Its visible thinking, when that was asked for. */
  thinking: string;
  addedThinking: string;
  /** Something the page has was replaced, as when a behavior revised the answer. */
  revised: boolean;
  /** It is whole, or was stopped. */
  ended: boolean;
}

/** Puts the pieces of an answer together again. */
export class Answers {
  private id = '';
  private parts = new Map<string, { kind: 'text' | 'thinking'; text: string }>();

  public constructor(private readonly changed: (answer: Answer) => void) {}

  public take({ id, parts, ended }: AnswerNow): void {
    if (id !== this.id) {
      this.id = id;
      this.parts = new Map();
    }
    let revised = false;
    const added = { text: '', thinking: '' };
    for (const { id: part, kind, start, text } of parts) {
      const had = this.parts.get(part)?.text;
      revised ||= start < (had?.length ?? 0);
      // Between two times it wrote, a line of its own: the words do not run together.
      if (had === undefined && this.all(kind)) added[kind] += '\n\n';
      added[kind] += text;
      this.parts.set(part, { kind, text: (had ?? '').slice(0, start) + text });
    }
    this.changed({
      id,
      text: this.all('text'),
      added: added.text,
      thinking: this.all('thinking'),
      addedThinking: added.thinking,
      revised,
      ended,
    });
  }

  private all(kind: 'text' | 'thinking'): string {
    return [...this.parts.values()]
      .filter((part) => part.kind === kind)
      .map(({ text }) => text)
      .join('\n\n');
  }
}
