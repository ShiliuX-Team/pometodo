//! Community preview compatibility API. No official updater, network, cache or process launch.
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    current_version: String,
    channel: &'static str,
    installation_mode: &'static str,
    available: bool,
    release: Option<()>,
}

fn community_check() -> UpdateCheck {
    UpdateCheck {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        channel: "community-preview",
        installation_mode: if cfg!(target_os = "macos") { "manual" } else { "automatic" },
        available: false,
        release: None,
    }
}

fn reject_update() -> Result<(), String> {
    crate::runtime_profile::require_updates()?;
    // Even if another profile is configured incorrectly, this build cannot update itself.
    Err("Community preview: use a separately downloaded release.".into())
}

#[tauri::command]
pub async fn pometodo_check_update() -> Result<UpdateCheck, String> {
    Ok(community_check())
}

#[tauri::command]
pub async fn pometodo_download_update() -> Result<(), String> {
    reject_update()
}

#[tauri::command]
pub async fn pometodo_install_update() -> Result<(), String> {
    reject_update()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compatibility_response_never_offers_an_update() {
        let response = serde_json::to_value(community_check()).unwrap();
        assert_eq!(response["currentVersion"], env!("CARGO_PKG_VERSION"));
        assert_eq!(response["channel"], "community-preview");
        assert_eq!(response["available"], false);
        assert!(response["release"].is_null());
        assert_eq!(response["installationMode"], if cfg!(target_os = "macos") { "manual" } else { "automatic" });
    }

    #[test]
    fn community_download_and_install_are_denied() {
        assert!(reject_update().is_err());
    }
}
