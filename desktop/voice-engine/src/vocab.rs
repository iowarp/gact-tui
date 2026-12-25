//! Defensive hotwords sanitization and `tokens.txt` / `bpe.vocab` helpers.
//!
//! Two `sherpa-onnx` C++ invariants are enforced here before any hotword list
//! reaches `OnlineRecognizer::create_stream_with_hotwords`:
//!
//! 1. **All-or-nothing OOV failure**: a single unspellable character in one
//!    hotword causes `sherpa_onnx::EncodeHotwords` to return `false` and skip
//!    the *entire* list. We sanitize a copy of every term against the active
//!    model's `tokens.txt` (stripping accents when the accented form has no
//!    token, and dropping any term that still contains characters absent from
//!    `tokens.txt`, such as `α`, `(`, `)`, `#`, `~`, or emojis).
//! 2. **Uncaught `std::stof` abort**: in `sherpa-onnx`, `/` splits hotwords,
//!    and a whitespace-prefixed `:` or `#` followed by a non-number calls
//!    `std::stof` without catching exceptions, aborting the process. We
//!    neutralize `/`, `\r`, `\n`, and leading `:`, `#`, `@` tokens before
//!    formatting valid terms as `"{cleaned} :{score:.1}"` joined by `"/"`.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// SentencePiece word-boundary marker (`U+2581`).
const SPIECE_UNDERLINE: char = '\u{2581}';

/// Spellable token inventory extracted from a model's `tokens.txt`.
#[derive(Debug, Clone, Default)]
pub struct TokenAlphabet {
    /// Exact non-special token strings (e.g. `"▁CLIO"`, `"▁th"`, `"a"`).
    full_tokens: HashSet<String>,
    /// Single characters valid at the start of a word (either `"▁<c>"` or `"<c>"`).
    start_chars: HashSet<char>,
    /// Single characters valid mid-word (`"<c>"`).
    inner_chars: HashSet<char>,
}

impl TokenAlphabet {
    /// Load and parse a `tokens.txt` file from disk.
    pub fn from_file(path: &Path) -> io::Result<Self> {
        let contents = fs::read_to_string(path)?;
        Ok(Self::parse(&contents))
    }

    /// Parse `tokens.txt` contents (`<token> <id>` per line).
    pub fn parse(contents: &str) -> Self {
        let mut alphabet = Self::default();
        let mut has_standalone_underline = false;

        for line in contents.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Some((token, _id)) = split_token_line(trimmed) else {
                continue;
            };
            if is_special_token(token) {
                continue;
            }
            if token == "\u{2581}" {
                has_standalone_underline = true;
            }
            alphabet.full_tokens.insert(token.to_string());

            if let Some(rest) = token.strip_prefix(SPIECE_UNDERLINE) {
                let mut chars = rest.chars();
                if let (Some(ch), None) = (chars.next(), chars.next()) {
                    alphabet.start_chars.insert(ch);
                }
            } else {
                let mut chars = token.chars();
                if let (Some(ch), None) = (chars.next(), chars.next()) {
                    alphabet.inner_chars.insert(ch);
                }
            }
        }

        // If `▁` itself is a standalone piece, any inner single-char token can
        // also begin a word as `▁` + `<c>`.
        if has_standalone_underline {
            for &ch in &alphabet.inner_chars {
                alphabet.start_chars.insert(ch);
            }
        }

        alphabet
    }

    /// Check whether a single character is spellable at word start (`is_start`) or mid-word.
    fn allows_char(&self, ch: char, is_start: bool) -> bool {
        if is_start {
            self.start_chars.contains(&ch) || self.inner_chars.contains(&ch)
        } else {
            self.inner_chars.contains(&ch)
        }
    }

    /// Check whether a whole whitespace-delimited word can be represented
    /// verbatim by `tokens.txt`.
    fn has_whole_word_token(&self, word: &str) -> bool {
        let prefixed = format!("{SPIECE_UNDERLINE}{word}");
        self.full_tokens.contains(&prefixed) || self.full_tokens.contains(word)
    }
}

/// Output of sanitizing a vocabulary list against a model's `tokens.txt`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SanitizedHotwords {
    /// Wire string ready for `OnlineRecognizer::create_stream_with_hotwords`.
    /// Empty when no terms survive or when boosting is disabled.
    pub wire: String,
    /// Cleaned terms that were retained (in order, deduplicated).
    pub kept: Vec<String>,
    /// Original raw terms dropped because they were empty or unspellable.
    pub dropped: Vec<String>,
}

/// Sanitize a list of vocabulary terms for `sherpa-onnx` without mutating caller data.
pub fn sanitize_hotwords(
    terms: &[String],
    alphabet: &TokenAlphabet,
    boost_score: f32,
) -> SanitizedHotwords {
    if !boost_score.is_finite() || boost_score <= 0.0 || terms.is_empty() {
        return SanitizedHotwords {
            wire: String::new(),
            kept: Vec::new(),
            dropped: Vec::new(),
        };
    }

    let clamped_boost = boost_score.clamp(0.1, 10.0);
    let mut kept = Vec::new();
    let mut dropped = Vec::new();
    let mut seen = HashSet::new();

    for raw in terms {
        match sanitize_single_term(raw, alphabet) {
            Some(cleaned) => {
                if seen.insert(cleaned.clone()) {
                    kept.push(cleaned);
                }
            }
            None => {
                if !raw.trim().is_empty() {
                    dropped.push(raw.clone());
                }
            }
        }
    }

    let wire = kept
        .iter()
        .map(|term| format!("{term} :{clamped_boost:.1}"))
        .collect::<Vec<_>>()
        .join("/");

    SanitizedHotwords {
        wire,
        kept,
        dropped,
    }
}

