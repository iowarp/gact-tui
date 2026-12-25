use clio_voice::engine::run_session_loop;
use std::io::{self, BufReader, BufWriter};

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());

    #[cfg(feature = "sherpa")]
    let mut backend = clio_voice::engine::SherpaBackend::default();

    #[cfg(not(feature = "sherpa"))]
    let mut backend = DisabledBackend;

    if let Err(err) = run_session_loop(&mut reader, &mut writer, &mut backend) {
        eprintln!("clio-voice io error: {err}");
        std::process::exit(1);
    }
}

#[cfg(not(feature = "sherpa"))]
struct DisabledBackend;

#[cfg(not(feature = "sherpa"))]
impl clio_voice::engine::RecognizerBackend for DisabledBackend {
    fn load(
        &mut self,
        _folder: &std::path::Path,
        _threads: u32,
    ) -> Result<clio_voice::vocab::TokenAlphabet, String> {
        Err("clio-voice was built without the sherpa feature".to_string())
    }

    fn begin(&mut self, _language: Option<&str>, _sanitized_hotwords: &str) -> Result<(), String> {
        Err("clio-voice was built without the sherpa feature".to_string())
    }

    fn accept_pcm_i16(&mut self, _samples: &[i16]) -> Result<Option<String>, String> {
        Err("clio-voice was built without the sherpa feature".to_string())
    }

    fn finish(&mut self) -> Result<String, String> {
        Err("clio-voice was built without the sherpa feature".to_string())
    }

    fn drop_stream(&mut self) {}
}
