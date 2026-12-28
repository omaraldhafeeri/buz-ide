use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, watch};

use crate::workspace::resolve_inside_workspace;

const LIVE_RELOAD_SCRIPT: &str = r#"<script data-buz-live-reload>
(function(){
  if (window.__buzLiveReloadActive) return;
  window.__buzLiveReloadActive = true;

  function refreshCss() {
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    var now = Date.now();
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var href = link.getAttribute('href');
      if (!href) continue;
      var clean = href.replace(/([?&])_buz_t=\d+/g, '$1').replace(/[?&]$/, '');
      var sep = clean.indexOf('?') >= 0 ? '&' : '?';
      link.setAttribute('href', clean + sep + '_buz_t=' + now);
    }
  }

  function sendMeta() {
    try {
      if (window.parent && window.parent !== window) {
        var iconEl = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]');
        var favicon = '';
        if (iconEl && iconEl.getAttribute('href')) {
          try {
            favicon = new URL(iconEl.getAttribute('href'), window.location.href).href;
          } catch (_) {
            favicon = iconEl.getAttribute('href') || '';
          }
        }
        window.parent.postMessage({
          type: 'buz-preview-meta',
          title: document.title || '',
          favicon: favicon
        }, '*');
      }
    } catch (_) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sendMeta);
  } else {
    sendMeta();
  }
  window.addEventListener('load', sendMeta);

  try {
    if (document.head && typeof MutationObserver !== 'undefined') {
      var obs = new MutationObserver(sendMeta);
      obs.observe(document.head, { childList: true, subtree: true, attributes: true, characterData: true });
    }
  } catch (_) {}

  window.addEventListener('message', function(e) {
    if (!e || !e.data) return;
    if (e.data.type === 'buz-refresh-css') {
      refreshCss();
    } else if (e.data.type === 'buz-reload') {
      window.location.reload();
    }
  });

  try {
    var es = new EventSource('/__buz_live_reload');
    es.onmessage = function(e) {
      if (e.data === 'refreshcss') {
        refreshCss();
      } else if (e.data === 'reload') {
        window.location.reload();
      }
    };
  } catch (_) {}
})();
</script>"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePreviewInfo {
    pub port: u16,
    pub base_url: String,
    pub url: String,
}

struct RunningPreview {
    root: PathBuf,
    port: u16,
    stop_tx: watch::Sender<bool>,
    reload_tx: broadcast::Sender<String>,
}

#[derive(Default)]
pub struct LivePreviewState {
    inner: Mutex<Option<RunningPreview>>,
}

impl LivePreviewState {
    pub async fn start(
        &self,
        root: PathBuf,
        initial_file: Option<String>,
    ) -> Result<LivePreviewInfo, String> {
        let canonical_root = std::fs::canonicalize(&root).unwrap_or(root);

        // Reuse existing server if serving the same workspace root
        {
            let guard = self.inner.lock().map_err(|_| "Preview state lock poisoned".to_string())?;
            if let Some(running) = guard.as_ref() {
                if running.root == canonical_root {
                    let base_url = format!("http://127.0.0.1:{}", running.port);
                    let url = build_file_url(&base_url, &canonical_root, initial_file.as_deref());
                    return Ok(LivePreviewInfo {
                        port: running.port,
                        base_url,
                        url,
                    });
                }
            }
        }

        // Stop any previous server for another workspace
        self.stop();

        // Try preferred port 5500 first, fall back to any available ephemeral port
        let listener = match TcpListener::bind("127.0.0.1:5500").await {
            Ok(l) => l,
            Err(_) => TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|e| format!("Failed to bind local preview server: {e}"))?,
        };

        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read local preview address: {e}"))?
            .port();

        let (stop_tx, stop_rx) = watch::channel(false);
        let (reload_tx, _) = broadcast::channel::<String>(64);

        let server_root = canonical_root.clone();
        let server_reload_tx = reload_tx.clone();
        tokio::spawn(async move {
            run_preview_server(listener, server_root, stop_rx, server_reload_tx).await;
        });

