//! Desktop job worker: takes `transcribe` jobs from the server's queue (`/worker/*`, per-app revocable token),
//! downloads the attachment, transcribes it locally (ffmpeg + Whisper components) and reports the text back.
//! It only claims jobs it can really do: without ffmpeg and a model installed it claims nothing, so the
//! jobs wait in the queue for another worker.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Config { pub server: String, pub token: String, pub token_id: String, pub enabled: bool }

#[derive(Serialize, Clone, Debug, Default)]
pub struct Status { pub running: bool, pub state: String, pub processed: u64, pub failed: u64, pub last_error: Option<String> }

pub type Shared = Arc<Mutex<Status>>;
pub type Transcriber = Arc<dyn Fn(&Path) -> Result<String, String> + Send + Sync>;

#[derive(Deserialize)] struct Claimed { job: Option<Job> }
#[derive(Deserialize)] struct Job { id: String, #[serde(rename = "type")] kind: String, #[serde(rename = "attachmentId")] attachment_id: Option<String> }

fn auth(rb: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder { rb.bearer_auth(token) }

/// Claims one job and processes it. `Ok(None)` = queue empty, `Ok(Some(id))` = a job was handled (done or reported failed).
pub async fn work_once(http: &reqwest::Client, server: &str, token: &str, worker_id: &str, transcribe: Transcriber) -> Result<Option<String>, String> {
    let base = server.trim_end_matches('/');
    let res = auth(http.post(format!("{base}/worker/jobs/claim")), token).json(&serde_json::json!({ "workerId": worker_id, "types": ["transcribe"] })).send().await.map_err(|e| format!("сервер недоступен: {e}"))?;
    if !res.status().is_success() { return Err(format!("claim: {}", res.status())); }
    let Some(job) = res.json::<Claimed>().await.map_err(|e| e.to_string())?.job else { return Ok(None) };

    let hb = { // keep the lease alive while Whisper is busy
        let (http, url, token) = (http.clone(), format!("{base}/worker/jobs/{}/heartbeat", job.id), token.to_string());
        tokio::spawn(async move { loop { let _ = auth(http.post(&url), &token).json(&serde_json::json!({})).send().await; tokio::time::sleep(Duration::from_secs(20)).await; } })
    };
    let outcome = process(http, base, token, &job, transcribe).await;
    hb.abort();
    let body = match &outcome { Ok(text) => ("complete", serde_json::json!({ "result": text })), Err(e) => ("fail", serde_json::json!({ "error": e.chars().take(500).collect::<String>() })) };
    let _ = auth(http.post(format!("{base}/worker/jobs/{}/{}", job.id, body.0)), token).json(&body.1).send().await.map_err(|e| format!("не удалось отправить результат: {e}"))?;
    outcome.map(|_| Some(job.id))
}

async fn process(http: &reqwest::Client, base: &str, token: &str, job: &Job, transcribe: Transcriber) -> Result<String, String> {
    if job.kind != "transcribe" { return Err(format!("неподдерживаемый тип задачи {}", job.kind)); }
    let att = job.attachment_id.as_ref().ok_or("у задачи нет вложения")?;
    let res = auth(http.get(format!("{base}/worker/attachments/{att}")), token).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() { return Err(format!("вложение: {}", res.status())); }
    // Only the extension of the original name is kept (sanitised); the file itself is named after the job.
    let ext: String = res.headers().get("x-filename").and_then(|v| v.to_str().ok()).and_then(|n| n.rsplit_once('.')).map(|(_, e)| e.chars().filter(|c| c.is_ascii_alphanumeric()).take(5).collect()).unwrap_or_default();
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join("personal-os-jobs");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(if ext.is_empty() { job.id.clone() } else { format!("{}.{ext}", job.id) });
    std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
    let f2 = file.clone();
    let r = tokio::task::spawn_blocking(move || transcribe(&f2)).await.map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&file);
    r
}

