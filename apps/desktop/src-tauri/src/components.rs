//! Optional components (ffmpeg, Whisper models, …) that the app downloads into its own data folder.
//!
//! Rules: only entries of the embedded manifest can be installed (the frontend sends an id, never a URL),
//! every download is verified against the manifest's sha256 before it becomes visible, and an install is
//! atomic (temp file → rename) so an interrupted download never leaves a half-installed component.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tokio::io::AsyncWriteExt;

pub const MANIFEST: &str = include_str!("../components.json");

#[derive(Deserialize, Clone, Debug)]
pub struct Artifact {
    pub url: String, pub sha256: String, pub size: u64, pub file: String,
    /// `zip`: the download is an archive, `entry` is the file inside it that becomes `file`.
    #[serde(default)] pub archive: Option<String>, #[serde(default)] pub entry: Option<String>,
    #[serde(default)] pub executable: bool,
    /// `zip` only: unpack every file of the archive (flattened to plain file names) next to `file`, for tools that ship with shared libraries.
    /// `entry` then only names the main file (alternatives allowed); `file` is what it is called after unpacking.
    #[serde(default)] pub extract_all: bool,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Entry {
    pub id: String, pub name: String, pub kind: String, pub group: String, pub description: String,
    #[serde(default)] pub note: String,
    /// Entries of one family (e.g. Whisper model sizes) are shown as a single card with a picker.
    #[serde(default)] pub family: Option<String>, #[serde(default)] pub variant: Option<String>,
    #[serde(default)] pub artifacts: HashMap<String, Artifact>,
}
#[derive(Deserialize)] struct Manifest { components: Vec<Entry> }

pub fn manifest() -> Vec<Entry> { serde_json::from_str::<Manifest>(MANIFEST).expect("components.json is valid").components }

/// `macos-aarch64`, `linux-x86_64`, … — a build for exactly this platform wins over an `any` build.
pub fn artifact_for(e: &Entry) -> Option<&Artifact> {
    e.artifacts.get(&format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)).or_else(|| e.artifacts.get("any"))
}

#[derive(Serialize, Clone, Debug)]
pub struct Item {
    pub id: String, pub name: String, pub kind: String, pub group: String, pub description: String, pub note: String,
    pub family: Option<String>, pub variant: Option<String>,
    pub available: bool, pub download_bytes: u64, pub installed: bool, pub installed_bytes: u64, pub path: Option<String>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Overview { pub dir: String, pub total_bytes: u64, pub free_bytes: u64, pub items: Vec<Item> }

/// `all`: installed with `extract_all` (every file of the archive). A receipt without it is an older, incomplete install.
#[derive(Serialize, Deserialize)] struct Receipt { id: String, sha256: String, file: String, #[serde(default)] all: bool }

pub fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(p) else { return 0 };
    rd.flatten().map(|e| match e.metadata() { Ok(m) if m.is_dir() => dir_size(&e.path()), Ok(m) => m.len(), _ => 0 }).sum()
}

pub fn overview(root: &Path, entries: &[Entry]) -> Overview {
    let items: Vec<Item> = entries.iter().map(|e| {
        let folder = root.join(&e.id);
        let receipt = std::fs::read_to_string(folder.join("component.json")).ok().and_then(|s| serde_json::from_str::<Receipt>(&s).ok());
        let art = artifact_for(e);
        // an install made before the manifest asked for a full unpack is stale: report it as not installed so it can be installed again
        let stale = art.is_some_and(|a| a.extract_all) && !receipt.as_ref().is_some_and(|r| r.all);
        let file = receipt.as_ref().map(|r| folder.join(&r.file)).filter(|f| f.exists() && !stale);
        Item {
            id: e.id.clone(), name: e.name.clone(), kind: e.kind.clone(), group: e.group.clone(), description: e.description.clone(), note: e.note.clone(),
            family: e.family.clone(), variant: e.variant.clone(),
            available: art.is_some(), download_bytes: art.map(|a| a.size).unwrap_or(0),
            installed: file.is_some(), installed_bytes: if file.is_some() { dir_size(&folder) } else { 0 },
            path: file.map(|f| f.to_string_lossy().into_owned()),
        }
    }).collect();
    let total_bytes = items.iter().map(|i| i.installed_bytes).sum();
    let free_bytes = std::fs::create_dir_all(root).ok().and_then(|_| fs2::available_space(root).ok()).unwrap_or(0);
    Overview { dir: root.to_string_lossy().into_owned(), total_bytes, free_bytes, items }
}

