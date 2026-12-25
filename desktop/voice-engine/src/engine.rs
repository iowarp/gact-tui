//! Recognizer session loop and `sherpa-onnx` streaming transducer backend.

use crate::protocol::{read_host_message, write_helper_message, HelperMessage, HostMessage};
use crate::vocab::{sanitize_hotwords, TokenAlphabet};
use std::io::{Read, Write};
use std::path::Path;

/// Sample rate expected by both Nemotron streaming models (16 kHz mono).
pub const SAMPLE_RATE: i32 = 16_000;

/// Trailing silence padded before `input_finished` (600 ms at 16 kHz) so the
/// 560 ms Nemotron chunk boundary flushes the final spoken word cleanly.
pub const TAIL_PADDING_SAMPLES: usize = 9_600;

/// Abstraction over the streaming speech recognizer so the framed protocol
/// loop can be verified with a deterministic fake backend as well as the real
/// `sherpa-onnx` runtime.
pub trait RecognizerBackend {
    fn load(&mut self, folder: &Path, threads: u32) -> Result<TokenAlphabet, String>;
    fn begin(&mut self, language: Option<&str>, sanitized_hotwords: &str) -> Result<(), String>;
    fn accept_pcm_i16(&mut self, samples: &[i16]) -> Result<Option<String>, String>;
    fn finish(&mut self) -> Result<String, String>;
    fn drop_stream(&mut self);
}

/// Drive the framed stdio protocol loop until stdin closes cleanly.
pub fn run_session_loop<R, W, B>(
    reader: &mut R,
    writer: &mut W,
    backend: &mut B,
) -> std::io::Result<()>
where
    R: Read,
    W: Write,
    B: RecognizerBackend,
{
    let mut alphabet: Option<TokenAlphabet> = None;
    let mut active_id: Option<u64> = None;
    let mut last_text = String::new();

    while let Some(message) = read_host_message(reader)? {
        match message {
            HostMessage::Load { folder, threads } => {
                backend.drop_stream();
                active_id = None;
                last_text.clear();

                match backend.load(Path::new(&folder), threads) {
                    Ok(loaded) => {
                        alphabet = Some(loaded);
                        write_helper_message(writer, &HelperMessage::Ready {})?;
                    }
                    Err(reason) => {
                        alphabet = None;
                        write_helper_message(writer, &HelperMessage::Failed { reason })?;
                    }
                }
            }
            HostMessage::Begin {
                id,
                language,
                hotwords,
                boost_score,
            } => {
                backend.drop_stream();
                active_id = None;
                last_text.clear();

                let Some(ref loaded_alphabet) = alphabet else {
                    write_helper_message(
                        writer,
                        &HelperMessage::Failed {
                            reason: "model is not loaded".to_string(),
                        },
                    )?;
                    continue;
                };

                let sanitized = sanitize_hotwords(&hotwords, loaded_alphabet, boost_score);
                let clean_lang = language.as_deref().map(str::trim).filter(|s| !s.is_empty());

                match backend.begin(clean_lang, &sanitized.wire) {
                    Ok(()) => {
                        active_id = Some(id);
                    }
                    Err(reason) => {
                        write_helper_message(writer, &HelperMessage::Failed { reason })?;
                    }
                }
            }
            HostMessage::Audio(samples) => {
                let Some(id) = active_id else {
                    continue;
                };
                if samples.is_empty() {
                    continue;
                }
                match backend.accept_pcm_i16(&samples) {
                    Ok(Some(text)) => {
                        let trimmed = text.trim().to_string();
                        if trimmed != last_text {
                            last_text = trimmed.clone();
                            write_helper_message(
                                writer,
                                &HelperMessage::Text { id, text: trimmed },
                            )?;
                        }
                    }
                    Ok(None) => {}
                    Err(reason) => {
                        backend.drop_stream();
                        active_id = None;
                        last_text.clear();
                        write_helper_message(writer, &HelperMessage::Failed { reason })?;
                    }
                }
            }
            HostMessage::End { id } => {
                if active_id != Some(id) {
                    continue;
                }
                active_id = None;
                last_text.clear();
                match backend.finish() {
                    Ok(text) => {
                        write_helper_message(
                            writer,
                            &HelperMessage::Done {
                                id,
                                text: text.trim().to_string(),
                            },
                        )?;
                    }
                    Err(reason) => {
                        write_helper_message(writer, &HelperMessage::Failed { reason })?;
                    }
                }
            }
            HostMessage::Drop { id } => {
                if active_id == Some(id) {
                    backend.drop_stream();
                    active_id = None;
                    last_text.clear();
                }
            }
        }
    }

    backend.drop_stream();
    Ok(())
}

/// Real `sherpa-onnx` Nemotron streaming transducer backend.
#[cfg(feature = "sherpa")]
pub struct SherpaBackend {
    recognizer: Option<sherpa_onnx::OnlineRecognizer>,
    stream: Option<sherpa_onnx::OnlineStream>,
    hotwords_enabled: bool,
    scratch_f32: Vec<f32>,
}

