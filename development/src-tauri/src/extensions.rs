use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MIN_REQUIRED_DISK_BYTES: u64 = 512 * 1024 * 1024; // 512 MiB floor

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DetectSpec {
    #[serde(default)]
    pub binaries: Vec<String>,
    #[serde(default)]
    pub version_args: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformArtifact {
    pub url: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub checksum_url: Option<String>,
    #[serde(default)]
    pub checksum_filename: Option<String>,
    pub archive_type: String,
    pub bin_subpath: String,
    #[serde(default)]
    pub strip_components: u8,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtensionEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    pub category: String,
    pub version: String,
    #[serde(default)]
    pub released_at: Option<String>,
    pub description: String,
    pub publisher: String,
    pub homepage: String,
    pub license: String,
    pub official_source: bool,
    #[serde(default)]
    pub requires: Vec<String>,
    #[serde(default)]
    pub is_plugin: bool,
    #[serde(default)]
    pub default_enabled: Option<bool>,
    #[serde(default)]
    pub detect: DetectSpec,
    #[serde(default)]
    pub run_commands: HashMap<String, String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub platforms: HashMap<String, PlatformArtifact>,
    #[serde(default)]
    pub contributes: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryIndex {
    pub schema_version: u32,
    pub registry_name: String,
    #[serde(default)]
    pub generated_at: Option<String>,
    pub count: usize,
    pub extensions: Vec<ExtensionEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledRecord {
    pub id: String,
    pub version: String,
    pub bin_dir: String,
    pub sha256: String,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtensionStatus {
    pub id: String,
    pub buz_installed: bool,
    pub system_detected: bool,
    pub installed_version: Option<String>,
    pub system_version: Option<String>,
    pub bin_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallProgressEvent {
    pub id: String,
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub speed_bps: Option<u64>,
    pub message: String,
}

/// Manages in-flight extension installation cancellation flags across Tauri commands.
#[derive(Default)]
pub struct ExtensionInstallState {
    active: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ExtensionInstallState {
    pub fn register(&self, id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.active.lock() {
            map.insert(id.to_string(), Arc::clone(&flag));
        }
        flag
    }

    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(map) = self.active.lock() {
            if let Some(flag) = map.get(id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }

    pub fn finish(&self, id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(id);
        }
    }
}

/// RAII guard that removes a staging directory automatically on error or cancellation.
struct StagingGuard {
    path: PathBuf,
    armed: bool,
}

impl StagingGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for StagingGuard {
    fn drop(&mut self) {
        if self.armed && self.path.exists() {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

/// Returns the standardized platform key used by `buz-extensions` manifests.
pub fn current_platform_key() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "windows-x86_64"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "windows-aarch64"
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "linux-x86_64"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "linux-aarch64"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "macos-aarch64"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "macos-x86_64"
    }
}

/// Default isolated directory for Buz IDE toolchains: `~/.buz-ide/toolchains`.
/// Prevents Windows from flashing a visible console (`cmd.exe`) window when spawning
/// background toolchain/detection commands from the GUI app.
#[cfg(target_os = "windows")]
fn configure_background_command(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn configure_background_command(_cmd: &mut Command) {}

pub fn default_toolchains_root() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("buz-ide"));
    home.join(".buz-ide").join("toolchains")
}

/// Validates that a remote URL uses HTTPS and belongs to the configured trusted hosts allowlist.
pub fn validate_trusted_https_url(url_str: &str, trusted_hosts: &[String]) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url_str)
        .map_err(|e| format!("Invalid URL '{url_str}': {e}"))?;
    if parsed.scheme() != "https" {
        return Err(format!(
            "Zero-Trust policy requires https:// URLs (got '{}')",
            parsed.scheme()
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL is missing a valid host".to_string())?
        .to_lowercase();
    let allowed = trusted_hosts
        .iter()
        .any(|h| h.trim().eq_ignore_ascii_case(&host));
    if !allowed {
        return Err(format!(
            "Host '{host}' is not in extensions.trusted_hosts allowlist"
        ));
    }
    Ok(())
}

/// Validates that a relative subpath cannot escape the target toolchain folder.
pub fn validate_safe_subpath(subpath: &str) -> Result<(), String> {
    if subpath.contains("..") || Path::new(subpath).is_absolute() {
        return Err(format!("Unsafe bin_subpath rejected: '{subpath}'"));
    }
    Ok(())
}

/// Queries available free disk space (in bytes) on the filesystem hosting `path`.
/// Returns `None` if the OS utility is unavailable so installations degrade gracefully.
pub fn available_disk_space_bytes(path: &Path) -> Option<u64> {
    let probe = if path.exists() {
        path.to_path_buf()
    } else {
        path.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."))
    };

    #[cfg(not(target_os = "windows"))]
    {
        let out = Command::new("df").args(["-Pk"]).arg(&probe).output().ok()?;
        if !out.status.success() {
            return None;
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let data_line = stdout.lines().nth(1)?;
        let cols: Vec<&str> = data_line.split_whitespace().collect();
        // POSIX `df -Pk`: Filesystem 1024-blocks Used Available Capacity Mounted
        let avail_kb: u64 = cols.get(3)?.parse().ok()?;
        Some(avail_kb.saturating_mul(1024))
    }

    #[cfg(target_os = "windows")]
    {
        let root_str = probe.to_string_lossy();
        let drive_letter = root_str.chars().next()?;
        if !drive_letter.is_ascii_alphabetic() {
            return None;
        }
        let ps = format!("(Get-PSDrive -Name '{drive_letter}').Free");
        let mut cmd = Command::new("powershell.exe");
        configure_background_command(&mut cmd);
        let out = cmd.args(["-NoProfile", "-Command", &ps]).output().ok()?;
        if !out.status.success() {
            return None;
        }
        String::from_utf8_lossy(&out.stdout).trim().parse::<u64>().ok()
    }
}

/// Ensures the target filesystem has at least `required_bytes` free before downloading.
pub fn check_free_disk_space(path: &Path, required_bytes: u64) -> Result<(), String> {
    let Some(avail) = available_disk_space_bytes(path) else {
        return Ok(());
    };
    if avail < required_bytes {
        let need_mb = required_bytes.div_ceil(1_048_576);
        let avail_mb = avail / 1_048_576;
        return Err(format!(
            "Not enough free disk space: need ~{need_mb} MB, only {avail_mb} MB available."
        ));
    }
    Ok(())
}

/// Incremental pure-Rust FIPS 180-4 SHA-256 hasher (constant O(1) memory for streaming downloads).
pub struct Sha256Hasher {
    state: [u32; 8],
    buffer: [u8; 64],
    buffer_len: usize,
    total_bytes: u64,
}

impl Default for Sha256Hasher {
    fn default() -> Self {
        Self::new()
    }
}

impl Sha256Hasher {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    pub fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buffer: [0u8; 64],
            buffer_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *state;
        for (&ki, &wi) in Self::K.iter().zip(w.iter()) {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(ki)
                .wrapping_add(wi);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(hh);
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);

        if self.buffer_len > 0 {
            let needed = 64 - self.buffer_len;
            if data.len() < needed {
                self.buffer[self.buffer_len..self.buffer_len + data.len()].copy_from_slice(data);
                self.buffer_len += data.len();
                return;
            }
            self.buffer[self.buffer_len..64].copy_from_slice(&data[..needed]);
            let block = self.buffer;
            Self::compress(&mut self.state, &block);
            self.buffer_len = 0;
            data = &data[needed..];
        }

        while data.len() >= 64 {
            let block: &[u8; 64] = data[..64].try_into().unwrap();
            Self::compress(&mut self.state, block);
            data = &data[64..];
        }

        if !data.is_empty() {
            self.buffer[..data.len()].copy_from_slice(data);
            self.buffer_len = data.len();
        }
    }

    pub fn finalize_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.buffer[self.buffer_len] = 0x80;
        self.buffer_len += 1;

        if self.buffer_len > 56 {
            for b in &mut self.buffer[self.buffer_len..64] {
                *b = 0;
            }
            let block = self.buffer;
            Self::compress(&mut self.state, &block);
            self.buffer = [0u8; 64];
            self.buffer_len = 0;
        } else {
            for b in &mut self.buffer[self.buffer_len..56] {
                *b = 0;
            }
        }

        self.buffer[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let final_block = self.buffer;
        Self::compress(&mut self.state, &final_block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{word:08x}");
        }
        out
    }
}

/// Pure-Rust FIPS 180-4 SHA-256 helper for byte slices.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256Hasher::new();
    hasher.update(data);
    hasher.finalize_hex()
}

/// Streams a file from disk in 64 KiB chunks to compute its SHA-256 digest in O(1) memory.
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path)
        .map_err(|e| format!("Failed to open '{}' for SHA-256 verification: {e}", path.display()))?;
    let mut hasher = Sha256Hasher::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed while reading '{}' for SHA-256: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize_hex())
}

fn decode_base64_simple(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return None,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// Extracts a 64-char SHA-256 hex digest from a GitHub Sigstore `.jsonl` attestation bundle.
fn parse_sigstore_jsonl_checksum(content: &str, target_filename: Option<&str>) -> Option<String> {
    for line in content.lines().map(str::trim).filter(|l| l.starts_with('{')) {
        let Ok(bundle) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let Some(payload_b64) = bundle
            .get("dsseEnvelope")
            .and_then(|e| e.get("payload"))
            .and_then(|p| p.as_str())
        else {
            continue;
        };
        let Some(decoded) = decode_base64_simple(payload_b64) else {
            continue;
        };
        let Ok(statement) = serde_json::from_slice::<serde_json::Value>(&decoded) else {
            continue;
        };
        let Some(subjects) = statement.get("subject").and_then(|s| s.as_array()) else {
            continue;
        };
        for subj in subjects {
            let name = subj.get("name").and_then(|n| n.as_str()).unwrap_or("");
            let digest = subj
                .get("digest")
                .and_then(|d| d.get("sha256"))
                .and_then(|h| h.as_str())
                .unwrap_or("");
            if digest.len() == 64 && digest.chars().all(|c| c.is_ascii_hexdigit()) {
                if let Some(target) = target_filename {
                    if name == target || name.ends_with(&format!("/{target}")) {
                        return Some(digest.to_lowercase());
                    }
                } else {
                    return Some(digest.to_lowercase());
                }
            }
        }
    }
    None
}

/// Parses `.sha256`, `.sha256.txt`, `SHA256SUMS`, or GitHub Sigstore `.jsonl` attestation files.
pub fn parse_checksum_file(content: &str, target_filename: Option<&str>) -> Result<String, String> {
    if let Some(hash) = parse_sigstore_jsonl_checksum(content, target_filename) {
        return Ok(hash);
    }
    let lines: Vec<&str> = content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect();

    if let Some(target) = target_filename {
        for line in &lines {
            let mut parts = line.split_whitespace();
            if let (Some(hash), Some(file_part)) = (parts.next(), parts.next()) {
                let cleaned_file = file_part.trim_start_matches('*');
                if (cleaned_file == target || cleaned_file.ends_with(&format!("/{target}")))
                    && hash.len() == 64
                    && hash.chars().all(|c| c.is_ascii_hexdigit())
                {
                    return Ok(hash.to_lowercase());
                }
            }
        }
        return Err(format!(
            "Checksum for '{target}' was not found in official checksum file"
        ));
    }

    for line in &lines {
        if let Some(first) = line.split_whitespace().next() {
            if first.len() == 64 && first.chars().all(|c| c.is_ascii_hexdigit()) {
                return Ok(first.to_lowercase());
            }
        }
    }

    Err("No valid SHA-256 digest found in checksum response".into())
}

/// Fetches the registry `index.json` from an HTTPS URL (Zero-Trust validated) or a local path.
/// Returns an empty registry cleanly if `registry_url` is blank.
pub async fn fetch_registry(
    registry_url: &str,
    trusted_hosts: &[String],
) -> Result<RegistryIndex, String> {
    let trimmed = registry_url.trim();
    if trimmed.is_empty() {
        return Ok(RegistryIndex {
            schema_version: 1,
            registry_name: "Buz IDE Extensions".into(),
            generated_at: None,
            count: 0,
            extensions: vec![],
        });
    }

    let raw = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        validate_trusted_https_url(trimmed, trusted_hosts)?;
        let client = reqwest::Client::builder()
            .user_agent("Buz-IDE/0.1")
            .build()
            .map_err(|e| format!("Failed to create HTTP client: {e}"))?;
        let resp = client
            .get(trimmed)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch extensions registry: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Registry returned HTTP {}", resp.status()));
        }
        resp.text()
            .await
            .map_err(|e| format!("Failed to read registry body: {e}"))?
    } else {
        let local_path = Path::new(trimmed);
        fs::read_to_string(local_path)
            .map_err(|e| format!("Failed to read local registry at '{}': {e}", trimmed))?
    };

    let index: RegistryIndex = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid registry JSON: {e}"))?;
    Ok(index)
}

/// Detects whether any of the extension's binaries already exist on the host machine.
pub fn detect_system_toolchain(spec: &DetectSpec) -> Option<String> {
    for bin in &spec.binaries {
        let mut cmd = Command::new(bin);
        configure_background_command(&mut cmd);
        let out = cmd.args(&spec.version_args).output();
        if let Ok(output) = out {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                let stderr = String::from_utf8_lossy(&output.stderr);
                let combined = if !stdout.trim().is_empty() {
                    stdout.trim().lines().next().unwrap_or("").to_string()
                } else {
                    stderr.trim().lines().next().unwrap_or("").to_string()
                };
                return Some(if combined.is_empty() {
                    "installed".into()
                } else {
                    combined
                });
            }
        }
    }
    None
}

/// Reads the installed metadata record for a specific extension inside `toolchains_root`.
pub fn read_installed_record(toolchains_root: &Path, id: &str) -> Option<InstalledRecord> {
    let record_path = toolchains_root.join(id).join("installed.json");
    let raw = fs::read_to_string(record_path).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Computes installation & system-detection status for a list of extensions.
pub fn get_extension_statuses(
    extensions: &[ExtensionEntry],
    toolchains_root: &Path,
) -> Vec<ExtensionStatus> {
    extensions
        .iter()
        .map(|ext| {
            if ext.is_plugin {
                return ExtensionStatus {
                    id: ext.id.clone(),
                    buz_installed: false,
                    system_detected: false,
                    installed_version: None,
                    system_version: None,
                    bin_dir: None,
                };
            }
            let record = read_installed_record(toolchains_root, &ext.id);
            let sys_ver = detect_system_toolchain(&ext.detect);
            ExtensionStatus {
                id: ext.id.clone(),
                buz_installed: record.is_some(),
                system_detected: sys_ver.is_some(),
                installed_version: record.as_ref().map(|r| r.version.clone()),
                system_version: sys_ver,
                bin_dir: record.map(|r| r.bin_dir),
            }
        })
        .collect()
}

/// Resolves `${installDir}` placeholders inside an extension's `env` map.
pub fn resolve_extension_env(
    ext_env: &HashMap<String, String>,
    install_dir: &Path,
) -> HashMap<String, String> {
    let dir_str = install_dir.to_string_lossy();
    ext_env
        .iter()
        .map(|(k, v)| (k.clone(), v.replace("${installDir}", &dir_str)))
        .collect()
}

/// Collects all `bin_dir` paths for extensions installed inside `toolchains_root`.
/// Used by `pty.rs` to automatically prepend installed toolchains to the IDE terminal's PATH.
pub fn collect_installed_toolchain_bins(toolchains_root: &Path) -> Vec<PathBuf> {
    let mut bins = Vec::new();
    let Ok(entries) = fs::read_dir(toolchains_root) else {
        return bins;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        if !entry.path().is_dir() {
            continue;
        }
        let rec_path = entry.path().join("installed.json");
        if let Ok(raw) = fs::read_to_string(&rec_path) {
            if let Ok(rec) = serde_json::from_str::<InstalledRecord>(&raw) {
                let bin_path = PathBuf::from(&rec.bin_dir);
                if bin_path.is_dir() {
                    bins.push(bin_path);
                }
            }
        }
    }
    bins
}

/// Collects all isolated environment variables (`CARGO_HOME`, `RUSTUP_HOME`, etc.)
/// declared by installed toolchains for automatic injection into the integrated terminal.
pub fn collect_installed_toolchain_env(toolchains_root: &Path) -> HashMap<String, String> {
    let mut env_map = HashMap::new();
    let Ok(entries) = fs::read_dir(toolchains_root) else {
        return env_map;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') || !entry.path().is_dir() {
            continue;
        }
        let rec_path = entry.path().join("installed.json");
        if let Ok(raw) = fs::read_to_string(&rec_path) {
            if let Ok(rec) = serde_json::from_str::<InstalledRecord>(&raw) {
                for (k, v) in rec.env {
                    let normalized = if k == "GOROOT" {
                        let root = PathBuf::from(&v);
                        let nested = root.join("go");
                        if !root.join("src").exists() && nested.join("src").exists() {
                            nested.to_string_lossy().into_owned()
                        } else {
                            v
                        }
                    } else if k == "JAVA_HOME" {
                        let root = PathBuf::from(&v);
                        let mac_home = root.join("Contents").join("Home");
                        if !root.join("bin").exists() && mac_home.join("bin").exists() {
                            mac_home.to_string_lossy().into_owned()
                        } else {
                            v
                        }
                    } else {
                        v
                    };
                    env_map.insert(k, normalized);
                }
            }
        }
    }
    env_map
}

fn check_cancelled(cancel_flag: &AtomicBool) -> Result<(), String> {
    if cancel_flag.load(Ordering::SeqCst) {
        Err("Installation cancelled by user".into())
    } else {
        Ok(())
    }
}

/// Sanitizes an archive entry path against Zip-Slip traversal and applies `strip_components`.
pub fn sanitize_archive_rel_path(
    raw: &Path,
    strip_components: u8,
) -> Result<Option<PathBuf>, String> {
    let mut parts = Vec::new();
    for comp in raw.components() {
        match comp {
            Component::Normal(seg) => parts.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!(
                    "Unsafe archive entry path rejected: '{}'",
                    raw.display()
                ));
            }
        }
    }
    let strip = strip_components as usize;
    if parts.len() <= strip {
        return Ok(None);
    }
    let mut out = PathBuf::new();
    for seg in &parts[strip..] {
        out.push(seg);
    }
    Ok(Some(out))
}

