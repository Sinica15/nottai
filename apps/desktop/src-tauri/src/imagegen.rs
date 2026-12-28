//! Local image generation for workspace covers: runs the installed `sd-cli` (stable-diffusion.cpp) with an installed model.
//! Engine and model are optional components (components.rs). One picture at a time; the process is killed on cancel or timeout.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Model ids in order of preference when the caller does not pick one (the lighter model first: previews should be quick).
pub const MODELS: [(&str, &str); 2] = [("sd-model-sdxs", "sdxs"), ("sd-model-turbo", "turbo")];

pub const MAX_PROMPT: usize = 1000;

/// Command line for one 512×512 picture. SDXS is a one-step model; SD-Turbo wants a few steps. Both run without guidance (cfg 1).
pub fn args(variant: &str, model: &Path, prompt: &str, seed: u64, out: &Path) -> Vec<String> {
    let steps = if variant == "turbo" { "8" } else { "1" };
    ["-m", &model.to_string_lossy(), "-p", prompt, "--steps", steps, "--cfg-scale", "1", "-W", "512", "-H", "512", "-s", &seed.to_string(), "-o", &out.to_string_lossy()]
        .iter().map(|s| s.to_string()).collect()
}

fn tail(s: &str) -> String {
    let t = s.trim(); let n = t.chars().count();
    if n > 500 { t.chars().skip(n - 500).collect() } else { t.to_string() }
}

/// Runs `engine` and returns the PNG bytes. Blocking; call from `spawn_blocking`.
pub fn generate(engine: &Path, variant: &str, model: &Path, prompt: &str, seed: u64, work_dir: &Path, cancel: &AtomicBool, timeout: Duration) -> Result<Vec<u8>, String> {
    let prompt = prompt.trim();
    if prompt.is_empty() { return Err("пустой промпт".into()); }
    if prompt.chars().count() > MAX_PROMPT { return Err(format!("промпт длиннее {MAX_PROMPT} символов")); }
    std::fs::create_dir_all(work_dir).map_err(|e| e.to_string())?;
    let out: PathBuf = work_dir.join(format!("cover-{}-{seed}.png", std::process::id()));
    let _ = std::fs::remove_file(&out);
    // The engine ships shared libraries next to the binary (libstable-diffusion.dylib); point the loader at that folder.
    let home = engine.parent().unwrap_or(Path::new("."));
    let mut child = Command::new(engine).current_dir(home).env("DYLD_LIBRARY_PATH", home).env("LD_LIBRARY_PATH", home).args(args(variant, model, prompt, seed, &out))
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("не удалось запустить sd-cli: {e}"))?;
    // drain both pipes on threads so a chatty process can never block on a full pipe
    let mut so = child.stdout.take().unwrap(); let mut se = child.stderr.take().unwrap();
    let t_out = std::thread::spawn(move || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut so, &mut s); s });
    let t_err = std::thread::spawn(move || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut se, &mut s); s });
    let started = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? { break s; }
        if cancel.load(Ordering::Relaxed) { let _ = child.kill(); let _ = child.wait(); let _ = std::fs::remove_file(&out); return Err("отменено".into()); }
        if started.elapsed() > timeout { let _ = child.kill(); let _ = child.wait(); let _ = std::fs::remove_file(&out); return Err(format!("генерация дольше {} с — остановлена", timeout.as_secs())); }
        std::thread::sleep(Duration::from_millis(100));
    };
    let (stdout, stderr) = (t_out.join().unwrap_or_default(), t_err.join().unwrap_or_default());
    if !status.success() { let _ = std::fs::remove_file(&out); return Err(format!("sd-cli завершился с ошибкой ({status}): {}", tail(&format!("{stderr}\n{stdout}")))); }
    let bytes = std::fs::read(&out).map_err(|_| format!("sd-cli не создал картинку: {}", tail(&format!("{stderr}\n{stdout}"))))?;
    let _ = std::fs::remove_file(&out);
    if bytes.len() < 8 || &bytes[..4] != b"\x89PNG" { return Err("sd-cli создал файл, но это не PNG".into()); }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    // These tests use a STAND-IN shell script instead of the real sd-cli: they check our command line, plumbing, timeout and cancel.
    // Whether the real engine and models produce pictures is verified separately by hand (see docs/implementation/progress.md).
    fn fake_engine(dir: &Path, body: &str) -> PathBuf {
        let p = dir.join("sd-cli"); std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap(); p
    }
    // writes a PNG signature to the path after -o and records its argv next to it
    const WRITE_PNG: &str = r#"while [ $# -gt 0 ]; do case "$1" in -o) out="$2";; esac; shift; done; printf '\211PNG\r\n\032\nxxxx' > "$out""#;

    #[test]
    fn command_line_per_variant() {
        let a = args("sdxs", Path::new("/m/x.gguf"), "a fox", 7, Path::new("/o/c.png"));
        assert_eq!(a.join(" "), "-m /m/x.gguf -p a fox --steps 1 --cfg-scale 1 -W 512 -H 512 -s 7 -o /o/c.png");
        assert!(args("turbo", Path::new("m"), "p", 1, Path::new("o")).join(" ").contains("--steps 8"));
    }

    #[test]
    fn returns_png_and_cleans_up() {
        let d = tempfile::tempdir().unwrap(); let e = fake_engine(d.path(), WRITE_PNG);
        let png = generate(&e, "sdxs", Path::new("m"), "a fox", 1, d.path(), &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
        assert_eq!(&png[..4], b"\x89PNG");
        assert!(std::fs::read_dir(d.path()).unwrap().flatten().all(|f| !f.file_name().to_string_lossy().starts_with("cover-")));
    }

    #[test]
    fn reports_engine_errors_missing_output_and_bad_prompts() {
        let d = tempfile::tempdir().unwrap();
        let e = fake_engine(d.path(), "echo 'unknown model type' >&2; exit 3");
        let err = generate(&e, "sdxs", Path::new("m"), "x", 1, d.path(), &AtomicBool::new(false), Duration::from_secs(10)).unwrap_err();
        assert!(err.contains("unknown model type"), "{err}");
        let e = fake_engine(d.path(), "exit 0");
        assert!(generate(&e, "sdxs", Path::new("m"), "x", 1, d.path(), &AtomicBool::new(false), Duration::from_secs(10)).unwrap_err().contains("не создал"));
        assert!(generate(&e, "sdxs", Path::new("m"), "  ", 1, d.path(), &AtomicBool::new(false), Duration::from_secs(1)).is_err());
        assert!(generate(&e, "sdxs", Path::new("m"), &"a".repeat(MAX_PROMPT + 1), 1, d.path(), &AtomicBool::new(false), Duration::from_secs(1)).is_err());
    }

    #[test]
    fn timeout_and_cancel_kill_the_process() {
        let d = tempfile::tempdir().unwrap(); let e = fake_engine(d.path(), "sleep 30");
        let t = Instant::now();
        assert!(generate(&e, "sdxs", Path::new("m"), "x", 1, d.path(), &AtomicBool::new(false), Duration::from_millis(300)).unwrap_err().contains("остановлена"));
        let cancel = AtomicBool::new(true);
        assert_eq!(generate(&e, "sdxs", Path::new("m"), "x", 1, d.path(), &cancel, Duration::from_secs(30)).unwrap_err(), "отменено");
        assert!(t.elapsed() < Duration::from_secs(5));
    }
}
