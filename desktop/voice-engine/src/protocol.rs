//! Framed binary/JSON stdio protocol shared between CLIO Desktop and `clio-voice`.
//!
//! Every frame is encoded as:
//! - 4-byte little-endian `u32` payload length
//! - 1-byte message type tag
//! - `length` bytes of payload (raw little-endian `i16` mono 16 kHz PCM for `Audio`,
//!   UTF-8 JSON for all control and transcript frames)

use serde::{Deserialize, Serialize};
use std::io::{self, ErrorKind, Read, Write};

/// Hard cap on a single frame payload (4 MiB) to defend against corrupt headers.
pub const MAX_FRAME_LEN: usize = 4 * 1024 * 1024;

// Host -> Helper message type tags
pub const TAG_LOAD: u8 = 0x01;
pub const TAG_BEGIN: u8 = 0x02;
pub const TAG_AUDIO: u8 = 0x03;
pub const TAG_END: u8 = 0x04;
pub const TAG_DROP: u8 = 0x05;

// Helper -> Host message type tags
pub const TAG_READY: u8 = 0x81;
pub const TAG_FAILED: u8 = 0x82;
pub const TAG_TEXT: u8 = 0x83;
pub const TAG_DONE: u8 = 0x84;

#[derive(Clone, PartialEq)]
pub enum HostMessage {
    Load {
        folder: String,
        threads: u32,
    },
    Begin {
        id: u64,
        language: Option<String>,
        hotwords: Vec<String>,
        /// Boost score applied to each sanitized hotword term (0.0 disables hotwords).
        boost_score: f32,
    },
    /// Raw 16-bit signed little-endian mono 16 kHz PCM samples.
    Audio(Vec<i16>),
    End {
        id: u64,
    },
    Drop {
        id: u64,
    },
}

impl std::fmt::Debug for HostMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Load { folder, threads } => f
                .debug_struct("Load")
                .field("folder", folder)
                .field("threads", threads)
                .finish(),
            Self::Begin {
                id,
                language,
                hotwords,
                boost_score,
            } => f
                .debug_struct("Begin")
                .field("id", id)
                .field("language", language)
                .field("hotwords_len", &hotwords.len())
                .field("boost_score", boost_score)
                .finish(),
            Self::Audio(samples) => f
                .debug_struct("Audio")
                .field("samples", &samples.len())
                .finish(),
            Self::End { id } => f.debug_struct("End").field("id", id).finish(),
            Self::Drop { id } => f.debug_struct("Drop").field("id", id).finish(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum HelperMessage {
    Ready {},
    Failed { reason: String },
    Text { id: u64, text: String },
    Done { id: u64, text: String },
}

#[derive(Serialize, Deserialize)]
struct LoadPayload {
    folder: String,
    threads: u32,
}

#[derive(Serialize, Deserialize)]
struct BeginPayload {
    id: u64,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    hotwords: Vec<String>,
    #[serde(default = "default_boost_score")]
    boost_score: f32,
}

fn default_boost_score() -> f32 {
    1.8
}

#[derive(Serialize, Deserialize)]
struct IdPayload {
    id: u64,
}

#[derive(Serialize, Deserialize)]
struct ReadyPayload {}

#[derive(Serialize, Deserialize)]
struct FailedPayload {
    reason: String,
}

#[derive(Serialize, Deserialize)]
struct TextPayload {
    id: u64,
    text: String,
}

fn write_raw_frame<W: Write>(writer: &mut W, tag: u8, payload: &[u8]) -> io::Result<()> {
    if payload.len() > MAX_FRAME_LEN {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            format!("frame payload too large: {} bytes", payload.len()),
        ));
    }
    let len = payload.len() as u32;
    let mut header = [0u8; 5];
    header[..4].copy_from_slice(&len.to_le_bytes());
    header[4] = tag;
    writer.write_all(&header)?;
    if !payload.is_empty() {
        writer.write_all(payload)?;
    }
    writer.flush()
}

fn read_raw_frame<R: Read>(reader: &mut R) -> io::Result<Option<(u8, Vec<u8>)>> {
    let mut header = [0u8; 5];
    let mut read_total = 0;
    while read_total < header.len() {
        match reader.read(&mut header[read_total..]) {
            Ok(0) => {
                if read_total == 0 {
                    return Ok(None);
                }
                return Err(io::Error::new(
                    ErrorKind::UnexpectedEof,
                    "truncated frame header",
                ));
            }
            Ok(n) => read_total += n,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
    let len = u32::from_le_bytes([header[0], header[1], header[2], header[3]]) as usize;
    let tag = header[4];
    if len > MAX_FRAME_LEN {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            format!("frame payload exceeds limit: {len} bytes"),
        ));
    }
    let mut payload = vec![0u8; len];
    if len > 0 {
        reader.read_exact(&mut payload)?;
    }
    Ok(Some((tag, payload)))
}