/// Standard silent, isolated arguments for `rustup-init`.
pub fn build_rustup_init_args() -> &'static [&'static str] {
    &[
        "-y",
        "--no-modify-path",
        "--profile",
        "minimal",
        "--default-toolchain",
        "stable",
    ]
}

/// Runs `rustup-init` silently inside the isolated staging directory (`CARGO_HOME` + `RUSTUP_HOME`),
/// polling `cancel_flag` so user cancellation terminates the bootstrap cleanly.
fn bootstrap_rust_toolchain(
    rustup_init_bin: &Path,
    staging_dir: &Path,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    let cargo_home = staging_dir.join("cargo");
    let rustup_home = staging_dir.join("rustup");
    fs::create_dir_all(&cargo_home)
        .map_err(|e| format!("Failed to create isolated CARGO_HOME: {e}"))?;
    fs::create_dir_all(&rustup_home)
        .map_err(|e| format!("Failed to create isolated RUSTUP_HOME: {e}"))?;

    let mut rustup_cmd = Command::new(rustup_init_bin);
    configure_background_command(&mut rustup_cmd);
    let mut child = rustup_cmd
        .args(build_rustup_init_args())
        .env("CARGO_HOME", &cargo_home)
        .env("RUSTUP_HOME", &rustup_home)
        .env("RUSTUP_INIT_SKIP_PATH_CHECK", "yes")
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch rustup-init: {e}"))?;

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Installation cancelled by user".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                if status.success() {
                    return Ok(());
                }
                let mut err_text = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut err_text);
                }
                let detail = err_text.lines().last().unwrap_or("unknown error");
                return Err(format!(
                    "Rust isolated bootstrap failed ({status}): {detail}"
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(150)),
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Failed while waiting for rustup-init: {e}"));
            }
        }
    }
}