/// Where a component's main file lives, if it is installed (used by the task runner later).
pub fn installed_path(root: &Path, entries: &[Entry], id: &str) -> Option<PathBuf> {
    overview(root, entries).items.into_iter().find(|i| i.id == id).and_then(|i| i.path.map(PathBuf::from))
}

/// Downloads `art` (verifying sha256 and size) and installs it as `<root>/<id>/<file>`.
/// `progress(downloaded, total)` is called as bytes arrive; `cancelled()` aborts the download.
pub async fn install(root: &Path, id: &str, art: &Artifact, progress: impl Fn(u64, u64), cancelled: impl Fn() -> bool) -> Result<(), String> {
    let tmp_dir = root.join(".tmp");
    tokio::fs::create_dir_all(&tmp_dir).await.map_err(|e| e.to_string())?;
    let part = tmp_dir.join(format!("{id}.part"));
    let result = download(&part, art, &progress, &cancelled).await;
    if let Err(e) = result { let _ = tokio::fs::remove_file(&part).await; return Err(e); }
    let folder = root.join(id);
    let staged = tmp_dir.join(format!("{id}.dir"));
    let _ = tokio::fs::remove_dir_all(&staged).await;
    tokio::fs::create_dir_all(&staged).await.map_err(|e| e.to_string())?;
    let target = staged.join(&art.file);
    let unpacked = match art.archive.as_deref() {
        None => tokio::fs::rename(&part, &target).await.map_err(|e| e.to_string()),
        Some("zip") => {
            let (p, t, e, d, all) = (part.clone(), target.clone(), art.entry.clone().unwrap_or_else(|| art.file.clone()), staged.clone(), art.extract_all);
            let r = tokio::task::spawn_blocking(move || if all { extract_zip_all(&p, &e, &d, &t) } else { extract_zip(&p, &e, &t) }).await.map_err(|e| e.to_string())?;
            let _ = tokio::fs::remove_file(&part).await; r
        }
        Some(other) => Err(format!("неизвестный формат архива: {other}")),
    };
    if let Err(e) = unpacked { let _ = tokio::fs::remove_dir_all(&staged).await; return Err(e); }
    #[cfg(unix)] if art.executable { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?; }
    let receipt = serde_json::to_string_pretty(&Receipt { id: id.into(), sha256: art.sha256.clone(), file: art.file.clone(), all: art.extract_all }).unwrap();
    tokio::fs::write(staged.join("component.json"), receipt).await.map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_dir_all(&folder).await; // reinstall replaces the old copy
    tokio::fs::rename(&staged, &folder).await.map_err(|e| e.to_string())
}

