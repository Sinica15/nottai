//! Speech-to-text: ffmpeg decodes any audio/video to 16 kHz mono f32, whisper.cpp (via whisper-rs) turns it into text.
//! Both the ffmpeg binary and the model are optional components installed by the user (see components.rs).

use std::path::Path;
use std::process::{Command, Stdio};

/// Decodes `input` to raw 16 kHz mono f32 samples using the installed ffmpeg.
pub fn decode(ffmpeg: &Path, input: &Path) -> Result<Vec<f32>, String> {
    let out = Command::new(ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"]).arg(input)
        .args(["-vn", "-ar", "16000", "-ac", "1", "-f", "f32le", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::piped()).output().map_err(|e| format!("не удалось запустить ffmpeg: {e}"))?;
    if !out.status.success() { return Err(format!("ffmpeg: {}", String::from_utf8_lossy(&out.stderr).trim())); }
    if out.stdout.is_empty() { return Err("в файле нет звука".into()); }
    Ok(out.stdout.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// Runs the model over the samples. `language`: ISO code like "ru", or None to detect it.
pub fn run(model: &Path, samples: &[f32], language: Option<&str>) -> Result<String, String> {
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};
    let ctx = WhisperContext::new_with_params(model.to_str().ok_or("путь к модели не в UTF-8")?, WhisperContextParameters::default())
        .map_err(|e| format!("не удалось загрузить модель: {e}"))?;
    let mut state = ctx.create_state().map_err(|e| e.to_string())?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(language);
    params.set_print_progress(false); params.set_print_realtime(false); params.set_print_special(false); params.set_print_timestamps(false);
    state.full(params, samples).map_err(|e| format!("ошибка расшифровки: {e}"))?;
    let mut text = String::new();
    for i in 0..state.full_n_segments() {
        if let Some(seg) = state.get_segment(i) { text.push_str(seg.to_str().map_err(|e| e.to_string())?); }
    }
    Ok(text.trim().to_string())
}

pub fn transcribe(ffmpeg: &Path, model: &Path, input: &Path, language: Option<&str>) -> Result<String, String> {
    run(model, &decode(ffmpeg, input)?, language)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Needs real files: WHISPER_TEST_MODEL (a ggml model), TEST_FFMPEG and WHISPER_TEST_AUDIO. Skipped otherwise.
    #[test] #[ignore]
    fn transcribes_real_audio() {
        let (m, f, a) = (std::env::var("WHISPER_TEST_MODEL").unwrap(), std::env::var("TEST_FFMPEG").unwrap(), std::env::var("WHISPER_TEST_AUDIO").unwrap());
        let text = transcribe(Path::new(&f), Path::new(&m), Path::new(&a), None).unwrap();
        println!("TRANSCRIPT: {text}");
        assert!(!text.is_empty());
    }
    #[test] fn decode_reports_missing_ffmpeg() {
        let e = decode(Path::new("/nonexistent/ffmpeg"), Path::new("x.wav")).unwrap_err();
        assert!(e.contains("не удалось запустить ffmpeg"));
    }
}