/// Installs an extension safely with pre-download disk space checks, resumable `HTTP Range`
/// streaming downloads, live progress events, cancellation, Zero-Trust SHA-256 verification,
/// pure-Rust native extraction, silent Rust bootstrap, and atomic staging swap.
pub async fn install_extension_with_progress<F>(
    ext: &ExtensionEntry,
    toolchains_root: &Path,
    trusted_hosts: &[String],
    auto_add_user_path: bool,
    cancel_flag: Arc<AtomicBool>,
    on_progress: F,
) -> Result<InstalledRecord, String>
where
    F: Fn(InstallProgressEvent) + Send + Sync + 'static,
{
    if !ext.official_source {
        return Err(format!(
            "Refusing to install '{}': official_source must be true",
            ext.id
        ));
    }

    validate_extension_id(&ext.id)?;

    let platform_key = current_platform_key();
    let artifact = ext.platforms.get(platform_key).ok_or_else(|| {
        format!(
            "Extension '{}' does not have a package for platform '{}'",
            ext.id, platform_key
        )
    })?;

    validate_trusted_https_url(&artifact.url, trusted_hosts)?;
    validate_safe_subpath(&artifact.bin_subpath)?;

    let emit = |stage: &str,
                downloaded_bytes: u64,
                total_bytes: Option<u64>,
                percent: Option<u8>,
                speed_bps: Option<u64>,
                message: String| {
        on_progress(InstallProgressEvent {
            id: ext.id.clone(),
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            speed_bps,
            message,
        });
    };

    emit(
        "preparing",
        0,
        None,
        None,
        None,
        format!("Verifying official source for {}...", ext.name),
    );
    check_cancelled(&cancel_flag)?;

    fs::create_dir_all(toolchains_root)
        .map_err(|e| format!("Failed to create toolchains root: {e}"))?;
    check_free_disk_space(toolchains_root, MIN_REQUIRED_DISK_BYTES)?;

    let client = reqwest::Client::builder()
        .user_agent("Buz-IDE/0.1")
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    // 1. Resolve expected SHA-256 (pinned or official checksum_url)
    let expected_sha = if let Some(pinned) = &artifact.sha256 {
        pinned.to_lowercase()
    } else if let Some(cs_url) = &artifact.checksum_url {
        validate_trusted_https_url(cs_url, trusted_hosts)?;
        let cs_resp = client
            .get(cs_url)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch official checksum: {e}"))?;
        if !cs_resp.status().is_success() {
            return Err(format!(
                "Official checksum URL returned HTTP {}",
                cs_resp.status()
            ));
        }
        let cs_text = cs_resp
            .text()
            .await
            .map_err(|e| format!("Failed to read checksum body: {e}"))?;
        parse_checksum_file(&cs_text, artifact.checksum_filename.as_deref())?
    } else {
        return Err(format!(
            "Zero-Trust violation: '{}' has neither sha256 nor checksum_url",
            ext.id
        ));
    };

    check_cancelled(&cancel_flag)?;

    // 2. Resumable download file path inside `<toolchains_root>/.downloads/`
    let downloads_dir = toolchains_root.join(".downloads");
    fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Failed to create downloads cache dir: {e}"))?;
    let sha_tag: String = expected_sha.chars().take(12).collect();
    let part_path = downloads_dir.join(format!(
        "{}-{}.{}.part",
        ext.id, sha_tag, artifact.archive_type
    ));

    let existing_bytes = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(&artifact.url);
    if existing_bytes > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={existing_bytes}-"));
    }

    let mut resp = req
        .send()
        .await
        .map_err(|e| format!("Failed to download '{}': {e}", ext.name))?;

    let mut resuming = false;
    let mut downloaded: u64 = 0;
    let mut total_bytes: Option<u64> = None;
    let mut skip_stream = false;

    match resp.status() {
        reqwest::StatusCode::PARTIAL_CONTENT => {
            resuming = true;
            downloaded = existing_bytes;
            total_bytes = resp
                .content_length()
                .map(|rem| existing_bytes.saturating_add(rem));
        }
        reqwest::StatusCode::OK => {
            total_bytes = resp.content_length();
        }
        reqwest::StatusCode::RANGE_NOT_SATISFIABLE if existing_bytes > 0 => {
            // File may already be fully downloaded; verify SHA-256 first before re-downloading
            if let Ok(existing_sha) = sha256_file(&part_path) {
                if existing_sha == expected_sha {
                    downloaded = existing_bytes;
                    total_bytes = Some(existing_bytes);
                    skip_stream = true;
                }
            }
            if !skip_stream {
                let _ = fs::remove_file(&part_path);
                resp = client
                    .get(&artifact.url)
                    .send()
                    .await
                    .map_err(|e| format!("Failed to restart download for '{}': {e}", ext.name))?;
                if !resp.status().is_success() {
                    return Err(format!(
                        "Download failed with HTTP {} for '{}'",
                        resp.status(),
                        ext.name
                    ));
                }
                total_bytes = resp.content_length();
            }
        }
        status => {
            return Err(format!(
                "Download failed with HTTP {} for '{}'",
                status, ext.name
            ));
        }
    }

    // Pre-download disk space check scaled to actual archive size (~3x for extraction + staging)
    if let Some(total) = total_bytes {
        let required = total.saturating_mul(3).max(MIN_REQUIRED_DISK_BYTES);
        check_free_disk_space(toolchains_root, required)?;
    }

    // 3. Stream download chunks to `.part` file (preserving `.part` on network drop, deleting on Cancel)
    if !skip_stream {
        let file = if resuming {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part_path)
                .map_err(|e| format!("Failed to open partial download for resume: {e}"))?
        } else {
            File::create(&part_path)
                .map_err(|e| format!("Failed to create download file: {e}"))?
        };
        let mut out_file = BufWriter::new(file);
        let session_start_bytes = downloaded;
        let started_at = Instant::now();
        let mut last_emit = Instant::now();
        let stage_name = if resuming { "resuming" } else { "downloading" };

        emit(
            stage_name,
            downloaded,
            total_bytes,
            total_bytes.map(|t| {
                downloaded
                    .saturating_mul(100)
                    .checked_div(t)
                    .map_or(100, |p| p.min(100) as u8)
            }),
            Some(0),
            if resuming {
                format!("Resuming {}...", ext.name)
            } else {
                format!("Downloading {}...", ext.name)
            },
        );

        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Download stream interrupted (progress saved for resume): {e}"))?
        {
            if cancel_flag.load(Ordering::SeqCst) {
                drop(out_file);
                let _ = fs::remove_file(&part_path);
                emit(
                    "cancelled",
                    downloaded,
                    total_bytes,
                    None,
                    None,
                    "Installation cancelled".into(),
                );
                return Err("Installation cancelled by user".into());
            }
            out_file
                .write_all(&chunk)
                .map_err(|e| format!("Failed to write download chunk: {e}"))?;
            downloaded += chunk.len() as u64;

            if last_emit.elapsed().as_millis() >= 120 {
                let elapsed_secs = started_at.elapsed().as_secs_f64().max(0.05);
                let session_bytes = downloaded.saturating_sub(session_start_bytes);
                let speed_bps = (session_bytes as f64 / elapsed_secs) as u64;
                let pct = total_bytes.map(|t| {
                    downloaded
                        .saturating_mul(100)
                        .checked_div(t)
                        .map_or(100, |p| p.min(100) as u8)
                });
                emit(
                    "downloading",
                    downloaded,
                    total_bytes,
                    pct,
                    Some(speed_bps),
                    format!("Downloading {}...", ext.name),
                );
                last_emit = Instant::now();
            }
        }

        out_file
            .flush()
            .map_err(|e| format!("Failed to flush downloaded file: {e}"))?;
    }

    // 4. Verify SHA-256 across the complete downloaded file (O(1) RAM, resume-safe)
    emit(
        "verifying",
        downloaded,
        total_bytes,
        Some(100),
        None,
        "Verifying official SHA-256 checksum...".into(),
    );
    check_cancelled(&cancel_flag)?;

    let actual_sha = sha256_file(&part_path)?;
    if actual_sha != expected_sha {
        let _ = fs::remove_file(&part_path);
        return Err(format!(
            "SHA-256 mismatch for '{}'! Expected {}, got {}",
            ext.name, expected_sha, actual_sha
        ));
    }

    // 5. Create atomic staging directory and extract natively in pure Rust
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let staging_dir = toolchains_root.join(format!(".staging-{}-{stamp}", ext.id));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed to create staging dir: {e}"))?;
    let mut staging_guard = StagingGuard::new(staging_dir.clone());

    emit(
        "extracting",
        downloaded,
        total_bytes,
        Some(0),
        None,
        format!("Extracting {}...", ext.name),
    );
    extract_archive_native(
        &part_path,
        &staging_dir,
        &artifact.archive_type,
        artifact.strip_components,
        &cancel_flag,
        |pct| {
            emit(
                "extracting",
                downloaded,
                total_bytes,
                Some(pct),
                None,
                format!("Extracting {}...", ext.name),
            );
        },
    )?;

    // 6. Silent isolated Rust toolchain bootstrap (rustc + cargo ready immediately)
    if ext.id == "rust" && artifact.archive_type == "binary" {
        emit(
            "configuring",
            downloaded,
            total_bytes,
            None,
            None,
            "Bootstrapping isolated Rust toolchain (rustc & cargo)...".into(),
        );
        let rustup_bin = staging_dir.join("bin").join(if cfg!(target_os = "windows") {
            "rustup-init.exe"
        } else {
            "rustup-init"
        });
        bootstrap_rust_toolchain(&rustup_bin, &staging_dir, &cancel_flag)?;
    }

    // 7. Write installed.json (with resolved isolated env vars) and atomically swap into place
    emit(
        "configuring",
        downloaded,
        total_bytes,
        Some(98),
        None,
        "Finalizing isolated toolchain...".into(),
    );
    check_cancelled(&cancel_flag)?;

    let target_dir = toolchains_root.join(&ext.id);
    let bin_dir = target_dir.join(&artifact.bin_subpath);
    let resolved_env = resolve_extension_env(&ext.env, &target_dir);
    let record = InstalledRecord {
        id: ext.id.clone(),
        version: ext.version.clone(),
        bin_dir: bin_dir.to_string_lossy().into_owned(),
        sha256: actual_sha,
        env: resolved_env,
    };
    let rec_json = serde_json::to_string_pretty(&record)
        .map_err(|e| format!("Failed to serialize installed record: {e}"))?;
    fs::write(staging_dir.join("installed.json"), rec_json)
        .map_err(|e| format!("Failed to write installed.json: {e}"))?;

    let backup_dir = toolchains_root.join(format!(".backup-{}-{stamp}", ext.id));
    let had_existing = target_dir.exists();
    if had_existing {
        fs::rename(&target_dir, &backup_dir)
            .map_err(|e| format!("Failed to stage previous install backup: {e}"))?;
    }
    if let Err(rename_err) = fs::rename(&staging_dir, &target_dir) {
        if had_existing && backup_dir.exists() {
            let _ = fs::rename(&backup_dir, &target_dir);
        }
        return Err(format!("Failed to finalize toolchain directory: {rename_err}"));
    }
    staging_guard.disarm();
    let _ = fs::remove_file(&part_path);
    if had_existing && backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }

    if auto_add_user_path {
        let _ = register_user_path(&bin_dir);
    }

    emit(
        "done",
        downloaded,
        total_bytes,
        Some(100),
        None,
        format!("{} is ready!", ext.name),
    );

    Ok(record)
}

