use crate::{
    commands::{with_mutation, with_storage},
    runtime_profile,
    secrets::KeyStore,
};
use pometodo_core::{
    local::LocalStorage,
    settings::{AppSettings, CustomerSetting},
};
use serde::Serialize;
use std::collections::BTreeMap;
use tauri::Emitter;
use tauri_plugin_autostart::ManagerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSnapshot {
    pub(crate) settings: AppSettings,
    pub(crate) customers: Vec<CustomerSetting>,
    /// 分类的展示配置（别名、隐藏、顺序）。分类本身写在任务上，这里只是展示层。
    pub(crate) categories: Vec<pometodo_core::settings::CategorySetting>,
    key_configured: BTreeMap<String, bool>,
    pub(crate) data_directory: String,
    pub(crate) screenshot_directory: String,
    pub(crate) data_directory_is_default: bool,
    pub(crate) screenshot_directory_is_default: bool,
    pub(crate) storage_root: Option<String>,
    version: String,
}

pub(crate) fn snapshot(
    app: &tauri::AppHandle,
    storage: &LocalStorage,
) -> Result<SettingsSnapshot, String> {
    let repo = &storage.repo;
    let keys = KeyStore::new(&storage.profile_directory.join("secrets"));
    let mut key_configured = BTreeMap::new();
    for provider in ["deepseek", "qwen", "glm"] {
        key_configured.insert(provider.into(), keys.configured(provider)?);
    }
    let mut settings = repo.settings()?;
    settings.start_with_windows = if runtime_profile::is_test_shell() {
        false
    } else {
        app.autolaunch()
            .is_enabled()
            .map_err(|_| "无法读取 Windows 开机启动状态")?
    };
    Ok(SettingsSnapshot {
        settings,
        customers: repo.customers()?,
        categories: repo.categories()?,
        key_configured,
        data_directory: storage.locations.data_directory.display().to_string(),
        screenshot_directory: storage.locations.screenshot_directory.display().to_string(),
        data_directory_is_default: storage.uses_default_data_directory(),
        screenshot_directory_is_default: storage.uses_default_screenshot_directory(),
        storage_root: storage
            .storage_root()
            .map(|path| path.display().to_string()),
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
pub async fn pometodo_settings_load(app: tauri::AppHandle) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| snapshot(&app_copy, storage)).await
}

#[tauri::command]
pub async fn pometodo_settings_update(
    app: tauri::AppHandle,
    patch: serde_json::Value,
) -> Result<SettingsSnapshot, String> {
    if let Some(requested) = patch
        .get("startWithWindows")
        .and_then(serde_json::Value::as_bool)
    {
        runtime_profile::allow_autostart(requested)?;
    }
    let app_copy = app.clone();
    let result = with_storage(app.clone(), move |storage| {
        let mut result = snapshot(&app_copy, storage)?;
        let repo = &mut storage.repo;
        let previous = result.settings.clone();
        let next = previous.patched(patch.clone())?;
        let autolaunch = app_copy.autolaunch();
        let was_enabled = if runtime_profile::is_test_shell() {
            false
        } else {
            autolaunch
                .is_enabled()
                .map_err(|_| "无法读取 Windows 开机启动状态")?
        };
        let change_autostart =
            patch.get("startWithWindows").is_some() && was_enabled != next.start_with_windows;
        if change_autostart {
            if next.start_with_windows {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            }
            .map_err(|_| "Windows 未能更改开机启动设置")?;
        }
        if let Err(error) = repo.update_settings(patch) {
            if change_autostart {
                let rollback = if was_enabled {
                    autolaunch.enable()
                } else {
                    autolaunch.disable()
                };
                if rollback.is_err() {
                    return Err(format!("{error}；开机启动状态未能还原，请重新检查设置"));
                }
            }
            return Err(error);
        }
        result.settings = next;
        if !change_autostart {
            result.settings.start_with_windows = was_enabled;
        }
        Ok(result)
    })
    .await?;
    let _ = app.emit(
        "pometodo-floating-enabled",
        result.settings.floating_ball_enabled,
    );
    if let Err(error) = crate::floating::refresh(&app) {
        let _ = app.emit("pometodo-system-error", error);
    }
    crate::selection_capture::changed(&app);
    Ok(result)
}

#[tauri::command]
pub async fn pometodo_customer_rename(
    app: tauri::AppHandle,
    original_name: String,
    display_name: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        let mut result = snapshot(&app_copy, storage)?;
        let repo = &mut storage.repo;
        repo.rename_customer(&original_name, &display_name)?;
        for row in &mut result.customers {
            if row.original_name.to_lowercase() == original_name.to_lowercase() {
                row.display_name = display_name.trim().into();
            }
        }
        result
            .customers
            .sort_by_key(|row| row.display_name.to_lowercase());
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_customer_hide(
    app: tauri::AppHandle,
    original_name: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        let mut result = snapshot(&app_copy, storage)?;
        let repo = &mut storage.repo;
        repo.hide_customer(&original_name)?;
        result
            .customers
            .retain(|row| row.original_name.to_lowercase() != original_name.to_lowercase());
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_key_save(
    app: tauri::AppHandle,
    provider: String,
    key: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        let mut result = snapshot(&app_copy, storage)?;
        if !matches!(provider.as_str(), "deepseek" | "qwen" | "glm") {
            return Err("不支持的 AI 服务商".into());
        }
        KeyStore::new(&storage.profile_directory.join("secrets")).save(&provider, &key)?;
        result.key_configured.insert(provider, true);
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_key_clear(
    app: tauri::AppHandle,
    provider: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        let mut result = snapshot(&app_copy, storage)?;
        if !matches!(provider.as_str(), "deepseek" | "qwen" | "glm") {
            return Err("不支持的 AI 服务商".into());
        }
        KeyStore::new(&storage.profile_directory.join("secrets")).clear(&provider)?;
        result.key_configured.insert(provider, false);
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_category_rename(
    app: tauri::AppHandle,
    original_name: String,
    display_name: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        storage
            .repo
            .rename_category(&original_name, &display_name)?;
        // 操作完重新拍快照：分类列表是从任务与偏好聚合出来的，
        // 重新读一遍最省心，也不会漏掉任何一处联动。
        snapshot(&app_copy, storage)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_category_hide(
    app: tauri::AppHandle,
    original_name: String,
    hidden: bool,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        storage.repo.set_category_hidden(&original_name, hidden)?;
        snapshot(&app_copy, storage)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_category_reorder(
    app: tauri::AppHandle,
    order: Vec<String>,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        storage.repo.reorder_categories(order)?;
        snapshot(&app_copy, storage)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_category_add(
    app: tauri::AppHandle,
    name: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        storage.repo.add_category(&name)?;
        snapshot(&app_copy, storage)
    })
    .await
}

/// 删除分类：该分类下的任务归到未分类。这一组分类命令里只有它会改任务数据，
/// 所以走 `with_mutation`（广播数据变更并刷新浮球），不像其余几个那样只走 `with_storage`——
/// 否则任务列表和侧栏计数会停留在旧分类上。
#[tauri::command]
pub async fn pometodo_category_delete(
    app: tauri::AppHandle,
    original_name: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_mutation(app, move |storage| {
        storage.repo.delete_category(&original_name)?;
        snapshot(&app_copy, storage)
    })
    .await
}

#[tauri::command]
pub async fn pometodo_category_color(
    app: tauri::AppHandle,
    original_name: String,
    color: String,
) -> Result<SettingsSnapshot, String> {
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        storage.repo.set_category_color(&original_name, &color)?;
        snapshot(&app_copy, storage)
    })
    .await
}