/// Unpacks every regular file of the archive into `dir` under its plain file name (folders in the archive are dropped, so a crafted
/// path can never escape `dir`), then makes sure the main file (`entry` alternatives, e.g. "sd-cli|sd") exists as `target`.
fn extract_zip_all(zip_path: &Path, entry: &str, dir: &Path, target: &Path) -> Result<(), String> {
    const LIMIT: u64 = 2 << 30;
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip_path).map_err(|e| e.to_string())?).map_err(|e| format!("архив повреждён: {e}"))?;
    let (mut total, mut names) = (0u64, Vec::new());
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        if f.is_dir() { continue; }
        let Some(name) = f.name().rsplit('/').next().filter(|n| !n.is_empty() && !n.starts_with('.') && *n != "..").map(|n| n.to_string()) else { continue };
        if f.name().starts_with("__MACOSX/") { continue; }
        total += f.size(); if total > LIMIT { return Err("архив слишком большой после распаковки".into()); }
        let mut out = std::fs::File::create(dir.join(&name)).map_err(|e| e.to_string())?;
        std::io::copy(&mut f, &mut out).map_err(|e| e.to_string())?; names.push(name);
    }
    if !target.exists() {
        let found = entry.split('|').find(|w| names.iter().any(|n| n == w)).ok_or_else(|| format!("в архиве нет {entry}"))?;
        std::fs::rename(dir.join(found), target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Extracts exactly one named entry (never a path taken from the archive itself) into `target`.
fn extract_zip(zip_path: &Path, entry: &str, target: &Path) -> Result<(), String> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip_path).map_err(|e| e.to_string())?).map_err(|e| format!("архив повреждён: {e}"))?;
    // `entry` may list alternative names ("sd-cli|sd"): different releases of a tool name the binary differently.
    // Only the exact name or the file name of a nested path is accepted, never a path chosen by the archive.
    let names: Vec<String> = z.file_names().map(|s| s.to_string()).collect();
    let found = entry.split('|').find_map(|want| names.iter().find(|n| n.as_str() == want).or_else(|| names.iter().find(|n| !n.ends_with('/') && n.rsplit('/').next() == Some(want))).cloned())
        .ok_or_else(|| format!("в архиве нет {entry}"))?;
    let mut f = z.by_name(&found).map_err(|_| format!("в архиве нет {entry}"))?;
    let mut out = std::fs::File::create(target).map_err(|e| e.to_string())?;
    std::io::copy(&mut f, &mut out).map_err(|e| e.to_string())?; Ok(())
}

async fn download(part: &Path, art: &Artifact, progress: &impl Fn(u64, u64), cancelled: &impl Fn() -> bool) -> Result<(), String> {
    let client = reqwest::Client::builder().user_agent("personal-os-components").build().map_err(|e| e.to_string())?;
    let resp = client.get(&art.url).send().await.map_err(|e| format!("не удалось скачать: {e}"))?;
    if !resp.status().is_success() { return Err(format!("сервер ответил {}", resp.status())); }
    let mut file = tokio::fs::File::create(part).await.map_err(|e| e.to_string())?;
    let (mut hasher, mut got) = (Sha256::new(), 0u64);
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancelled() { return Err("отменено".into()); }
        let chunk = chunk.map_err(|e| format!("обрыв загрузки: {e}"))?;
        hasher.update(&chunk); got += chunk.len() as u64;
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        progress(got, art.size);
    }
    file.flush().await.map_err(|e| e.to_string())?;
    if got != art.size { return Err(format!("размер {got} вместо {}", art.size)); }
    let sum = hex::encode(hasher.finalize());
    if !sum.eq_ignore_ascii_case(&art.sha256) { return Err("контрольная сумма не совпала — файл отброшен".into()); }
    Ok(())
}

pub fn remove(root: &Path, id: &str) -> Result<(), String> {
    let folder = root.join(id);
    if folder.exists() { std::fs::remove_dir_all(&folder).map_err(|e| e.to_string())?; }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?; let dst = to.join(e.file_name());
        if e.metadata()?.is_dir() { copy_dir(&e.path(), &dst)?; } else { std::fs::copy(e.path(), dst)?; }
    }
    Ok(())
}

