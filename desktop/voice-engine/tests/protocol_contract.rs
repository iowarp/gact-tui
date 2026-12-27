use clio_voice::engine::{run_session_loop, RecognizerBackend};
use clio_voice::protocol::{
    read_helper_message, read_host_message, write_helper_message, write_host_message,
    HelperMessage, HostMessage, TAG_AUDIO,
};
use clio_voice::vocab::{generate_bpe_vocab, sanitize_hotwords, TokenAlphabet};
use std::io::Cursor;
use std::path::Path;

fn english_test_tokens() -> String {
    let mut lines = vec![
        "<unk> 0".to_string(),
        "\u{2581} 1".to_string(),
        "\u{2581}th 2".to_string(),
        "\u{2581}CLIO 3".to_string(),
    ];
    let mut id = 4;
    for ch in ('a'..='z').chain('A'..='Z').chain('0'..='9') {
        lines.push(format!("{ch} {id}"));
        id += 1;
    }
    for ch in ['-', '\'', '.'] {
        lines.push(format!("{ch} {id}"));
        id += 1;
    }
    lines.push(format!("<blk> {id}"));
    lines.join("\n")
}

#[test]
fn host_and_helper_frames_round_trip() {
    let host_messages = vec![
        HostMessage::Load {
            folder: "/models/en".to_string(),
            threads: 4,
        },
        HostMessage::Begin {
            id: 7,
            language: Some("en".to_string()),
            hotwords: vec!["CLIO".to_string(), "iowarp".to_string()],
            boost_score: 2.0,
        },
        HostMessage::Audio(vec![-32768, -1, 0, 1, 32767]),
        HostMessage::End { id: 7 },
        HostMessage::Drop { id: 8 },
    ];

    let mut wire = Vec::new();
    for msg in &host_messages {
        write_host_message(&mut wire, msg).expect("write host frame");
    }

    let mut reader = Cursor::new(wire);
    let mut decoded = Vec::new();
    while let Some(msg) = read_host_message(&mut reader).expect("read host frame") {
        decoded.push(msg);
    }
    assert_eq!(decoded, host_messages);

    let helper_messages = vec![
        HelperMessage::Ready {},
        HelperMessage::Text {
            id: 7,
            text: "hello".to_string(),
        },
        HelperMessage::Done {
            id: 7,
            text: "hello world".to_string(),
        },
        HelperMessage::Failed {
            reason: "missing model".to_string(),
        },
    ];

    let mut helper_wire = Vec::new();
    for msg in &helper_messages {
        write_helper_message(&mut helper_wire, msg).expect("write helper frame");
    }
    let mut helper_reader = Cursor::new(helper_wire);
    let mut helper_decoded = Vec::new();
    while let Some(msg) = read_helper_message(&mut helper_reader).expect("read helper frame") {
        helper_decoded.push(msg);
    }
    assert_eq!(helper_decoded, helper_messages);
}

#[test]
fn rejects_corrupt_frames_cleanly() {
    // Truncated header
    let mut trunc = Cursor::new(vec![0x01, 0x00]);
    assert!(read_host_message(&mut trunc).is_err());

    // Odd-byte audio payload
    let mut odd_audio = Vec::new();
    odd_audio.extend_from_slice(&3u32.to_le_bytes());
    odd_audio.push(TAG_AUDIO);
    odd_audio.extend_from_slice(&[0x01, 0x02, 0x03]);
    assert!(read_host_message(&mut Cursor::new(odd_audio)).is_err());

    // Oversized frame header
    let mut huge = Vec::new();
    huge.extend_from_slice(&(u32::MAX).to_le_bytes());
    huge.push(TAG_AUDIO);
    assert!(read_host_message(&mut Cursor::new(huge)).is_err());
}