/// Backward-compatible wrapper without progress callback or cancellation.
pub async fn install_extension(
    ext: &ExtensionEntry,
    toolchains_root: &Path,
    trusted_hosts: &[String],
    auto_add_user_path: bool,
) -> Result<InstalledRecord, String> {
    install_extension_with_progress(
        ext,
        toolchains_root,
        trusted_hosts,
        auto_add_user_path,
        Arc::new(AtomicBool::new(false)),
        |_| {},
    )
    .await
}

/// Pure-Rust native archive extractor supporting `zip`, `tar.gz`, `tar.xz`, and standalone `binary`
/// with Zip-Slip path sanitization, cancellation checks, and progress reporting.
pub fn extract_archive_native<F>(
    archive_path: &Path,
    dest_dir: &Path,
    archive_type: &str,
    strip_components: u8,
    cancel_flag: &AtomicBool,
    on_percent: F,
) -> Result<(), String>
where
    F: Fn(u8),
{
    match archive_type {
        "zip" => {
            let file = File::open(archive_path)
                .map_err(|e| format!("Failed to open zip archive: {e}"))?;
            let mut archive = zip::ZipArchive::new(file)
                .map_err(|e| format!("Invalid zip archive: {e}"))?;
            let total = archive.len().max(1);
            let mut last_pct: u8 = 0;

            for i in 0..archive.len() {
                check_cancelled(cancel_flag)?;
                let mut entry = archive
                    .by_index(i)
                    .map_err(|e| format!("Failed to read zip entry #{i}: {e}"))?;
                let raw_path = Path::new(entry.name());
                let Some(rel_path) = sanitize_archive_rel_path(raw_path, strip_components)? else {
                    continue;
                };
                let out_path = dest_dir.join(&rel_path);

                if entry.is_dir() {
                    fs::create_dir_all(&out_path)
                        .map_err(|e| format!("Failed to create dir '{}': {e}", out_path.display()))?;
                } else {
                    if let Some(parent) = out_path.parent() {
                        fs::create_dir_all(parent).map_err(|e| {
                            format!("Failed to create parent dir '{}': {e}", parent.display())
                        })?;
                    }
                    let mut out_file = File::create(&out_path)
                        .map_err(|e| format!("Failed to create '{}': {e}", out_path.display()))?;
                    io::copy(&mut entry, &mut out_file)
                        .map_err(|e| format!("Failed to extract '{}': {e}", out_path.display()))?;
                    #[cfg(unix)]
                    if let Some(mode) = entry.unix_mode() {
                        use std::os::unix::fs::PermissionsExt;
                        let safe_mode = mode & 0o0777;
                        let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(safe_mode));
                    }
                }

                let pct = (((i + 1) * 100) / total).min(100) as u8;
                if pct >= last_pct.saturating_add(3) || pct == 100 {
                    on_percent(pct);
                    last_pct = pct;
                }
            }
            Ok(())
        }
        "tar.gz" => {
            let file = File::open(archive_path)
                .map_err(|e| format!("Failed to open tar.gz archive: {e}"))?;
            let decoder = GzDecoder::new(BufReader::new(file));
            unpack_tar_stream(decoder, dest_dir, strip_components, cancel_flag, &on_percent)
        }
        "tar.xz" => {
            let file = File::open(archive_path)
                .map_err(|e| format!("Failed to open tar.xz archive: {e}"))?;
            let temp_tar_path = dest_dir.join(".decompressed.tar");
            {
                let mut reader = BufReader::new(file);
                let mut writer = BufWriter::new(
                    File::create(&temp_tar_path)
                        .map_err(|e| format!("Failed to create temp tar file: {e}"))?,
                );
                lzma_rs::xz_decompress(&mut reader, &mut writer)
                    .map_err(|e| format!("Failed to decompress xz stream: {e}"))?;
                writer
                    .flush()
                    .map_err(|e| format!("Failed to flush decompressed tar: {e}"))?;
            }
            check_cancelled(cancel_flag)?;
            on_percent(40);
            let tar_file = File::open(&temp_tar_path)
                .map_err(|e| format!("Failed to open decompressed tar: {e}"))?;
            let res = unpack_tar_stream(
                BufReader::new(tar_file),
                dest_dir,
                strip_components,
                cancel_flag,
                &|p| on_percent(40 + ((p as u16 * 60) / 100) as u8),
            );
            let _ = fs::remove_file(&temp_tar_path);
            res
        }
        "binary" => {
            check_cancelled(cancel_flag)?;
            let bin_folder = dest_dir.join("bin");
            fs::create_dir_all(&bin_folder)
                .map_err(|e| format!("Failed to create bin dir: {e}"))?;
            let dest_bin = bin_folder.join(if cfg!(target_os = "windows") {
                "rustup-init.exe"
            } else {
                "rustup-init"
            });
            fs::copy(archive_path, &dest_bin)
                .map_err(|e| format!("Failed to stage binary: {e}"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&dest_bin, fs::Permissions::from_mode(0o755));
            }
            on_percent(100);
            Ok(())
        }
        other => Err(format!("Unsupported archive_type '{other}'")),
    }
}