fn sanitize_single_term(raw: &str, alphabet: &TokenAlphabet) -> Option<String> {
    // Step 1: neutralize control separators (`/`, newlines, tabs) and
    // whitespace-prefixed `:`, `#`, `@` which sherpa-onnx parses as score,
    // threshold (`std::stof`), or phrase markers.
    let mut neutralized = String::with_capacity(raw.len());
    let mut at_word_start = true;
    for ch in raw.chars() {
        match ch {
            '/' | '\r' | '\n' | '\t' | '\0' => {
                neutralized.push(' ');
                at_word_start = true;
            }
            c if c.is_whitespace() => {
                neutralized.push(' ');
                at_word_start = true;
            }
            ':' | '#' | '@' if at_word_start => {
                // Replace leading control sigil with space so sherpa-onnx can
                // never interpret the following characters as `std::stof(...)`.
                neutralized.push(' ');
                at_word_start = true;
            }
            other => {
                neutralized.push(other);
                at_word_start = false;
            }
        }
    }

    // Step 2: check/normalize every whitespace-delimited word against tokens.txt.
    let mut clean_words = Vec::new();
    for word in neutralized.split_whitespace() {
        if word.starts_with(':') || word.starts_with('#') || word.starts_with('@') {
            return None;
        }
        let clean_word = sanitize_word(word, alphabet)?;
        if !clean_word.is_empty() {
            clean_words.push(clean_word);
        }
    }

    if clean_words.is_empty() {
        return None;
    }

    Some(clean_words.join(" "))
}

fn sanitize_word(word: &str, alphabet: &TokenAlphabet) -> Option<String> {
    if alphabet.has_whole_word_token(word) {
        return Some(word.to_string());
    }

    let mut out = String::with_capacity(word.len());
    for (idx, ch) in word.chars().enumerate() {
        let is_start = idx == 0 && out.is_empty();
        // Never allow sherpa-onnx control markers even if present in tokens.txt.
        if is_start && matches!(ch, ':' | '#' | '@') {
            return None;
        }
        if ch == '/' {
            return None;
        }

        if alphabet.allows_char(ch, is_start) {
            out.push(ch);
            continue;
        }

        // Try stripping accents / folding Latin ligatures when the accented
        // character has no token in `tokens.txt`.
        let folded = strip_accents(ch);
        if folded.is_empty() {
            return None;
        }
        for (f_idx, f_ch) in folded.chars().enumerate() {
            let f_start = is_start && f_idx == 0;
            if alphabet.allows_char(f_ch, f_start) {
                out.push(f_ch);
            } else {
                // If the model is lowercase-only, allow exact lowercase fallback.
                let mut lower = f_ch.to_lowercase();
                if let (Some(lc), None) = (lower.next(), lower.next()) {
                    if lc != f_ch && alphabet.allows_char(lc, f_start) {
                        out.push(lc);
                        continue;
                    }
                }
                return None;
            }
        }
    }

    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn strip_accents(ch: char) -> String {
    match ch {
        'ß' => return "ss".to_string(),
        'ø' => return "o".to_string(),
        'Ø' => return "O".to_string(),
        'ł' => return "l".to_string(),
        'Ł' => return "L".to_string(),
        'đ' => return "d".to_string(),
        'Đ' => return "D".to_string(),
        'æ' => return "ae".to_string(),
        'Æ' => return "AE".to_string(),
        'œ' => return "oe".to_string(),
        'Œ' => return "OE".to_string(),
        _ => {}
    }

    let mut stripped = String::new();
    for piece in ch.nfd() {
        if !is_combining_mark(piece) {
            stripped.push(piece);
        }
    }
    stripped
}

/// Generate a `bpe.vocab` file from `tokens.txt` lines (`<token>\t-<line_number>`)
/// using 1-based line numbers (e.g. line 2 `▁th` -> `▁th\t-2`).
///
/// Matches SentencePiece's expected strictly negative descending merge priority
/// scores while skipping the appended CTC/transducer `<blk>` blank token.
pub fn generate_bpe_vocab(tokens_txt: &str) -> String {
    let mut out = String::new();
    for (line_idx, line) in tokens_txt.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((token, _id)) = split_token_line(trimmed) else {
            continue;
        };
        if token == "<blk>" {
            continue;
        }
        let line_number = line_idx + 1;
        out.push_str(token);
        out.push('\t');
        out.push('-');
        out.push_str(&line_number.to_string());
        out.push('\n');
    }
    out
}

fn split_token_line(line: &str) -> Option<(&str, &str)> {
    let mut parts = line.split_whitespace();
    let token = parts.next()?;
    let id = parts.next()?;
    Some((token, id))
}

fn is_special_token(token: &str) -> bool {
    token.starts_with('<') && token.ends_with('>') && token.len() >= 3
}
