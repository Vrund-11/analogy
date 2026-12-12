//! Local ShadeTube RemoteApi client. No bearer token or arbitrary URL is exposed to the WebView.
use reqwest::{Client, RequestBuilder, Response};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::time::Duration;

const KEY: &str = "shadetube.remote";
#[derive(Serialize, Deserialize)]
struct Pairing { port: u16, token: String }

fn valid_port(port: u16) -> bool { (48484..=48493).contains(&port) }
fn client() -> Result<Client, String> {
    Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(2)).timeout(Duration::from_secs(12))
        .user_agent("Analogy ShadeTube remote").build().map_err(|_| "Cannot initialize ShadeTube connection".into())
}
fn url(port: u16, path: &str) -> String { format!("http://127.0.0.1:{port}{path}") }
fn pairing() -> Result<Pairing, String> {
    let saved = crate::secrets::read(KEY).ok_or("Pair ShadeTube first")?;
    let p: Pairing = serde_json::from_str(&saved).map_err(|_| "Invalid pairing; pair again")?;
    if !valid_port(p.port) || p.token.is_empty() { return Err("Invalid pairing; pair again".into()); }
    Ok(p)
}
async fn send(req: RequestBuilder) -> Result<Response, String> {
    let r = req.send().await.map_err(|_| "ShadeTube is offline or remote control is disabled".to_string())?;
    if r.status().as_u16() == 401 { return Err("ShadeTube pairing expired; pair again".into()); }
    if !r.status().is_success() { return Err(format!("ShadeTube returned HTTP {}", r.status().as_u16())); }
    Ok(r)
}
async fn value(req: RequestBuilder) -> Result<Value, String> {
    send(req).await?.json().await.map_err(|_| "Invalid ShadeTube response".into())
}
#[tauri::command]
pub fn shadetube_paired() -> bool { pairing().is_ok() }
#[tauri::command]
pub async fn shadetube_pair(port: u16, secret: String) -> Result<(), String> {
    if !valid_port(port) || !(16..=256).contains(&secret.len()) { return Err("Check the remote port and pairing code".into()); }
    let result = value(client()?.post(url(port, "/api/pair")).json(&json!({"secret":secret}))).await?;
    let token = result["token"].as_str().filter(|s| !s.is_empty() && s.len() <= 512).ok_or("Invalid pairing response")?;
    let saved = serde_json::to_string(&Pairing { port, token: token.to_owned() }).map_err(|_| "Cannot save pairing")?;
    crate::secrets::secret_set(KEY.into(), saved)
}
#[tauri::command]
pub async fn shadetube_unpair() -> Result<(), String> {
    let p = pairing()?;
    value(client()?.post(url(p.port, "/api/unpair")).bearer_auth(p.token).json(&json!({}))).await?;
    crate::secrets::secret_delete(KEY.into())
}
fn parse_event(frame: &[u8]) -> Option<(String, Value)> {
    let text = std::str::from_utf8(frame).ok()?;
    let mut event = "";
    let mut data = Vec::new();
    for line in text.lines() {
        if let Some(v) = line.strip_prefix("event:") { event = v.trim(); }
        if let Some(v) = line.strip_prefix("data:") { data.push(v.strip_prefix(' ').unwrap_or(v)); }
    }
    if event.is_empty() || data.is_empty() { return None; }
    Some((event.to_owned(), serde_json::from_str(&data.join("\n")).ok()?))
}
#[tauri::command]
pub async fn shadetube_state() -> Result<Value, String> {
    let p = pairing()?;
    let http = client()?;
    // /api/state caches structural changes only. Listen briefly for a fresh
    // position event (including the actual ShadeTube lyric line).
    let mut stream = send(http.get(url(p.port, "/api/events")).bearer_auth(&p.token)).await?;
    let mut buffer = Vec::new();
    let mut state: Option<Value> = None;
    let mut position: Option<Value> = None;
    let _ = tokio::time::timeout(Duration::from_secs(4), async {
        while let Ok(Some(chunk)) = stream.chunk().await {
            if buffer.len() + chunk.len() > 1024 * 1024 { break; }
            buffer.extend_from_slice(&chunk);
            while let Some(end) = buffer.windows(2).position(|w| w == b"\n\n").or_else(|| buffer.windows(4).position(|w| w == b"\r\n\r\n")) {
                let delimiter = if buffer[end..].starts_with(b"\r\n\r\n") { 4 } else { 2 };
                let frame: Vec<u8> = buffer.drain(..end + delimiter).collect();
                if let Some((event, data)) = parse_event(&frame) {
                    if event == "state" { state = Some(data); position = None; }
                    else if event == "pos" { position = Some(data); }
                }
                if state.is_some() && position.is_some() { return; }
            }
        }
    }).await;
    drop(stream);
    if let (Some(mut state), Some(pos)) = (state, position) {
        if let Some(ms) = pos.get("p").and_then(Value::as_u64) { state["positionMs"] = json!(ms); }
        if let Some(playing) = pos.get("playing").and_then(Value::as_bool) { state["playing"] = json!(playing); }
        return Ok(json!({"state":state,"positionFresh":true,"lyricLine":pos["line"].as_str().unwrap_or("")}));
    }
    // A paused/idle player may not emit position events. Retain its cached
    // track state; the frontend must not reset a running clock to stale data.
    let mut snapshot = value(http.get(url(p.port, "/api/state")).bearer_auth(p.token)).await?;
    snapshot["positionFresh"] = json!(false);
    Ok(snapshot)
}
#[tauri::command]
pub async fn shadetube_search(query: String) -> Result<Value, String> {
    let q = query.trim();
    if q.is_empty() || q.len() > 300 { return Err("Search must be 1–300 bytes".into()); }
    let p = pairing()?;
    let mut endpoint = reqwest::Url::parse(&url(p.port, "/api/search")).map_err(|_| "Invalid endpoint")?;
    endpoint.query_pairs_mut().append_pair("q", q);
    value(client()?.get(endpoint).bearer_auth(p.token)).await
}
#[derive(Deserialize)]
#[serde(tag = "cmd")]
pub enum Command {
    #[serde(rename = "toggle")] Toggle,
    #[serde(rename = "prev")] Previous,
    #[serde(rename = "next")] Next,
    #[serde(rename = "shuffle")] Shuffle,
    #[serde(rename = "repeat")] Repeat,
    #[serde(rename = "seek")] Seek { ms: u64 },
    #[serde(rename = "volume")] Volume { value: f64 },
    #[serde(rename = "playList")] Play { list: u32, index: u32 },
    #[serde(rename = "enqueue")] Enqueue { list: u32, index: u32 },
    #[serde(rename = "playNext")] PlayNext { list: u32, index: u32 },
}
impl Command {
    fn body(self) -> Result<Value, String> {
        Ok(match self {
            Self::Toggle => json!({"cmd":"toggle"}),
            Self::Previous => json!({"cmd":"prev"}),
            Self::Next => json!({"cmd":"next"}),
            Self::Shuffle => json!({"cmd":"shuffle"}),
            Self::Repeat => json!({"cmd":"repeat"}),
            Self::Seek { ms } => json!({"cmd":"seek","ms":ms}),
            Self::Volume { value } if (0.0..=1.0).contains(&value) => json!({"cmd":"volume","value":value}),
            Self::Volume { .. } => return Err("Invalid volume".into()),
            Self::Play { list,index } => json!({"cmd":"playList","list":list,"index":index}),
            Self::Enqueue { list,index } => json!({"cmd":"enqueue","list":list,"index":index}),
            Self::PlayNext { list,index } => json!({"cmd":"playNext","list":list,"index":index}),
        })
    }
}
#[tauri::command]
pub async fn shadetube_command(command: Command) -> Result<(), String> {
    let body = command.body()?;
    let p = pairing()?;
    value(client()?.post(url(p.port, "/api/cmd")).bearer_auth(p.token).json(&body)).await?;
    Ok(())
}
fn valid_cover(path: &str) -> bool {
    path.strip_prefix("/api/cover/").is_some_and(|id| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
}
#[tauri::command]
pub async fn shadetube_cover(path: String) -> Result<String, String> {
    if !valid_cover(&path) { return Err("Invalid cover identifier".into()); }
    let p = pairing()?;
    let mut r = send(client()?.get(url(p.port, &path)).bearer_auth(p.token)).await?;
    let mime = match r.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).and_then(|v| v.split(';').next()) {
        Some("image/jpeg") => "image/jpeg", Some("image/png") => "image/png",
        Some("image/webp") => "image/webp", _ => return Err("Unsupported cover format".into()),
    };
    let mut bytes = Vec::new();
    while let Some(chunk) = r.chunk().await.map_err(|_| "Cannot read cover")? {
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 { return Err("Cover too large".into()); }
        bytes.extend_from_slice(&chunk);
    }
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn restricts_local_api() {
        assert!(valid_port(48484)); assert!(valid_port(48493)); assert!(!valid_port(80));
        assert!(valid_cover("/api/cover/0123456789abcdef"));
        assert!(!valid_cover("/api/cover/../../secret"));
        assert!(!valid_cover("https://example.com/api/cover/0123456789abcdef"));
    }
    #[test] fn parses_position_events() {
        let (name, data) = parse_event(b"event: pos\r\ndata: {\"p\":1200,\"playing\":true}\r\n\r\n").unwrap();
        assert_eq!(name, "pos"); assert_eq!(data["p"], 1200);
        assert!(parse_event(b": heartbeat\n\n").is_none());
    }
    #[test] fn serializes_only_supported_commands() {
        assert_eq!(Command::Play { list: 2, index: 1 }.body().unwrap(), json!({"cmd":"playList","list":2,"index":1}));
        assert!(Command::Volume { value: 2.0 }.body().is_err());
        assert!(serde_json::from_value::<Command>(json!({"cmd":"arbitrary"})).is_err());
    }
}