fn unpack_tar_stream<R: io::Read, F: Fn(u8)>(
    reader: R,
    dest_dir: &Path,
    strip_components: u8,
    cancel_flag: &AtomicBool,
    on_percent: &F,
) -> Result<(), String> {
    let mut archive = tar::Archive::new(reader);
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to iterate tar entries: {e}"))?;
    let mut processed: usize = 0;

    for entry_res in entries {
        check_cancelled(cancel_flag)?;
        let mut entry = entry_res.map_err(|e| format!("Corrupt tar entry: {e}"))?;
        let entry_type = entry.header().entry_type();
        if entry_type.is_symlink() || entry_type.is_hard_link() {
            if let Ok(Some(link_target)) = entry.link_name() {
                if link_target.is_absolute()
                    || link_target
                        .components()
                        .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
                {
                    return Err(format!(
                        "Unsafe tar link target rejected: '{}'",
                        link_target.display()
                    ));
                }
            } else {
                continue;
            }
        } else if !entry_type.is_file() && !entry_type.is_dir() {
            continue;
        }
        let raw_path = entry
            .path()
            .map_err(|e| format!("Invalid tar entry path: {e}"))?
            .into_owned();
        let Some(rel_path) = sanitize_archive_rel_path(&raw_path, strip_components)? else {
            continue;
        };
        let out_path = dest_dir.join(&rel_path);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent dir '{}': {e}", parent.display()))?;
        }
        entry
            .unpack(&out_path)
            .map_err(|e| format!("Failed to unpack '{}': {e}", out_path.display()))?;

        processed += 1;
        if processed.is_multiple_of(40) {
            let approx_pct = ((processed / 20).min(95)) as u8;
            on_percent(approx_pct);
        }
    }
    on_percent(100);
    Ok(())
}