pub fn write_host_message<W: Write>(writer: &mut W, msg: &HostMessage) -> io::Result<()> {
    match msg {
        HostMessage::Load { folder, threads } => {
            let bytes = serde_json::to_vec(&LoadPayload {
                folder: folder.clone(),
                threads: *threads,
            })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_LOAD, &bytes)
        }
        HostMessage::Begin {
            id,
            language,
            hotwords,
            boost_score,
        } => {
            let bytes = serde_json::to_vec(&BeginPayload {
                id: *id,
                language: language.clone(),
                hotwords: hotwords.clone(),
                boost_score: *boost_score,
            })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_BEGIN, &bytes)
        }
        HostMessage::Audio(samples) => {
            let mut bytes = Vec::with_capacity(samples.len() * 2);
            for &sample in samples {
                bytes.extend_from_slice(&sample.to_le_bytes());
            }
            write_raw_frame(writer, TAG_AUDIO, &bytes)
        }
        HostMessage::End { id } => {
            let bytes = serde_json::to_vec(&IdPayload { id: *id })
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_END, &bytes)
        }
        HostMessage::Drop { id } => {
            let bytes = serde_json::to_vec(&IdPayload { id: *id })
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_DROP, &bytes)
        }
    }
}

pub fn read_host_message<R: Read>(reader: &mut R) -> io::Result<Option<HostMessage>> {
    let Some((tag, payload)) = read_raw_frame(reader)? else {
        return Ok(None);
    };
    let msg = match tag {
        TAG_LOAD => {
            let parsed: LoadPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HostMessage::Load {
                folder: parsed.folder,
                threads: parsed.threads,
            }
        }
        TAG_BEGIN => {
            let parsed: BeginPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HostMessage::Begin {
                id: parsed.id,
                language: parsed.language,
                hotwords: parsed.hotwords,
                boost_score: parsed.boost_score,
            }
        }
        TAG_AUDIO => {
            if payload.len() % 2 != 0 {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    "audio frame payload has odd byte count",
                ));
            }
            let samples = payload
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]))
                .collect();
            HostMessage::Audio(samples)
        }
        TAG_END => {
            let parsed: IdPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HostMessage::End { id: parsed.id }
        }
        TAG_DROP => {
            let parsed: IdPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HostMessage::Drop { id: parsed.id }
        }
        other => {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unknown host message tag: 0x{other:02x}"),
            ));
        }
    };
    Ok(Some(msg))
}

pub fn write_helper_message<W: Write>(writer: &mut W, msg: &HelperMessage) -> io::Result<()> {
    match msg {
        HelperMessage::Ready {} => {
            let bytes = serde_json::to_vec(&ReadyPayload {})
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_READY, &bytes)
        }
        HelperMessage::Failed { reason } => {
            let bytes = serde_json::to_vec(&FailedPayload {
                reason: reason.clone(),
            })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_FAILED, &bytes)
        }
        HelperMessage::Text { id, text } => {
            let bytes = serde_json::to_vec(&TextPayload {
                id: *id,
                text: text.clone(),
            })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_TEXT, &bytes)
        }
        HelperMessage::Done { id, text } => {
            let bytes = serde_json::to_vec(&TextPayload {
                id: *id,
                text: text.clone(),
            })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            write_raw_frame(writer, TAG_DONE, &bytes)
        }
    }
}

pub fn read_helper_message<R: Read>(reader: &mut R) -> io::Result<Option<HelperMessage>> {
    let Some((tag, payload)) = read_raw_frame(reader)? else {
        return Ok(None);
    };
    let msg = match tag {
        TAG_READY => HelperMessage::Ready {},
        TAG_FAILED => {
            let parsed: FailedPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperMessage::Failed {
                reason: parsed.reason,
            }
        }
        TAG_TEXT => {
            let parsed: TextPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperMessage::Text {
                id: parsed.id,
                text: parsed.text,
            }
        }
        TAG_DONE => {
            let parsed: TextPayload = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperMessage::Done {
                id: parsed.id,
                text: parsed.text,
            }
        }
        other => {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unknown helper message tag: 0x{other:02x}"),
            ));
        }
    };
    Ok(Some(msg))
}