        {
            let mut guard = self.inner.lock().map_err(|_| "Preview state lock poisoned".to_string())?;
            *guard = Some(RunningPreview {
                root: canonical_root.clone(),
                port,
                stop_tx,
                reload_tx,
            });
        }

        let base_url = format!("http://127.0.0.1:{port}");
        let url = build_file_url(&base_url, &canonical_root, initial_file.as_deref());
        Ok(LivePreviewInfo {
            port,
            base_url,
            url,
        })
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(running) = guard.take() {
                let _ = running.stop_tx.send(true);
            }
        }
    }

    pub fn notify_path(&self, path: &str) {
        if let Ok(guard) = self.inner.lock() {
            if let Some(running) = guard.as_ref() {
                let event = if path.to_ascii_lowercase().ends_with(".css") {
                    "refreshcss"
                } else {
                    "reload"
                };
                let _ = running.reload_tx.send(event.to_string());
            }
        }
    }
}

fn build_file_url(base_url: &str, root: &Path, initial_file: Option<&str>) -> String {
    let Some(file_str) = initial_file else {
        return format!("{base_url}/");
    };
    if let Ok((resolved, _)) = resolve_inside_workspace(root, Path::new(file_str), true) {
        if let Ok(rel) = resolved.strip_prefix(root) {
            let encoded = rel
                .components()
                .filter_map(|c| c.as_os_str().to_str())
                .map(percent_encode_segment)
                .collect::<Vec<_>>()
                .join("/");
            if !encoded.is_empty() {
                return format!("{base_url}/{encoded}");
            }
        }
    }
    format!("{base_url}/")
}