/// Registers `bin_dir` in the current user's PATH without requiring Admin/sudo privileges.
fn register_user_path(bin_dir: &Path) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let dir_str = bin_dir.to_string_lossy();
        if let Some(home) = std::env::var_os("HOME") {
            let home_path = PathBuf::from(home);
            let mut profiles = vec![home_path.join(".profile")];
            if cfg!(target_os = "macos") {
                profiles.push(home_path.join(".zprofile"));
            }
            let line = format!("export PATH=\"{dir_str}:$PATH\" # buz-ide-toolchain\n");
            for profile in profiles {
                let existing = fs::read_to_string(&profile).unwrap_or_default();
                if !existing.contains(&*dir_str) {
                    let mut updated = existing;
                    if !updated.is_empty() && !updated.ends_with('\n') {
                        updated.push('\n');
                    }
                    updated.push_str(&line);
                    let _ = fs::write(&profile, updated);
                }
            }
        }
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let ps = "$bin = $env:BUZ_TOOLCHAIN_BIN; if (-not $bin) { exit 0 }; $p = [Environment]::GetEnvironmentVariable('Path', 'User'); $parts = @(if ($p) { $p -split ';' | Where-Object { $_ -ne '' } }); if (-not ($parts | Where-Object { $_.TrimEnd('\\') -ieq $bin.TrimEnd('\\') })) { $next = if ($p -and $p.Trim() -ne '') { $bin + ';' + $p } else { $bin }; [Environment]::SetEnvironmentVariable('Path', $next, 'User') }";
        let mut cmd = Command::new("powershell.exe");
        configure_background_command(&mut cmd);
        let _ = cmd
            .env("BUZ_TOOLCHAIN_BIN", bin_dir)
            .args(["-NoProfile", "-NonInteractive", "-Command", ps])
            .status();
        Ok(())
    }
}

