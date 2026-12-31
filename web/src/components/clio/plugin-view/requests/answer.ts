import type { Message, ViewParamsInput, ViewRequestId, ViewResult } from '@clio/core/v3';
import { followInBackground } from '@/lib/streaming/background-followers';
import { useLiveStore } from '@/store/live-store';

/**
 * `clio/answer`: what the agent writes in the view's conversation, passed on as the app has it
 * from its live stream. Text and visible thinking only: a tool's call and its result are blocks
 * of other kinds, which a page reads through its plugin's own functions.
 */

type Part = ViewParamsInput<'clio/answer/changed'>['parts'][number];
type Changed = ViewParamsInput<'clio/answer/changed'>;

interface Follow {
  thinking: boolean;
  /** The answer the page has, and the text of each of its parts. */
  id: string;
  sent: Map<string, string>;
  ended: boolean;
}

const kinds = { text: 'text', reasoning: 'thinking' } as const;

/** The text the agent wrote in a message, by part, in its order. */
function writtenIn(message: Message, thinking: boolean): Omit<Part, 'start'>[] {
  return message.blocks.flatMap((block) => {
    if (block.type !== 'text' && !(thinking && block.type === 'reasoning')) return [];
    const { id, text, type } = block as { id: string; text: string; type: keyof typeof kinds };
    return [{ id, kind: kinds[type], text }];
  });
}

function sharedStart(one: string, other: string): number {
  if (other.startsWith(one)) return one.length;
  let at = 0;
  while (at < one.length && one[at] === other[at]) at += 1;
  return at;
}

export class ViewAnswers {
  private readonly follows = new Map<ViewRequestId, Follow>();
  private messages: Readonly<Record<string, Message>> | undefined;
  private stop: (() => void) | undefined;

  constructor(
    private readonly sessionId: string | null,
    private readonly tell: (changed: Changed) => void,
  ) {}

  follow(request: ViewRequestId, thinking: boolean): ViewResult<'clio/answer'> {
    const follow: Follow = { thinking, id: '', sent: new Map(), ended: false };
    this.follows.set(request, follow);
    this.stop ??= this.watch();
    const message = this.newest(useLiveStore.getState().entities.messages);
    const now = message && this.since(follow, message);
    return { answer: now ?? null };
  }

  /** The page does not follow any more. */
  end(request: ViewRequestId): void {
    this.follows.delete(request);
    if (this.follows.size) return;
    this.stop?.();
    this.stop = undefined;
  }

  /** The page is gone. */
  clear(): void {
    for (const request of [...this.follows.keys()]) this.end(request);
  }

  private watch(): () => void {
    const stops = [
      useLiveStore.subscribe(({ entities }) => this.look(entities.messages)),
      followInBackground(),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }

  private look(messages: Readonly<Record<string, Message>>): void {
    if (messages === this.messages) return;
    this.messages = messages;
    const message = this.newest(messages);
    if (!message) return;
    for (const [request, follow] of this.follows) {
      const now = this.since(follow, message);
      if (now) this.tell({ request, ...now });
    }
  }

  private newest(messages: Readonly<Record<string, Message>>): Message | undefined {
    let found: Message | undefined;
    for (const message of Object.values(messages))
      if (
        message.session_id === this.sessionId &&
        message.role === 'assistant' &&
        (!found || message.created_at > found.created_at)
      )
        found = message;
    return found;
  }

  /** What the page does not have yet of `message`; nothing when it has it all. */
  private since(follow: Follow, message: Message): Omit<Changed, 'request'> | undefined {
    if (follow.id !== message.id) {
      follow.id = message.id;
      follow.sent = new Map();
      follow.ended = false;
    }
    const parts = writtenIn(message, follow.thinking).flatMap(({ id, kind, text }) => {
      const had = follow.sent.get(id);
      if (had === text || (had === undefined && !text)) return [];
      const start = sharedStart(had ?? '', text);
      follow.sent.set(id, text);
      return [{ id, kind, start, text: text.slice(start) }];
    });
    const ended = Boolean(message.completed_at);
    if (!parts.length && ended === follow.ended) return undefined;
    follow.ended = ended;
    return { id: message.id, parts, ended };
  }
}