#[cfg(feature = "sherpa")]
impl Default for SherpaBackend {
    fn default() -> Self {
        Self {
            recognizer: None,
            stream: None,
            hotwords_enabled: false,
            scratch_f32: Vec::new(),
        }
    }
}

#[cfg(feature = "sherpa")]
impl RecognizerBackend for SherpaBackend {
    fn load(&mut self, folder: &Path, threads: u32) -> Result<TokenAlphabet, String> {
        self.stream = None;
        self.recognizer = None;
        self.hotwords_enabled = false;

        let encoder = folder.join("encoder.int8.onnx");
        let decoder = folder.join("decoder.int8.onnx");
        let joiner = folder.join("joiner.int8.onnx");
        let tokens = folder.join("tokens.txt");
        let bpe_vocab = folder.join("bpe.vocab");

        for (label, path) in [
            ("encoder.int8.onnx", &encoder),
            ("decoder.int8.onnx", &decoder),
            ("joiner.int8.onnx", &joiner),
            ("tokens.txt", &tokens),
        ] {
            if !path.is_file() {
                return Err(format!("missing required model file: {label}"));
            }
        }

        let tokens_contents = std::fs::read_to_string(&tokens)
            .map_err(|e| format!("failed to read tokens.txt: {e}"))?;
        let alphabet = TokenAlphabet::parse(&tokens_contents);

        if !bpe_vocab.is_file() {
            let vocab = crate::vocab::generate_bpe_vocab(&tokens_contents);
            std::fs::write(&bpe_vocab, vocab)
                .map_err(|e| format!("failed to create bpe.vocab: {e}"))?;
        }

        let mut config = sherpa_onnx::OnlineRecognizerConfig::default();
        config.model_config.transducer.encoder = Some(encoder.to_string_lossy().into_owned());
        config.model_config.transducer.decoder = Some(decoder.to_string_lossy().into_owned());
        config.model_config.transducer.joiner = Some(joiner.to_string_lossy().into_owned());
        config.model_config.tokens = Some(tokens.to_string_lossy().into_owned());
        config.model_config.num_threads = threads.clamp(1, 16) as i32;
        config.model_config.provider = Some("cpu".to_string());
        config.decoding_method = Some("modified_beam_search".to_string());
        config.max_active_paths = 4;
        config.enable_endpoint = false;
        config.hotwords_score = 1.5;
        config.model_config.modeling_unit = Some("bpe".to_string());
        config.model_config.bpe_vocab = Some(bpe_vocab.to_string_lossy().into_owned());

        let recognizer = sherpa_onnx::OnlineRecognizer::create(&config)
            .ok_or_else(|| "sherpa-onnx failed to initialize OnlineRecognizer".to_string())?;

        self.recognizer = Some(recognizer);
        self.hotwords_enabled = true;
        Ok(alphabet)
    }

    fn begin(&mut self, language: Option<&str>, sanitized_hotwords: &str) -> Result<(), String> {
        let Some(ref recognizer) = self.recognizer else {
            return Err("recognizer not loaded".to_string());
        };
        let stream = if self.hotwords_enabled && !sanitized_hotwords.is_empty() {
            recognizer.create_stream_with_hotwords(sanitized_hotwords)
        } else {
            recognizer.create_stream()
        };
        if let Some(lang) = language {
            stream.set_option("language", lang);
        }
        self.stream = Some(stream);
        Ok(())
    }

    fn accept_pcm_i16(&mut self, samples: &[i16]) -> Result<Option<String>, String> {
        let (Some(ref recognizer), Some(ref stream)) = (&self.recognizer, &self.stream) else {
            return Err("no active recognition stream".to_string());
        };

        self.scratch_f32.clear();
        self.scratch_f32.reserve(samples.len());
        for &s in samples {
            self.scratch_f32.push(f32::from(s) / 32768.0);
        }

        stream.accept_waveform(SAMPLE_RATE, &self.scratch_f32);
        while recognizer.is_ready(stream) {
            recognizer.decode(stream);
        }

        Ok(recognizer.get_result(stream).map(|r| r.text))
    }

    fn finish(&mut self) -> Result<String, String> {
        let Some(ref recognizer) = self.recognizer else {
            self.stream = None;
            return Err("recognizer not loaded".to_string());
        };
        let Some(stream) = self.stream.take() else {
            return Ok(String::new());
        };

        let tail = vec![0.0f32; TAIL_PADDING_SAMPLES];
        stream.accept_waveform(SAMPLE_RATE, &tail);
        stream.input_finished();
        while recognizer.is_ready(&stream) {
            recognizer.decode(&stream);
        }
        let final_text = recognizer
            .get_result(&stream)
            .map(|r| r.text)
            .unwrap_or_default();
        Ok(final_text)
    }

    fn drop_stream(&mut self) {
        self.stream = None;
    }
}
