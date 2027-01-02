import type { Code, Construct, State, Tokenizer } from 'micromark-util-types';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    clioDollarMath: 'clioDollarMath';
  }
}

const lineEnding = (code: Code) => code === -5 || code === -4 || code === -3;
const whitespace = (code: Code) =>
  code === 32 || code === -2 || code === -1 || lineEnding(code);

/** What TeX names and groups: a word in it is not one of a sentence. */
const TEX_WORDS = /\\[a-z]+\s*(?:\{[^{}]*\})?|\{[^{}]*\}/giu;
/** A word of a sentence: two letters or more with a space before. */
const WORD = /\s\p{L}{2,}/u;

/**
 * Whether the text between two dollars is a formula, and not what stands between two amounts of
 * money or two names of a shell. `next` is what follows the second dollar.
 *
 * A formula may begin with a digit, so an amount is told by what comes after it: a word, the end
 * of bold text, or a bracket that only opens ("$5 in (or $x$)").
 */
function isFormula(text: string, next: Code): boolean {
  if (next !== null && next > 32) {
    const after = String.fromCharCode(next);
    // $$ belongs to the double-dollar grammar; $20–$30 is a price range, and 3$\times$4 is none.
    if (after === '$' || (/\d/u.test(after) && !/\\[a-z]/iu.test(text))) return false;
    // $HOME/bin:$PATH
    if (/^[a-z_]{2}/iu.test(text) && /[a-z_]/iu.test(after)) return false;
  }
  if (!/^\d/u.test(text)) return true;
  return !WORD.test(text.replaceAll(TEX_WORDS, '')) && !/\*\*|[([]$/u.test(text);
}

/** Parse $math$ without treating currency amounts or code as a formula. */
export function inlineDollarMath(): Construct {
  const tokenize: Tokenizer = function (effects, ok, nok) {
    let text = '';
    const keep = (code: number) => {
      text += whitespace(code) ? ' ' : String.fromCharCode(code);
      effects.consume(code);
    };
    const start: State = (code) => {
      effects.enter('clioDollarMath');
      effects.consume(code);
      return opening;
    };
    const opening: State = (code) => {
      // Double dollars remain owned by the existing remark-math plugin.
      if (code === null || code === 36 || whitespace(code)) return nok(code);
      return content(code);
    };
    const content: State = (code) => {
      // Inline $math$ stays on one line, so text like "$task ...\n... $draft" is
      // prose. (A nested line-ending token would also leave no open token for the
      // next consume, which micromark rejects.) A backtick begins code, which a
      // dollar before it does not reach into.
      if (code === null || code === 96 || lineEnding(code)) return nok(code);
      if (code === 36) {
        // Reject this opener completely, so a later $formula$ still parses.
        if (!text || text.endsWith(' ')) return nok(code);
        effects.consume(code);
        return closing;
      }
      keep(code);
      return code === 92 ? escaped : content;
    };
    const escaped: State = (code) => {
      if (code === null || lineEnding(code)) return content(code);
      keep(code);
      return content;
    };
    const closing: State = (code) => {
      if (!isFormula(text, code)) return nok(code);
      effects.exit('clioDollarMath');
      return ok(code);
    };
    return start;
  };
  return { name: 'clioDollarMath', tokenize };
}