/// Runs until `stop` is set. `tools()` returns (ffmpeg, model) when both components are installed.
pub async fn run(cfg: Config, status: Shared, stop: Arc<AtomicBool>, tools: impl Fn() -> Option<(PathBuf, PathBuf)> + Send + 'static) {
    let http = reqwest::Client::builder().user_agent("personal-os-desktop").timeout(Duration::from_secs(600)).build().expect("http client");
    let worker_id = format!("desktop-{}", cfg.token_id.chars().take(8).collect::<String>());
    let set = |state: &str, f: &dyn Fn(&mut Status)| { let mut s = status.lock().unwrap(); s.running = true; s.state = state.into(); f(&mut s); };
    while !stop.load(Ordering::Relaxed) {
        let Some((ffmpeg, model)) = tools() else { set("waiting_components", &|_| {}); tokio::time::sleep(Duration::from_secs(5)).await; continue };
        let t: Transcriber = Arc::new(move |p| crate::transcribe::transcribe(&ffmpeg, &model, p, None));
        set("idle", &|_| {});
        match work_once(&http, &cfg.server, &cfg.token, &worker_id, t).await {
            Ok(Some(_)) => set("idle", &|s| { s.processed += 1; s.last_error = None; }),
            Ok(None) => tokio::time::sleep(Duration::from_secs(3)).await,
            Err(e) => { set("error", &|s| { s.failed += 1; s.last_error = Some(e.clone()); }); tokio::time::sleep(Duration::from_secs(5)).await; }
        }
    }
    let mut s = status.lock().unwrap(); s.running = false; s.state = "stopped".into();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A tiny local HTTP server that plays the queue API for these protocol tests (not the real server).
    /// Returns (url, log of "METHOD /path BODY").
    fn queue(job: Option<&str>, attachment: &'static [u8]) -> (String, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap(); let url = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let log = Arc::new(Mutex::new(vec![])); let (lg, job) = (log.clone(), job.map(String::from));
        std::thread::spawn(move || for s in l.incoming() {
            let Ok(mut s) = s else { break };
            let mut buf = vec![0u8; 8192]; let n = s.read(&mut buf).unwrap_or(0); let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = req.lines().next().unwrap_or("").to_string(); let body = req.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
            let auth_ok = req.to_lowercase().contains("authorization: bearer tok");
            lg.lock().unwrap().push(format!("{line} {body} auth={auth_ok}"));
            let (ct, payload): (&str, Vec<u8>) = if line.contains("/claim") { ("application/json", match &job { Some(id) => format!(r#"{{"job":{{"id":"{id}","type":"transcribe","attachmentId":"a1"}}}}"#), None => r#"{"job":null}"#.into() }.into_bytes()) }
                else if line.contains("/attachments/") { ("audio/wav", attachment.to_vec()) } else { ("application/json", b"{\"ok\":true}".to_vec()) };
            let extra = if line.contains("/attachments/") { "x-filename: voice%20note.ogg\r\n" } else { "" };
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: {ct}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n", payload.len()); let _ = s.write_all(&payload);
        });
        (url, log)
    }
    fn stub(text: &'static str) -> Transcriber { Arc::new(move |p: &Path| { assert!(p.exists()); assert_eq!(p.extension().unwrap(), "ogg"); Ok(text.into()) }) }

    #[tokio::test] async fn claims_downloads_transcribes_and_completes() {
        let (url, log) = queue(Some("job12345"), b"AUDIO");
        let r = work_once(&reqwest::Client::new(), &url, "tok", "w", stub("привет мир")).await.unwrap();
        assert_eq!(r.as_deref(), Some("job12345"));
        let l = log.lock().unwrap().join("\n");
        assert!(l.contains("POST /worker/jobs/claim") && l.contains(r#""types":["transcribe"]"#));
        assert!(l.contains("GET /worker/attachments/a1"));
        assert!(l.contains("POST /worker/jobs/job12345/complete") && l.contains("привет мир"));
        assert!(!l.contains("auth=false"));
        assert!(!std::env::temp_dir().join("personal-os-jobs/job12345.ogg").exists(), "temp file removed");
    }
    #[tokio::test] async fn failed_transcription_is_reported_not_completed() {
        let (url, log) = queue(Some("jobbad01"), b"AUDIO");
        let t: Transcriber = Arc::new(|_| Err("модель сломана".into()));
        assert_eq!(work_once(&reqwest::Client::new(), &url, "tok", "w", t).await.unwrap_err(), "модель сломана");
        let l = log.lock().unwrap().join("\n");
        assert!(l.contains("/worker/jobs/jobbad01/fail") && l.contains("модель сломана") && !l.contains("/complete"));
    }
    #[tokio::test] async fn empty_queue_is_none() {
        let (url, _) = queue(None, b"");
        assert_eq!(work_once(&reqwest::Client::new(), &url, "tok", "w", stub("x")).await.unwrap(), None);
    }
    #[tokio::test] async fn unreachable_server_is_an_error() {
        assert!(work_once(&reqwest::Client::new(), "http://127.0.0.1:9", "tok", "w", stub("x")).await.unwrap_err().contains("сервер недоступен"));
    }
}