/// Moves installed components to a new folder (rename, or copy+delete across disks). Refuses to overwrite.
pub fn move_root(from: &Path, to: &Path) -> Result<(), String> {
    if from == to || !from.exists() { return std::fs::create_dir_all(to).map_err(|e| e.to_string()); }
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    let names: Vec<_> = std::fs::read_dir(from).map_err(|e| e.to_string())?.flatten().map(|e| e.file_name()).filter(|n| n != ".tmp").collect();
    if let Some(n) = names.iter().find(|n| to.join(n).exists()) { return Err(format!("в новой папке уже есть {}", n.to_string_lossy())); }
    for n in names {
        let (a, b) = (from.join(&n), to.join(&n));
        if std::fs::rename(&a, &b).is_err() { copy_dir(&a, &b).map_err(|e| e.to_string())?; std::fs::remove_dir_all(&a).map_err(|e| e.to_string())?; }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Serves `body` once over plain HTTP on localhost.
    fn serve(body: Vec<u8>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap(); let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = l.accept() {
                let mut buf = [0u8; 1024]; let _ = s.read(&mut buf);
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(&body);
            }
        });
        format!("http://127.0.0.1:{port}/f.bin")
    }
    fn art(url: String, body: &[u8], sha: Option<String>) -> Artifact {
        Artifact { url, sha256: sha.unwrap_or_else(|| hex::encode(Sha256::digest(body))), size: body.len() as u64, file: "f.bin".into(), archive: None, entry: None, executable: false, extract_all: false }
    }
    fn entry(id: &str, a: Artifact) -> Entry {
        Entry { id: id.into(), name: id.into(), kind: "model".into(), group: "t".into(), description: "".into(), note: "".into(), family: None, variant: None, artifacts: HashMap::from([("any".into(), a)]) }
    }

    #[test] fn manifest_is_valid_and_models_have_real_hashes() {
        let m = manifest();
        assert!(m.iter().any(|e| e.id == "whisper-model-base"));
        for e in &m { for a in e.artifacts.values() { assert_eq!(a.sha256.len(), 64, "{}", e.id); assert!(a.url.starts_with("https://"), "{}", e.id); assert!(a.size > 0); } }
        for e in m.iter().filter(|e| e.artifacts.is_empty()) { assert!(!e.note.is_empty(), "{} unavailable without a reason", e.id); }
    }
    #[tokio::test] async fn installs_verifies_and_reports_size() {
        let root = tempfile::tempdir().unwrap(); let body = vec![7u8; 50_000];
        let a = art(serve(body.clone()), &body, None); let e = entry("m1", a.clone());
        let seen = std::sync::atomic::AtomicU64::new(0);
        install(root.path(), "m1", &a, |d, _| seen.store(d, std::sync::atomic::Ordering::Relaxed), || false).await.unwrap();
        assert_eq!(seen.load(std::sync::atomic::Ordering::Relaxed), 50_000);
        let o = overview(root.path(), &[e.clone()]);
        assert!(o.items[0].installed && o.items[0].installed_bytes >= 50_000 && o.total_bytes == o.items[0].installed_bytes);
        assert!(installed_path(root.path(), &[e], "m1").unwrap().ends_with("m1/f.bin"));
        assert!(!root.path().join(".tmp/m1.part").exists());
    }
    #[tokio::test] async fn unpacks_zip_and_marks_executable() {
        let mut buf = std::io::Cursor::new(Vec::new());
        { let mut w = zip::ZipWriter::new(&mut buf); w.start_file("tool", zip::write::SimpleFileOptions::default()).unwrap(); w.write_all(b"#!/bin/sh\necho hi\n").unwrap(); w.finish().unwrap(); }
        let body = buf.into_inner(); let root = tempfile::tempdir().unwrap();
        let mut a = art(serve(body.clone()), &body, None); a.file = "tool".into(); a.archive = Some("zip".into()); a.entry = Some("tool".into()); a.executable = true;
        install(root.path(), "z", &a, |_, _| {}, || false).await.unwrap();
        let f = root.path().join("z/tool");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "#!/bin/sh\necho hi\n");
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o111, 0o111); }
        assert!(!root.path().join(".tmp/z.part").exists());
        a.entry = Some("missing".into());
        let (body2, root2) = (body.clone(), tempfile::tempdir().unwrap()); a.url = serve(body2);
        assert!(install(root2.path(), "z", &a, |_, _| {}, || false).await.unwrap_err().contains("нет missing"));
        assert!(!root2.path().join("z").exists());
    }
    #[tokio::test] async fn zip_entry_alternatives_and_nested_names() {
        let mut buf = std::io::Cursor::new(Vec::new());
        { let mut w = zip::ZipWriter::new(&mut buf); let o = zip::write::SimpleFileOptions::default();
          w.start_file("README.md", o).unwrap(); w.write_all(b"doc").unwrap();
          w.start_file("build/bin/sd", o).unwrap(); w.write_all(b"BIN").unwrap(); w.finish().unwrap(); }
        let body = buf.into_inner(); let root = tempfile::tempdir().unwrap();
        let mut a = art(serve(body.clone()), &body, None); a.file = "sd-cli".into(); a.archive = Some("zip".into()); a.entry = Some("sd-cli|sd".into());
        install(root.path(), "e", &a, |_, _| {}, || false).await.unwrap();
        assert_eq!(std::fs::read(root.path().join("e/sd-cli")).unwrap(), b"BIN"); // "sd-cli" absent, "build/bin/sd" matched by file name
    }
    #[tokio::test] async fn extract_all_keeps_shared_libraries_next_to_the_binary() {
        let mut buf = std::io::Cursor::new(Vec::new());
        { let mut w = zip::ZipWriter::new(&mut buf); let o = zip::write::SimpleFileOptions::default();
          w.start_file("build/bin/sd-cli", o).unwrap(); w.write_all(b"BIN").unwrap();
          w.start_file("build/bin/libstable-diffusion.dylib", o).unwrap(); w.write_all(b"LIB").unwrap();
          w.start_file("../../evil.txt", o).unwrap(); w.write_all(b"x").unwrap();
          w.start_file("__MACOSX/._sd-cli", o).unwrap(); w.write_all(b"junk").unwrap(); w.finish().unwrap(); }
        let body = buf.into_inner(); let root = tempfile::tempdir().unwrap();
        let mut a = art(serve(body.clone()), &body, None); a.file = "sd-cli".into(); a.archive = Some("zip".into()); a.entry = Some("sd-cli|sd".into()); a.executable = true; a.extract_all = true;
        install(root.path(), "e", &a, |_, _| {}, || false).await.unwrap();
        let d = root.path().join("e");
        assert_eq!(std::fs::read(d.join("sd-cli")).unwrap(), b"BIN");
        assert_eq!(std::fs::read(d.join("libstable-diffusion.dylib")).unwrap(), b"LIB");
        let mut e = entry("e", a.clone()); e.artifacts.insert("any".into(), a.clone());
        assert!(overview(root.path(), &[e.clone()]).items[0].installed);
        std::fs::write(d.join("component.json"), r#"{"id":"e","sha256":"x","file":"sd-cli"}"#).unwrap(); // old receipt, no `all`
        assert!(!overview(root.path(), &[e]).items[0].installed, "an install without the full unpack must read as not installed");
        assert!(!d.join("._sd-cli").exists());
        assert!(!root.path().join("evil.txt").exists() && !root.path().parent().unwrap().join("evil.txt").exists());
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(d.join("sd-cli")).unwrap().permissions().mode() & 0o111, 0o111); }
    }
    #[tokio::test] async fn wrong_hash_installs_nothing() {
        let root = tempfile::tempdir().unwrap(); let body = vec![1u8; 1000];
        let a = art(serve(body.clone()), &body, Some("0".repeat(64)));
        let err = install(root.path(), "bad", &a, |_, _| {}, || false).await.unwrap_err();
        assert!(err.contains("контрольная сумма"));
        assert!(!root.path().join("bad").exists() && !root.path().join(".tmp/bad.part").exists());
    }
    #[tokio::test] async fn cancel_stops_and_cleans_up() {
        let root = tempfile::tempdir().unwrap(); let body = vec![1u8; 1000];
        let a = art(serve(body.clone()), &body, None);
        assert_eq!(install(root.path(), "c", &a, |_, _| {}, || true).await.unwrap_err(), "отменено");
        assert!(!root.path().join("c").exists());
    }
    #[tokio::test] async fn remove_and_move() {
        let root = tempfile::tempdir().unwrap(); let body = vec![3u8; 2000];
        let a = art(serve(body.clone()), &body, None); let e = entry("r", a.clone());
        install(root.path(), "r", &a, |_, _| {}, || false).await.unwrap();
        let to = tempfile::tempdir().unwrap(); let dest = to.path().join("new");
        move_root(root.path(), &dest).unwrap();
        assert!(overview(&dest, &[e.clone()]).items[0].installed && !overview(root.path(), &[e.clone()]).items[0].installed);
        remove(&dest, "r").unwrap();
        assert!(!overview(&dest, &[e]).items[0].installed);
    }
}