#[test]
fn hotwords_sanitizer_drops_unspellable_strips_accents_and_blocks_cpp_abort_syntax() {
    let alphabet = TokenAlphabet::parse(&english_test_tokens());

    let raw_terms = vec![
        "CLIO".to_string(),
        "café".to_string(),
        "Müller".to_string(),
        "Søren".to_string(),
        "α-particle".to_string(), // Greek alpha missing -> drop only this term
        "Hermes (v2)".to_string(), // parentheses missing -> drop only this term
        "bad #tag".to_string(),   // leading # neutralized to space -> "bad tag"
        "crash :notanumber".to_string(), // leading : neutralized to space -> "crash notanumber"
        "foo/bar\nbaz".to_string(), // / and \n neutralized -> "foo bar baz"
        "rocket 🚀".to_string(),  // emoji missing -> drop only this term
        "tilde~word".to_string(), // ~ missing -> drop only this term
        "   ".to_string(),        // whitespace only -> ignored
    ];
    let original_snapshot = raw_terms.clone();

    let sanitized = sanitize_hotwords(&raw_terms, &alphabet, 1.8);
    // Original list must remain untouched.
    assert_eq!(raw_terms, original_snapshot);

    assert_eq!(
        sanitized.kept,
        vec![
            "CLIO",
            "cafe",
            "Muller",
            "Soren",
            "bad tag",
            "crash notanumber",
            "foo bar baz",
        ]
    );
    assert_eq!(
        sanitized.dropped,
        vec!["α-particle", "Hermes (v2)", "rocket 🚀", "tilde~word"]
    );
    assert_eq!(
        sanitized.wire,
        "CLIO :1.8/cafe :1.8/Muller :1.8/Soren :1.8/bad tag :1.8/crash notanumber :1.8/foo bar baz :1.8"
    );

    // Verify every `/`-separated clause ends with a valid finite ` :<float>` and contains no unguarded ` :` earlier.
    for clause in sanitized.wire.split('/') {
        let parts: Vec<&str> = clause.split_whitespace().collect();
        let score_part = parts.last().expect("score token");
        assert!(score_part.starts_with(':'));
        let parsed: f32 = score_part[1..].parse().expect("finite boost float");
        assert!(parsed.is_finite());
        for earlier in &parts[..parts.len() - 1] {
            assert!(!earlier.starts_with(':'));
            assert!(!earlier.starts_with('#'));
            assert!(!earlier.starts_with('@'));
        }
    }

    // Strength 0 (boost_score <= 0) disables hotwords completely.
    let disabled = sanitize_hotwords(&raw_terms, &alphabet, 0.0);
    assert!(disabled.wire.is_empty());
    assert!(disabled.kept.is_empty());
}

#[test]
fn hotwords_sanitizer_preserves_accents_when_model_has_accented_tokens() {
    let mut tokens = english_test_tokens();
    tokens.push_str("\né 500\nñ 501\n");
    let alphabet = TokenAlphabet::parse(&tokens);

    let sanitized = sanitize_hotwords(&["café".to_string(), "España".to_string()], &alphabet, 2.0);
    assert_eq!(sanitized.kept, vec!["café", "España"]);
    assert_eq!(sanitized.wire, "café :2.0/España :2.0");
}

#[test]
fn generate_bpe_vocab_skips_blank_and_orders_descending() {
    let tokens = "<unk> 0\n\u{2581} 1\n\u{2581}th 2\n<blk> 3\n";
    let vocab = generate_bpe_vocab(tokens);
    assert_eq!(vocab, "<unk>\t-1\n\u{2581}\t-2\n\u{2581}th\t-3\n");

    // Line 2 `▁th` maps directly to `▁th\t-2` as specified in the plan.
    let plan_example = "<unk> 0\n\u{2581}th 1\n<blk> 2\n";
    assert_eq!(
        generate_bpe_vocab(plan_example),
        "<unk>\t-1\n\u{2581}th\t-2\n"
    );
}

struct FakeBackend {
    loaded: bool,
    last_language: Option<String>,
    last_hotwords: String,
    samples_seen: usize,
    active: bool,
}

impl FakeBackend {
    fn new() -> Self {
        Self {
            loaded: false,
            last_language: None,
            last_hotwords: String::new(),
            samples_seen: 0,
            active: false,
        }
    }
}