/// Removes an isolated toolchain installation cleanly.
pub fn uninstall_extension(id: &str, toolchains_root: &Path) -> Result<(), String> {
    validate_extension_id(id)?;
    let target_dir = toolchains_root.join(id);
    if target_dir.exists() {
        fs::remove_dir_all(&target_dir)
            .map_err(|e| format!("Failed to remove extension '{id}': {e}"))?;
    }
    Ok(())
}


pub type ExtensionSettingsMap = HashMap<String, serde_json::Value>;
pub type AllExtensionSettings = HashMap<String, ExtensionSettingsMap>;

pub fn default_extension_settings_path() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("buz-ide"));
    home.join(".buz-ide").join("extension-settings.json")
}

pub fn validate_extension_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id == "."
        || id.len() > 128
        || id.contains("..")
        || id.contains('/')
        || id.contains('\\')
        || matches!(id.as_bytes().first(), Some(b) if !b.is_ascii_alphanumeric())
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err(format!("Invalid extension id '{id}'"));
    }
    Ok(())
}

pub fn load_all_extension_settings(path: &Path) -> Result<AllExtensionSettings, String> {
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read extension settings at {}: {e}", path.display()))?;
    if raw.trim().is_empty() {
        return Ok(HashMap::new());
    }
    serde_json::from_str::<AllExtensionSettings>(&raw)
        .map_err(|e| format!("Invalid JSON in extension settings: {e}"))
}