async fn run_preview_server(
    listener: TcpListener,
    root: PathBuf,
    mut stop_rx: watch::Receiver<bool>,
    reload_tx: broadcast::Sender<String>,
) {
    loop {
        tokio::select! {
            _ = stop_rx.changed() => {
                if *stop_rx.borrow() {
                    break;
                }
            }
            accept_res = listener.accept() => {
                match accept_res {
                    Ok((stream, _addr)) => {
                        let root_clone = root.clone();
                        let stop_clone = stop_rx.clone();
                        let reload_clone = reload_tx.clone();
                        tokio::spawn(async move {
                            let _ = handle_connection(stream, root_clone, stop_clone, reload_clone).await;
                        });
                    }
                    Err(_) => {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        }
    }
}

async fn handle_connection(
    mut stream: TcpStream,
    root: PathBuf,
    mut stop_rx: watch::Receiver<bool>,
    reload_tx: broadcast::Sender<String>,
) -> std::io::Result<()> {
    let mut buf = vec![0u8; 16384];
    let n = stream.read(&mut buf).await?;
    if n == 0 {
        return Ok(());
    }

    let req_str = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req_str.lines();
    let Some(request_line) = lines.next() else {
        return Ok(());
    };

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");

    // Validate Host header against DNS rebinding (exact loopback hostname match required)
    let mut host_ok = false;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("host") {
                let h = v.trim().to_ascii_lowercase();
                host_ok = if let Some(rest) = h.strip_prefix("[::1]") {
                    rest.is_empty()
                        || rest
                            .strip_prefix(':')
                            .is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
                } else {
                    let (host_only, port_ok) = match h.split_once(':') {
                        Some((host_part, port_part)) => (
                            host_part,
                            !port_part.is_empty() && port_part.chars().all(|c| c.is_ascii_digit()),
                        ),
                        None => (h.as_str(), true),
                    };
                    port_ok && (host_only == "127.0.0.1" || host_only == "localhost")
                };
            }
        }
    }

    if !host_ok {
        return write_simple_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden Host").await;
    }

    if method != "GET" && method != "HEAD" {
        return write_simple_response(&mut stream, "405 Method Not Allowed", "text/plain", b"Method Not Allowed").await;
    }

    let path_only = raw_target.split('?').next().unwrap_or("/");
    let decoded = percent_decode(path_only);

    if decoded == "/__buz_live_reload" {
        let headers = concat!(
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: text/event-stream\r\n",
            "Cache-Control: no-cache\r\n",
            "Connection: keep-alive\r\n",
            "Access-Control-Allow-Origin: *\r\n\r\n",
            ": connected\n\n"
        );
        stream.write_all(headers.as_bytes()).await?;
        stream.flush().await?;

        let mut rx = reload_tx.subscribe();
        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    if *stop_rx.borrow() {
                        break;
                    }
                }
                msg = rx.recv() => {
                    match msg {
                        Ok(evt) => {
                            let frame = format!("data: {evt}\n\n");
                            if stream.write_all(frame.as_bytes()).await.is_err() {
                                break;
                            }
                            if stream.flush().await.is_err() {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            if stream.write_all(b"data: reload\n\n").await.is_err() {
                                break;
                            }
                            let _ = stream.flush().await;
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
                _ = tokio::time::sleep(Duration::from_secs(25)) => {
                    if stream.write_all(b": ping\n\n").await.is_err() {
                        break;
                    }
                    let _ = stream.flush().await;
                }
            }
        }
        return Ok(());
    }

    let rel_str = decoded.trim_start_matches('/');
    let candidate = if rel_str.is_empty() {
        root.clone()
    } else {
        root.join(rel_str)
    };

    let Ok((resolved, _)) = resolve_inside_workspace(&root, &candidate, false) else {
        return write_simple_response(&mut stream, "403 Forbidden", "text/plain", b"Access Denied").await;
    };

    let target_file = if resolved.is_dir() {
        let idx = resolved.join("index.html");
        if idx.is_file() {
            Some(idx)
        } else {
            let idx_htm = resolved.join("index.htm");
            if idx_htm.is_file() {
                Some(idx_htm)
            } else {
                None
            }
        }
    } else if resolved.is_file() {
        Some(resolved.clone())
    } else {
        None
    };

    let Some(file_path) = target_file else {
        if resolved.is_dir() {
            let listing = render_directory_listing(&root, &resolved, &decoded);
            let body = listing.into_bytes();
            return write_response(&mut stream, "200 OK", "text/html; charset=utf-8", &body, method == "HEAD").await;
        }
        return write_simple_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"404 Not Found").await;
    };

    let Ok(raw_bytes) = std::fs::read(&file_path) else {
        return write_simple_response(&mut stream, "500 Internal Server Error", "text/plain", b"Failed to read file").await;
    };

    let mime = mime_for_path(&file_path);
    let body = if is_html_path(&file_path) {
        inject_live_reload(&raw_bytes)
    } else {
        raw_bytes
    };

    write_response(&mut stream, "200 OK", mime, &body, method == "HEAD").await
}

async fn write_simple_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    write_response(stream, status, content_type, body, false).await
}

async fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    head_only: bool,
) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store, no-cache, must-revalidate, max-age=0\r\nPragma: no-cache\r\nExpires: 0\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    if !head_only {
        stream.write_all(body).await?;
    }
    stream.flush().await
}

fn is_html_path(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("html") | Some("htm")
    )
}

fn inject_live_reload(raw: &[u8]) -> Vec<u8> {
    let html = String::from_utf8_lossy(raw);
    let lower = html.to_ascii_lowercase();
    if let Some(pos) = lower.rfind("</body>") {
        let mut out = String::with_capacity(html.len() + LIVE_RELOAD_SCRIPT.len() + 2);
        out.push_str(&html[..pos]);
        out.push_str(LIVE_RELOAD_SCRIPT);
        out.push_str(&html[pos..]);
        return out.into_bytes();
    }
    if let Some(pos) = lower.rfind("</html>") {
        let mut out = String::with_capacity(html.len() + LIVE_RELOAD_SCRIPT.len() + 2);
        out.push_str(&html[..pos]);
        out.push_str(LIVE_RELOAD_SCRIPT);
        out.push_str(&html[pos..]);
        return out.into_bytes();
    }
    let mut out = html.into_owned();
    out.push_str(LIVE_RELOAD_SCRIPT);
    out.into_bytes()
}

