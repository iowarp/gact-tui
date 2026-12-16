const liveTexts = new Map<string, string>();
const liveListeners = new Map<string, Set<() => void>>();

export const setLiveStreamingText = (key: string, text: string) => {
  if (liveTexts.get(key) === text) return;
  liveTexts.set(key, text);
  liveListeners.get(key)?.forEach((fn) => fn());
};
export const clearLiveStreamingText = (key: string) => {
  if (liveTexts.delete(key)) liveListeners.get(key)?.forEach((fn) => fn());
};
export const getLiveStreamingText = (key: string) => liveTexts.get(key);
export const subscribeLiveStreamingText = (key: string, listener: () => void) => {
  const set = liveListeners.get(key) ?? liveListeners.set(key, new Set()).get(key)!;
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) liveListeners.delete(key);
  };
};

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/u;
const STANDALONE_MATH = /^ {0,3}\$\$[ \t]*$/u;

const closesFence = (line: string, char: string, len: number) => {
  const s = line.replace(/^ {0,3}/u, '').trimEnd();
  return s.length >= len && s === char.repeat(s.length);
};

type FenceState = { char: string; len: number; language: string; bodyStart: number };
let lastSplit: { text: string; blockStart: number; completed: string[] } | null = null;

/** Split streaming markdown into completed blocks plus an open tail or open fenced code block. */
export function splitStreamingMarkdown(text: string, streaming: boolean) {
  if (!text) return { completed: [] as string[], tail: '', openFence: null as { language: string; code: string } | null };

  // Incremental fast path: resume from the last completed block boundary while text appends.
  const canResume =
    streaming &&
    lastSplit !== null &&
    lastSplit.blockStart > 0 &&
    text.length >= lastSplit.text.length &&
    text.startsWith(lastSplit.text.slice(0, lastSplit.blockStart));
  const completed = canResume ? lastSplit!.completed.slice() : [];
  let blockStart = canResume ? lastSplit!.blockStart : 0;
  let fence: FenceState | null = null;
  let inMath = false;

  const flush = (end: number, next = end) => {
    const chunk = text.slice(blockStart, end).trim();
    if (chunk) completed.push(chunk);
    blockStart = next;
  };

  for (let pos = blockStart; pos < text.length; ) {
    const nl = text.indexOf('\n', pos);
    const hasNewline = nl >= 0;
    const nextPos = hasNewline ? nl + 1 : text.length;
    const line = text.slice(pos, hasNewline ? nl : text.length).replace(/\r$/u, '');

    if (fence) {
      if ((hasNewline || !streaming) && closesFence(line, fence.char, fence.len)) {
        fence = null;
        if (hasNewline) flush(nextPos);
      }
    } else if (inMath) {
      if (STANDALONE_MATH.test(line)) {
        inMath = false;
        if (hasNewline) flush(nextPos);
      }
    } else {
      const open = FENCE_OPEN.exec(line);
      if (open && !(open[1]![0] === '`' && open[2]!.includes('`'))) {
        if (pos > blockStart) flush(pos);
        fence = {
          char: open[1]![0]!,
          len: open[1]!.length,
          language: open[2]!.trim().split(/\s+/u)[0] ?? '',
          bodyStart: nextPos,
        };
      } else if (STANDALONE_MATH.test(line)) {
        if (pos > blockStart) flush(pos);
        inMath = true;
      } else if (hasNewline && /^[ \t]*$/u.test(line)) {
        flush(pos, nextPos);
      }
    }
    pos = nextPos;
  }

  if (!streaming) {
    flush(text.length);
    return { completed, tail: '', openFence: null };
  }
  lastSplit = { text, blockStart, completed };
  if (fence) return { completed, tail: '', openFence: { language: fence.language, code: text.slice(fence.bodyStart) } };
  return { completed, tail: text.slice(blockStart).trimStart(), openFence: null };
}