fn write_all_extension_settings_atomic(
    path: &Path,
    all: &AllExtensionSettings,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create settings dir {}: {e}", parent.display()))?;
    }
    let serialized = serde_json::to_string_pretty(all)
        .map_err(|e| format!("Failed to serialize extension settings: {e}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = path.with_extension(format!("json.tmp.{stamp}"));
    fs::write(&tmp_path, serialized)
        .map_err(|e| format!("Failed to write temporary extension settings: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        // Fallback for Windows if destination exists and rename fails
        let _ = fs::remove_file(path);
        fs::rename(&tmp_path, path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!("Failed to commit extension settings ({rename_err} / {e})")
        })?;
    }
    Ok(())
}

pub fn get_extension_settings(id: &str, path: &Path) -> Result<ExtensionSettingsMap, String> {
    validate_extension_id(id)?;
    let all = load_all_extension_settings(path)?;
    Ok(all.get(id).cloned().unwrap_or_default())
}

pub fn set_extension_settings(
    id: &str,
    settings: ExtensionSettingsMap,
    path: &Path,
) -> Result<ExtensionSettingsMap, String> {
    validate_extension_id(id)?;
    let mut all = load_all_extension_settings(path)?;
    if settings.is_empty() {
        all.remove(id);
    } else {
        all.insert(id.to_string(), settings.clone());
    }
    write_all_extension_settings_atomic(path, &all)?;
    Ok(settings)
}

pub fn reset_extension_settings(id: &str, path: &Path) -> Result<(), String> {
    validate_extension_id(id)?;
    let mut all = load_all_extension_settings(path)?;
    if all.remove(id).is_some() {
        write_all_extension_settings_atomic(path, &all)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use tempfile::tempdir;

    #[test]
    fn sha256_matches_nist_fips_180_4_vectors_and_streaming_file() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );

        let mut streaming = Sha256Hasher::new();
        streaming.update(b"abcdbcdecdef");
        streaming.update(b"defgefghfghighijhijk");
        streaming.update(b"ijkljklmklmnlmnomnopnopq");
        assert_eq!(
            streaming.finalize_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );

        let tmp = tempdir().unwrap();
        let sample = tmp.path().join("sample.part");
        fs::write(&sample, b"abc").unwrap();
        assert_eq!(
            sha256_file(&sample).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn checks_disk_space_and_formats_clear_error() {
        let tmp = tempdir().unwrap();
        assert!(check_free_disk_space(tmp.path(), 1024).is_ok());
        if available_disk_space_bytes(tmp.path()).is_some() {
            let err = check_free_disk_space(tmp.path(), u64::MAX / 2).unwrap_err();
            assert!(err.contains("Not enough free disk space"));
        }
    }

    #[test]
    fn resolves_and_collects_isolated_env_vars_and_rustup_args() {
        let args = build_rustup_init_args();
        assert!(args.contains(&"-y"));
        assert!(args.contains(&"--no-modify-path"));
        assert!(args.contains(&"minimal"));

        let tmp = tempdir().unwrap();
        let rust_dir = tmp.path().join("rust");
        let rust_bin = rust_dir.join("cargo").join("bin");
        fs::create_dir_all(&rust_bin).unwrap();

        let mut raw_env = HashMap::new();
        raw_env.insert("CARGO_HOME".into(), "${installDir}/cargo".into());
        raw_env.insert("RUSTUP_HOME".into(), "${installDir}/rustup".into());
        let resolved = resolve_extension_env(&raw_env, &rust_dir);
        assert!(resolved["CARGO_HOME"].ends_with("rust/cargo"));
        assert!(resolved["RUSTUP_HOME"].ends_with("rust/rustup"));

        let rec = InstalledRecord {
            id: "rust".into(),
            version: "1.29.2".into(),
            bin_dir: rust_bin.to_string_lossy().into_owned(),
            sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(),
            env: resolved,
        };
        fs::write(
            rust_dir.join("installed.json"),
            serde_json::to_string(&rec).unwrap(),
        )
        .unwrap();

        let collected_env = collect_installed_toolchain_env(tmp.path());
        assert_eq!(collected_env.get("CARGO_HOME"), rec.env.get("CARGO_HOME"));
        assert_eq!(collected_env.get("RUSTUP_HOME"), rec.env.get("RUSTUP_HOME"));
    }

    #[test]
    fn parses_single_and_multi_line_checksum_files() {
        let single = "849d380ab0a64d9098e7d3a2de28beb73841c3b255c8284f019ccd8748c5eb5b  OpenJDK25U-jdk.zip\n";
        assert_eq!(
            parse_checksum_file(single, None).unwrap(),
            "849d380ab0a64d9098e7d3a2de28beb73841c3b255c8284f019ccd8748c5eb5b"
        );

        let sums = "\
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  other.tar.gz\n\
d32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847 *cpython-3.14.tar.gz\n";
        assert_eq!(
            parse_checksum_file(sums, Some("cpython-3.14.tar.gz")).unwrap(),
            "d32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847"
        );
        assert!(parse_checksum_file(sums, Some("missing.tar.gz")).is_err());
    }

    #[test]
    fn enforces_zero_trust_https_and_host_allowlist() {
        let hosts = vec!["go.dev".to_string(), "github.com".to_string()];
        assert!(validate_trusted_https_url("https://go.dev/dl/go.zip", &hosts).is_ok());
        assert!(validate_trusted_https_url("http://go.dev/dl/go.zip", &hosts).is_err());
        assert!(validate_trusted_https_url("https://untrusted.example/go.zip", &hosts).is_err());
        assert!(validate_safe_subpath("../escape").is_err());
        assert!(validate_safe_subpath("go/bin").is_ok());
    }

    #[test]
    fn sanitizes_archive_paths_and_blocks_zip_slip() {
        assert!(sanitize_archive_rel_path(Path::new("../evil.sh"), 0).is_err());
        assert!(sanitize_archive_rel_path(Path::new("/etc/passwd"), 0).is_err());
        assert_eq!(
            sanitize_archive_rel_path(Path::new("topdir/bin/python"), 1).unwrap(),
            Some(PathBuf::from("bin/python"))
        );
        assert_eq!(
            sanitize_archive_rel_path(Path::new("topdir"), 1).unwrap(),
            None
        );
    }

    #[test]
    fn extracts_zip_and_tar_gz_natively_and_respects_cancel() {
        let tmp = tempdir().unwrap();

        let zip_path = tmp.path().join("sample.zip");
        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("root/bin/tool.txt", opts).unwrap();
            zw.write_all(b"hello-zip").unwrap();
            zw.finish().unwrap();
        }
        let zip_dest = tmp.path().join("zip_out");
        fs::create_dir_all(&zip_dest).unwrap();
        let cancel = AtomicBool::new(false);
        extract_archive_native(&zip_path, &zip_dest, "zip", 1, &cancel, |_| {}).unwrap();
        assert_eq!(
            fs::read_to_string(zip_dest.join("bin/tool.txt")).unwrap(),
            "hello-zip"
        );

        let cancelled = AtomicBool::new(true);
        assert!(extract_archive_native(&zip_path, &zip_dest, "zip", 1, &cancelled, |_| {}).is_err());

        let tgz_path = tmp.path().join("sample.tar.gz");
        {
            let f = File::create(&tgz_path).unwrap();
            let enc = GzEncoder::new(f, Compression::default());
            let mut builder = tar::Builder::new(enc);
            let payload = b"hello-targz";
            let mut header = tar::Header::new_gnu();
            header.set_size(payload.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, "pkg/bin/hello.txt", &payload[..])
                .unwrap();
            builder.finish().unwrap();
        }
        let tgz_dest = tmp.path().join("tgz_out");
        fs::create_dir_all(&tgz_dest).unwrap();
        extract_archive_native(&tgz_path, &tgz_dest, "tar.gz", 1, &cancel, |_| {}).unwrap();
        assert_eq!(
            fs::read_to_string(tgz_dest.join("bin/hello.txt")).unwrap(),
            "hello-targz"
        );
    }

    #[test]
    fn collects_and_uninstalls_isolated_toolchains() {
        let tmp = tempdir().unwrap();
        let go_bin = tmp.path().join("go").join("go").join("bin");
        fs::create_dir_all(&go_bin).unwrap();
        let rec = InstalledRecord {
            id: "go".into(),
            version: "1.27.5".into(),
            bin_dir: go_bin.to_string_lossy().into_owned(),
            sha256: "174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91".into(),
            env: HashMap::new(),
        };
        fs::write(
            tmp.path().join("go").join("installed.json"),
            serde_json::to_string(&rec).unwrap(),
        )
        .unwrap();

        fs::create_dir_all(tmp.path().join(".staging-python-123")).unwrap();

        let bins = collect_installed_toolchain_bins(tmp.path());
        assert_eq!(bins.len(), 1);
        assert_eq!(bins[0], go_bin);

        uninstall_extension("go", tmp.path()).unwrap();
        assert!(collect_installed_toolchain_bins(tmp.path()).is_empty());
        assert!(uninstall_extension("../evil", tmp.path()).is_err());
    }

    #[tokio::test]
    async fn fetches_empty_when_registry_url_blank_and_loads_local_index() {
        let empty = fetch_registry("", &[]).await.unwrap();
        assert_eq!(empty.count, 0);
        assert!(empty.extensions.is_empty());

        let tmp = tempdir().unwrap();
        let idx_path = tmp.path().join("index.json");
        fs::write(
            &idx_path,
            r#"{"schema_version":1,"registry_name":"Test","count":0,"extensions":[]}"#,
        )
        .unwrap();
        let loaded = fetch_registry(&idx_path.to_string_lossy(), &[])
            .await
            .unwrap();
        assert_eq!(loaded.registry_name, "Test");
    }
}