impl RecognizerBackend for FakeBackend {
    fn load(&mut self, folder: &Path, _threads: u32) -> Result<TokenAlphabet, String> {
        if folder == Path::new("/missing") {
            return Err("folder not found".to_string());
        }
        self.loaded = true;
        Ok(TokenAlphabet::parse(&english_test_tokens()))
    }

    fn begin(&mut self, language: Option<&str>, sanitized_hotwords: &str) -> Result<(), String> {
        if !self.loaded {
            return Err("not loaded".to_string());
        }
        self.active = true;
        self.samples_seen = 0;
        self.last_language = language.map(ToString::to_string);
        self.last_hotwords = sanitized_hotwords.to_string();
        Ok(())
    }

    fn accept_pcm_i16(&mut self, samples: &[i16]) -> Result<Option<String>, String> {
        if !self.active {
            return Err("no active stream".to_string());
        }
        self.samples_seen += samples.len();
        if self.samples_seen >= 3200 {
            Ok(Some("hello clio".to_string()))
        } else if self.samples_seen >= 1600 {
            Ok(Some("hello".to_string()))
        } else {
            Ok(Some(String::new()))
        }
    }

    fn finish(&mut self) -> Result<String, String> {
        self.active = false;
        Ok(format!("final({})", self.samples_seen))
    }

    fn drop_stream(&mut self) {
        self.active = false;
    }
}

#[test]
fn session_loop_handles_load_stream_dedup_end_and_drop() {
    let mut input = Vec::new();
    // 1. Failed load
    write_host_message(
        &mut input,
        &HostMessage::Load {
            folder: "/missing".to_string(),
            threads: 2,
        },
    )
    .unwrap();
    // 2. Successful load
    write_host_message(
        &mut input,
        &HostMessage::Load {
            folder: "/models/en".to_string(),
            threads: 4,
        },
    )
    .unwrap();
    // 3. Begin with dangerous + unspellable hotwords
    write_host_message(
        &mut input,
        &HostMessage::Begin {
            id: 1,
            language: Some("es".to_string()),
            hotwords: vec!["CLIO".to_string(), "bad :oops".to_string(), "α".to_string()],
            boost_score: 2.0,
        },
    )
    .unwrap();
    // 4. Three audio chunks: first reaches "hello", second stays "hello" (deduped), third reaches "hello clio"
    write_host_message(&mut input, &HostMessage::Audio(vec![100; 1600])).unwrap();
    write_host_message(&mut input, &HostMessage::Audio(vec![100; 400])).unwrap();
    write_host_message(&mut input, &HostMessage::Audio(vec![100; 1600])).unwrap();
    // 5. End session 1
    write_host_message(&mut input, &HostMessage::End { id: 1 }).unwrap();
    // 6. Begin session 2 and drop it before End
    write_host_message(
        &mut input,
        &HostMessage::Begin {
            id: 2,
            language: None,
            hotwords: vec![],
            boost_score: 0.0,
        },
    )
    .unwrap();
    write_host_message(&mut input, &HostMessage::Drop { id: 2 }).unwrap();
    write_host_message(&mut input, &HostMessage::End { id: 2 }).unwrap();

    let mut output = Vec::new();
    let mut backend = FakeBackend::new();
    run_session_loop(&mut Cursor::new(input), &mut output, &mut backend).expect("session loop");

    let mut out_reader = Cursor::new(output);
    let mut responses = Vec::new();
    while let Some(msg) = read_helper_message(&mut out_reader).expect("decode helper frame") {
        responses.push(msg);
    }

    assert_eq!(
        responses,
        vec![
            HelperMessage::Failed {
                reason: "folder not found".to_string(),
            },
            HelperMessage::Ready {},
            HelperMessage::Text {
                id: 1,
                text: "hello".to_string(),
            },
            HelperMessage::Text {
                id: 1,
                text: "hello clio".to_string(),
            },
            HelperMessage::Done {
                id: 1,
                text: "final(3600)".to_string(),
            },
        ]
    );
}
