//! Downloads a short video by link with the installed `yt-dlp` (an optional component, see components.rs).
//! Public links only: no cookies, no logins. The file lands in a temp folder; the UI then takes the bytes and uploads them.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Hard cap on one download, so a "video" that is really a long film cannot fill the disk.
pub const MAX_SIZE: &str = "300M";

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Downloaded { pub name: String, pub title: String, pub size: u64 }

/// Only plain http(s) links are accepted (no options smuggled in, no local files).
pub fn check_url(url: &str) -> Result<&str, String> {
    let u = url.trim();
    if u.len() > 2000 || u.contains(char::is_whitespace) || !(u.starts_with("https://") || u.starts_with("http://")) { return Err("это не ссылка http(s)".into()); }
    Ok(u)
}

/// With ffmpeg yt-dlp may merge the best video and audio; without it only ready-made single-file formats work.
pub fn args(url: &str, dir: &Path, ffmpeg: Option<&Path>) -> Vec<String> {
    let mut a: Vec<String> = ["--no-playlist", "--no-warnings", "-q", "--no-simulate", "--no-part", "--max-filesize", MAX_SIZE, "--socket-timeout", "30", "--retries", "2"].iter().map(|s| s.to_string()).collect();
    match ffmpeg {
        Some(f) => { a.extend(["--ffmpeg-location".into(), f.to_string_lossy().into_owned(), "-f".into(), "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b".into(), "--merge-output-format".into(), "mp4".into()]); }
        None => a.extend(["-f".into(), "b[ext=mp4]/b".into()]),
    }
    a.extend(["-o".into(), dir.join("%(id).60B.%(ext)s").to_string_lossy().into_owned(), "--print".into(), "after_move:%(filepath)s\t%(title).200s".into(), "--".into(), url.into()]);
    a
}

fn tail(s: &str) -> String { let t = s.trim(); let n = t.chars().count(); if n > 400 { t.chars().skip(n - 400).collect() } else { t.to_string() } }

/// Runs yt-dlp; returns the downloaded file's name (inside `dir`), its title and size. Blocking: call from `spawn_blocking`.
pub fn download(tool: &Path, ffmpeg: Option<&Path>, url: &str, dir: &Path, timeout: Duration) -> Result<Downloaded, String> {
    let url = check_url(url)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut child = Command::new(tool).args(args(url, dir, ffmpeg)).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("не удалось запустить yt-dlp: {e}"))?;
    let mut so = child.stdout.take().unwrap(); let mut se = child.stderr.take().unwrap();
    let t_out = std::thread::spawn(move || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut so, &mut s); s });
    let t_err = std::thread::spawn(move || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut se, &mut s); s });
    let started = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? { break s; }
        if started.elapsed() > timeout { let _ = child.kill(); let _ = child.wait(); return Err(format!("скачивание дольше {} с — остановлено", timeout.as_secs())); }
        std::thread::sleep(Duration::from_millis(100));
    };
    let (out, err) = (t_out.join().unwrap_or_default(), t_err.join().unwrap_or_default());
    if !status.success() { return Err(format!("yt-dlp не смог скачать ({status}): {}", tail(&err))); }
    let line = out.lines().rev().find(|l| l.contains('\t')).ok_or_else(|| format!("yt-dlp ничего не скачал: {}", tail(&err)))?;
    let (path, title) = line.split_once('\t').unwrap();
    let path = PathBuf::from(path);
    if path.parent() != Some(dir) { return Err("yt-dlp положил файл не туда".into()); }
    let size = std::fs::metadata(&path).map_err(|_| "файл не найден после скачивания".to_string())?.len();
    Ok(Downloaded { name: path.file_name().unwrap().to_string_lossy().into_owned(), title: title.trim().to_string(), size })
}

/// Reads a downloaded file by bare name and deletes it. Names with folders are refused.
pub fn take(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') { return Err("неверное имя файла".into()); }
    let p = dir.join(name);
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&p);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake_tool(dir: &Path, body: &str) -> PathBuf {
        let p = dir.join("fake-yt-dlp"); std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap(); p
    }
    fn tmp(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("pos-video-test-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

    #[test] fn only_plain_http_links() {
        assert!(check_url("https://www.instagram.com/reel/abc/").is_ok());
        for bad in ["--exec=rm", "file:///etc/passwd", "ftp://x", "https://a b", "", "javascript:alert(1)"] { assert!(check_url(bad).is_err(), "{bad}"); }
    }
    #[test] fn url_goes_after_double_dash_and_ffmpeg_changes_format() {
        let d = Path::new("/t");
        let a = args("https://x.y/v", d, None); assert_eq!(&a[a.len() - 2..], ["--", "https://x.y/v"]); assert!(a.contains(&"b[ext=mp4]/b".to_string()) && !a.contains(&"--ffmpeg-location".to_string()));
        let b = args("https://x.y/v", d, Some(Path::new("/bin/ffmpeg"))); assert!(b.contains(&"--ffmpeg-location".to_string()) && b.contains(&"--merge-output-format".to_string()));
        assert!(a.contains(&"--no-playlist".to_string()) && a.contains(&MAX_SIZE.to_string()));
    }
    // These use a stand-in shell script, not the real yt-dlp (which is only downloaded by the user from the app).
    #[test] fn reads_file_and_title_from_the_tool_output() {
        let d = tmp("ok"); let work = d.join("w");
        let tool = fake_tool(&d, &format!("mkdir -p {w}; printf 'VIDEO' > {w}/abc.mp4; printf '{w}/abc.mp4\\tМоё видео\\n'", w = work.display()));
        let r = download(&tool, None, "https://x.y/v", &work, Duration::from_secs(10)).unwrap();
        assert_eq!(r, Downloaded { name: "abc.mp4".into(), title: "Моё видео".into(), size: 5 });
        assert_eq!(take(&work, "abc.mp4").unwrap(), b"VIDEO"); assert!(!work.join("abc.mp4").exists(), "file removed after take");
    }
    #[test] fn tool_failure_and_timeout_are_reported() {
        let d = tmp("fail"); let work = d.join("w");
        let bad = fake_tool(&d, "echo 'ERROR: Unsupported URL' >&2; exit 1");
        assert!(download(&bad, None, "https://x.y/v", &work, Duration::from_secs(10)).unwrap_err().contains("Unsupported URL"));
        let slow = fake_tool(&d, "sleep 5");
        assert!(download(&slow, None, "https://x.y/v", &work, Duration::from_millis(300)).unwrap_err().contains("остановлено"));
        assert!(download(Path::new("/nonexistent/yt"), None, "https://x.y/v", &work, Duration::from_secs(1)).unwrap_err().contains("не удалось запустить"));
    }
    #[test] fn take_refuses_paths() { let d = tmp("take"); for n in ["../x", "a/b", ".hidden", ""] { assert!(take(&d, n).is_err()); } }
}
