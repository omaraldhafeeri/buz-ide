use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgressEvent {
    pub stage: String, // "downloading" | "installing" | "ready"
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

pub async fn check_for_update(app: &AppHandle) -> Result<UpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|e| format!("Updater is not configured: {e}"))?;

    match updater
        .check()
        .await
        .map_err(|e| format!("Failed to check for updates: {e}"))?
    {
        Some(update) => Ok(UpdateInfo {
            available: true,
            current_version,
            version: Some(update.version.clone()),
            notes: update.body.clone(),
            pub_date: update.date.map(|d| d.to_string()),
        }),
        None => Ok(UpdateInfo {
            available: false,
            current_version,
            version: None,
            notes: None,
            pub_date: None,
        }),
    }
}

pub async fn download_and_install_update(app: &AppHandle) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|e| format!("Updater is not configured: {e}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Failed to check for updates: {e}"))?
    else {
        return Err("No update available.".into());
    };

    let mut downloaded: u64 = 0;
    let app_for_progress = app.clone();
    let app_for_finish = app.clone();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let percent = content_len
                    .filter(|&t| t > 0)
                    .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
                let _ = app_for_progress.emit(
                    "updater://progress",
                    UpdateProgressEvent {
                        stage: "downloading".into(),
                        downloaded,
                        total: content_len,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_for_finish.emit(
                    "updater://progress",
                    UpdateProgressEvent {
                        stage: "ready".into(),
                        downloaded,
                        total: Some(downloaded),
                        percent: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Update installation failed: {e}"))?;

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_update_info_and_progress_event_contracts() {
        let info = UpdateInfo {
            available: true,
            current_version: "0.1.0".into(),
            version: Some("0.2.0".into()),
            notes: Some("Bug fixes".into()),
            pub_date: Some("2026-12-20".into()),
        };
        let v = serde_json::to_value(&info).unwrap();
        assert_eq!(v["available"], true);
        assert_eq!(v["current_version"], "0.1.0");
        assert_eq!(v["version"], "0.2.0");

        let progress = UpdateProgressEvent {
            stage: "downloading".into(),
            downloaded: 512,
            total: Some(1024),
            percent: Some(50),
        };
        let pv = serde_json::to_value(&progress).unwrap();
        assert_eq!(pv["stage"], "downloading");
        assert_eq!(pv["downloaded"], 512);
        assert_eq!(pv["total"], 1024);
        assert_eq!(pv["percent"], 50);
    }
}