fn render_directory_listing(root: &Path, dir: &Path, req_path: &str) -> String {
    let mut entries: Vec<(String, bool)> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            entries.push((name, is_dir));
        }
    }
    entries.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase())));

    let base_prefix = if req_path.ends_with('/') {
        req_path.to_string()
    } else {
        format!("{req_path}/")
    };

    let mut items_html = String::new();
    if dir != root {
        items_html.push_str("<li><a href=\"../\">../</a></li>");
    }
    for (name, is_dir) in entries {
        let href = format!("{base_prefix}{}{}", percent_encode_segment(&name), if is_dir { "/" } else { "" });
        let label = if is_dir { format!("{name}/") } else { name };
        items_html.push_str(&format!(
            "<li><a href=\"{href}\">{}</a></li>",
            escape_html(&label)
        ));
    }

    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>Buz Live Preview — {}</title>\
        <style>body{{background:#09090b;color:#e4e4e7;font-family:system-ui,sans-serif;padding:24px;}}\
        h1{{font-size:15px;font-weight:600;color:#a1a1aa;margin-bottom:16px;}}\
        ul{{list-style:none;padding:0;margin:0;}}li{{margin:6px 0;}}\
        a{{color:#60a5fa;text-decoration:none;font-size:14px;}}a:hover{{text-decoration:underline;}}</style>\
        </head><body><h1>Index of {}</h1><ul>{items_html}</ul>{LIVE_RELOAD_SCRIPT}</body></html>",
        escape_html(req_path),
        escape_html(req_path),
    )
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("xml") => "application/xml; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("txt") | Some("md") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn from_hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_encode_segment(seg: &str) -> String {
    let mut out = String::with_capacity(seg.len());
    for b in seg.bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if safe {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn encodes_decodes_escapes_and_detects_mime_types() {
        assert_eq!(percent_encode_segment("my file (1).html"), "my%20file%20%281%29.html");
        assert_eq!(percent_decode("/my%20file%20%281%29.html"), "/my file (1).html");
        assert_eq!(percent_decode("/bad%ZZpath"), "/bad%ZZpath");
        assert_eq!(
            escape_html("<script>\"a & b\"</script>"),
            "&lt;script&gt;&quot;a &amp; b&quot;&lt;/script&gt;"
        );

        assert!(is_html_path(Path::new("index.html")));
        assert!(is_html_path(Path::new("PAGE.HTM")));
        assert!(!is_html_path(Path::new("app.js")));

        assert_eq!(mime_for_path(Path::new("a.html")), "text/html; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("a.css")), "text/css; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("a.mjs")), "application/javascript; charset=utf-8");
        assert_eq!(mime_for_path(Path::new("a.svg")), "image/svg+xml");
        assert_eq!(mime_for_path(Path::new("a.wasm")), "application/wasm");
        assert_eq!(mime_for_path(Path::new("a.unknown")), "application/octet-stream");
    }

    #[test]
    fn injects_live_reload_before_body_html_or_at_end() {
        let with_body = String::from_utf8(inject_live_reload(b"<html><body>hi</body></html>")).unwrap();
        assert!(with_body.contains("data-buz-live-reload"));
        assert!(with_body.find("data-buz-live-reload").unwrap() < with_body.find("</body>").unwrap());

        let with_html = String::from_utf8(inject_live_reload(b"<html><p>hi</p></html>")).unwrap();
        assert!(with_html.find("data-buz-live-reload").unwrap() < with_html.find("</html>").unwrap());

        let fragment = String::from_utf8(inject_live_reload(b"<h1>raw</h1>")).unwrap();
        assert!(fragment.starts_with("<h1>raw</h1>"));
        assert!(fragment.contains("data-buz-live-reload"));
    }

    #[test]
    fn renders_directory_listing_sorted_without_dotfiles_and_escaped() {
        let dir = tempdir().unwrap();
        let sub = dir.path().join("sub");
        std::fs::create_dir_all(sub.join("alpha_dir")).unwrap();
        std::fs::write(sub.join(".hidden"), "secret").unwrap();
        std::fs::write(sub.join("zebra.html"), "z").unwrap();

        let html = render_directory_listing(dir.path(), &sub, "/sub");
        assert!(html.contains("href=\"../\""));
        assert!(!html.contains(".hidden"));
        let dir_idx = html.find("alpha_dir/").unwrap();
        let file_idx = html.find("zebra.html").unwrap();
        assert!(dir_idx < file_idx);
    }

    async fn send_raw_http(port: u16, req: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(req.as_bytes()).await.unwrap();
        stream.flush().await.unwrap();
        let mut resp = Vec::new();
        stream.read_to_end(&mut resp).await.unwrap();
        String::from_utf8_lossy(&resp).into_owned()
    }

    #[tokio::test]
    async fn live_preview_server_serves_html_blocks_bad_hosts_methods_and_secrets() {
        let dir = tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::write(root.join("index.html"), "<html><body><h1>Hello Buz</h1></body></html>").unwrap();
        std::fs::write(root.join("style.css"), "body { color: red; }").unwrap();
        std::fs::write(root.join(".env"), "SECRET=123").unwrap();

        let state = LivePreviewState::default();
        let info = state
            .start(root.clone(), Some(root.join("index.html").to_string_lossy().into_owned()))
            .await
            .unwrap();
        assert!(info.url.ends_with("/index.html"));

        // Reusing same workspace root returns same port
        let reused = state.start(root.clone(), None).await.unwrap();
        assert_eq!(reused.port, info.port);
        assert_eq!(reused.url, format!("http://127.0.0.1:{}/", info.port));

        // Valid GET /index.html injects live-reload script
        let ok_resp = send_raw_http(
            info.port,
            &format!("GET /index.html HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(ok_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(ok_resp.contains("Hello Buz"));
        assert!(ok_resp.contains("data-buz-live-reload"));

        // HEAD returns headers without body
        let head_resp = send_raw_http(
            info.port,
            &format!("HEAD /style.css HTTP/1.1\r\nHost: localhost:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(head_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(!head_resp.contains("color: red"));

        // DNS rebinding guard blocks untrusted Host header and prefix-spoofed hosts
        let bad_host = send_raw_http(
            info.port,
            "GET /index.html HTTP/1.1\r\nHost: evil.example.com\r\n\r\n",
        )
        .await;
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        let spoofed_host = send_raw_http(
            info.port,
            "GET /index.html HTTP/1.1\r\nHost: localhost.evil.example.com:5500\r\n\r\n",
        )
        .await;
        assert!(spoofed_host.starts_with("HTTP/1.1 403 Forbidden"));

        // Non-GET/HEAD rejected with 405
        let bad_method = send_raw_http(
            info.port,
            &format!("POST /index.html HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(bad_method.starts_with("HTTP/1.1 405 Method Not Allowed"));

        // Secret .env and traversal blocked with 403
        let dotenv_resp = send_raw_http(
            info.port,
            &format!("GET /.env HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(dotenv_resp.starts_with("HTTP/1.1 403 Forbidden"));

        let secret_resp = send_raw_http(
            info.port,
            &format!("GET /../../etc/passwd HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(secret_resp.starts_with("HTTP/1.1 403 Forbidden"));

        // Missing file returns 404
        let missing_resp = send_raw_http(
            info.port,
            &format!("GET /does-not-exist.txt HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", info.port),
        )
        .await;
        assert!(missing_resp.starts_with("HTTP/1.1 404 Not Found"));

        state.notify_path("style.css");
        state.notify_path("index.html");
        state.stop();
    }
}
