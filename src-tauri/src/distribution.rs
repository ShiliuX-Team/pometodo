use pometodo_core::smart_arrange::{SmartArrangePreferences, SmartArrangeSource};

pub const OFFICIAL_SERVICES: bool = cfg!(feature = "official-services");
pub const SERVICE_MODE: &str = if OFFICIAL_SERVICES {
    "official"
} else {
    "byok"
};
pub const UPDATE_CHANNEL: &str = if OFFICIAL_SERVICES {
    "standalone"
} else {
    "byok"
};
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum UpdatePlatform {
    Windows,
    MacosX86_64,
}

pub(crate) const UPDATE_PLATFORM: UpdatePlatform = if cfg!(target_os = "macos") {
    UpdatePlatform::MacosX86_64
} else {
    UpdatePlatform::Windows
};

pub(crate) const fn manifest_url_for(platform: UpdatePlatform, official: bool) -> &'static str {
    match (platform, official) {
        (UpdatePlatform::Windows, true) => {
            "https://community-no-update.invalid/downloads/pometodo/latest/release.json"
        }
        (UpdatePlatform::Windows, false) => {
            "https://community-no-update.invalid/downloads/pometodo/byok/latest/release.json"
        }
        (UpdatePlatform::MacosX86_64, true) => {
            "https://community-no-update.invalid/downloads/pometodo/macos/latest/release.json"
        }
        (UpdatePlatform::MacosX86_64, false) => {
            "https://community-no-update.invalid/downloads/pometodo/byok/macos/latest/release.json"
        }
    }
}

pub(crate) const fn download_path_for(platform: UpdatePlatform, official: bool) -> &'static str {
    match (platform, official) {
        (UpdatePlatform::Windows, true) => "/downloads/pometodo/releases/",
        (UpdatePlatform::Windows, false) => "/downloads/pometodo/byok/releases/",
        (UpdatePlatform::MacosX86_64, true) => "/downloads/pometodo/macos/releases/",
        (UpdatePlatform::MacosX86_64, false) => "/downloads/pometodo/byok/macos/releases/",
    }
}

pub const MANIFEST_URL: &str = manifest_url_for(UPDATE_PLATFORM, OFFICIAL_SERVICES);
// Semantic assets share this original channel boundary across platforms.
// Installer downloads use download_path_for with their explicit platform.
pub const DOWNLOAD_PATH: &str = download_path_for(UpdatePlatform::Windows, OFFICIAL_SERVICES);

pub fn effective_preferences(mut value: SmartArrangePreferences) -> SmartArrangePreferences {
    if !OFFICIAL_SERVICES && value.source == SmartArrangeSource::Official {
        value.enabled = false;
        value.source = SmartArrangeSource::Byok;
    }
    value
}

pub fn validate_preferences(value: &SmartArrangePreferences) -> Result<(), String> {
    if !OFFICIAL_SERVICES && value.source != SmartArrangeSource::Byok {
        return Err("请使用自有 Key 配置智能整理".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_selection_is_validated_without_auto_enabling_or_changing_byok() {
        for enabled in [false, true] {
            let byok = SmartArrangePreferences {
                enabled,
                source: SmartArrangeSource::Byok,
            };
            assert!(validate_preferences(&byok).is_ok());
            assert_eq!(effective_preferences(byok.clone()), byok);
            let official = SmartArrangePreferences {
                enabled,
                source: SmartArrangeSource::Official,
            };
            assert_eq!(validate_preferences(&official).is_ok(), OFFICIAL_SERVICES);
            if OFFICIAL_SERVICES {
                assert_eq!(effective_preferences(official.clone()), official);
            } else {
                assert_eq!(
                    effective_preferences(official),
                    SmartArrangePreferences {
                        enabled: false,
                        source: SmartArrangeSource::Byok
                    }
                );
            }
        }
    }
}
