use crate::{
    commands::with_storage,
    settings_commands::{snapshot, SettingsSnapshot},
};
use pometodo_core::{
    backup::{self, PreparedBackup},
    local::{DirectoryChangeReport, Locations},
    markdown,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

enum Pending {
    Directory {
        kind: String,
        destination: PathBuf,
        locations: Locations,
    },
    Import {
        prepared: PreparedBackup,
        locations: Locations,
    },
}

#[derive(Default)]
pub struct PendingFiles(Mutex<HashMap<String, (Instant, Pending)>>);

impl PendingFiles {
    fn remember(&self, value: Pending) -> Result<String, String> {
        let mut pending = self.0.lock().map_err(|_| "文件预览状态不可用")?;
        pending.retain(|_, (time, _)| time.elapsed() < Duration::from_secs(900));
        if pending.len() >= 4 {
            let oldest = pending
                .iter()
                .min_by_key(|(_, (time, _))| *time)
                .map(|(key, _)| key.clone());
            if let Some(key) = oldest {
                pending.remove(&key);
            }
        }
        let token = uuid::Uuid::new_v4().to_string();
        pending.insert(token.clone(), (Instant::now(), value));
        Ok(token)
    }

    fn take(&self, token: &str) -> Result<Pending, String> {
        let (time, value) = self
            .0
            .lock()
            .map_err(|_| "文件预览状态不可用")?
            .remove(token)
            .ok_or("预览已失效，请重新选择文件或目录")?;
        if time.elapsed() >= Duration::from_secs(900) {
            return Err("预览已超过 15 分钟，请重新选择".into());
        }
        Ok(value)
    }
}

fn locations_match(left: &Locations, right: &Locations) -> Result<(), String> {
    if left.data_directory != right.data_directory
        || left.screenshot_directory != right.screenshot_directory
        || left.storage_root != right.storage_root
    {
        return Err("数据位置已变化，请重新选择并核对预览".into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryPreview {
    token: String,
    kind: String,
    source: String,
    destination: String,
    message: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    token: String,
    file_name: String,
    task_count: usize,
    attachment_count: usize,
    missing_attachment_count: usize,
    message: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionResult {
    snapshot: SettingsSnapshot,
    message: String,
    missing_attachment_count: usize,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    message: String,
    missing_attachment_count: usize,
}

fn directory_change_message(report: &DirectoryChangeReport) -> String {
    let mut message = "保存位置已更换，原目录副本已保留。".to_string();
    if report.missing_attachment_count > 0 {
        message.push_str(&format!(
            "有 {} 个附件原本就未在本机找到，本次未能补齐。",
            report.missing_attachment_count
        ));
    }
    message
}

fn backup_export_message(destination: &std::path::Path, missing: usize) -> String {
    let mut message = format!(
        "任务和本机附件已备份到 {}，包内附使用说明；不含登录凭据、API Key 和本机设置。",
        destination.display()
    );
    if missing > 0 {
        message.push_str(&format!(
            "有 {missing} 个附件引用在本机缺少文件，已列入缺失清单；这不是附件齐全的备份。"
        ));
    }
    message
}

fn backup_import_message(missing: usize) -> String {
    let mut message = "将替换当前任务并恢复包内附件，恢复前自动备份原记录。登录凭据、API Key 和本机设置保持当前值。".to_string();
    if missing > 0 {
        message.push_str(&format!(
            "该备份有 {missing} 个缺失附件，只能恢复引用，不能找回这些文件。"
        ));
    }
    message
}

#[tauri::command]
pub async fn pometodo_choose_directory(
    app: tauri::AppHandle,
    kind: String,
) -> Result<Option<DirectoryPreview>, String> {
    let check_kind = kind.clone();
    with_storage(app.clone(), move |storage| {
        storage.directory(&check_kind).map(|_| ())
    })
    .await?;
    let app_copy = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app_copy
            .dialog()
            .file()
            .set_title("选择新的空文件夹")
            .blocking_pick_folder()
    })
    .await
    .map_err(|_| "文件夹选择未完成")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let destination = selected.into_path().map_err(|_| "请选择本机文件夹")?;
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        let destination = storage.check_destination(&kind, &destination)?;
        let source = if kind == "storage" && storage.storage_root().is_none() {
            format!("数据：{}\n附件：{}", storage.locations.data_directory.display(), storage.locations.screenshot_directory.display())
        } else {
            storage.directory(&kind)?.display().to_string()
        };
        let token = app_copy
            .state::<PendingFiles>()
            .remember(Pending::Directory {
                kind: kind.clone(),
                destination: destination.clone(),
                locations: storage.locations.clone(),
            })?;
        Ok(Some(DirectoryPreview {
            token,
            kind,
            source,
            destination: destination.display().to_string(),
            message: "确认后复制本机数据、附件和自动备份，校验成功后切换；原文件保留。新位置自动分为数据、附件和自动备份，并附使用说明。"
                .into(),
        }))
    })
    .await
}

#[tauri::command]
pub async fn pometodo_apply_directory(
    app: tauri::AppHandle,
    token: String,
) -> Result<ActionResult, String> {
    let pending = app.state::<PendingFiles>().take(&token)?;
    let Pending::Directory {
        kind,
        destination,
        locations,
    } = pending
    else {
        return Err("目录预览类型无效，请重新选择".into());
    };
    let app_copy = app.clone();
    with_storage(app, move |storage| {
        locations_match(&storage.locations, &locations)?;
        let mut result = snapshot(&app_copy, storage)?;
        let report = storage.change_directory(&kind, &destination)?;
        result.data_directory = storage.locations.data_directory.display().to_string();
        result.screenshot_directory = storage.locations.screenshot_directory.display().to_string();
        result.data_directory_is_default = storage.uses_default_data_directory();
        result.screenshot_directory_is_default = storage.uses_default_screenshot_directory();
        result.storage_root = storage
            .storage_root()
            .map(|path| path.display().to_string());
        Ok(ActionResult {
            snapshot: result,
            message: directory_change_message(&report),
            missing_attachment_count: report.missing_attachment_count,
        })
    })
    .await
}

#[tauri::command]
pub async fn pometodo_export_backup(app: tauri::AppHandle) -> Result<Option<ExportResult>, String> {
    let app_copy = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app_copy
            .dialog()
            .file()
            .set_title("导出任务和附件备份")
            .add_filter("PomeTodo 备份", &["zip"])
            .set_file_name(format!(
                "PomeTodo-{}.zip",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .blocking_save_file()
    })
    .await
    .map_err(|_| "备份位置选择未完成")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let destination = selected.into_path().map_err(|_| "请选择本机文件位置")?;
    with_storage(app, move |storage| {
        let report = backup::export_backup(storage, &destination)?;
        Ok(Some(ExportResult {
            message: backup_export_message(&destination, report.missing_attachment_count),
            missing_attachment_count: report.missing_attachment_count,
        }))
    })
    .await
}

#[tauri::command]
pub async fn pometodo_export_markdown(
    app: tauri::AppHandle,
) -> Result<Option<ExportResult>, String> {
    let app_copy = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app_copy
            .dialog()
            .file()
            .set_title("导出 PomeTodo Markdown")
            .add_filter("Markdown 文档", &["md"])
            .set_file_name(format!(
                "PomeTodo-{}.md",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .blocking_save_file()
    })
    .await
    .map_err(|_| "Markdown 位置选择未完成")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let destination = selected.into_path().map_err(|_| "请选择本机文件位置")?;
    with_storage(app, move |storage| {
        markdown::export_markdown(storage, &destination)?;
        Ok(Some(ExportResult {
            message: format!("Markdown 任务清单已导出到 {}。", destination.display()),
            missing_attachment_count: 0,
        }))
    })
    .await
}

#[tauri::command]
pub async fn pometodo_choose_backup_import(
    app: tauri::AppHandle,
) -> Result<Option<ImportPreview>, String> {
    let locations = with_storage(app.clone(), |storage| Ok(storage.locations.clone())).await?;
    let app_copy = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app_copy
            .dialog()
            .file()
            .set_title("导入 PomeTodo 任务备份")
            .add_filter("PomeTodo 备份", &["zip"])
            .blocking_pick_file();
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected.into_path().map_err(|_| "请选择本机备份文件")?;
        let prepared = backup::prepare_backup(&path)?;
        let task_count = prepared.task_count();
        let attachment_count = prepared.attachment_count();
        let missing_attachment_count = prepared.missing_attachment_count();
        let token = app_copy.state::<PendingFiles>().remember(Pending::Import {
            prepared,
            locations,
        })?;
        Ok(Some(ImportPreview {
            token,
            file_name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            task_count,
            attachment_count,
            missing_attachment_count,
            message: backup_import_message(missing_attachment_count),
        }))
    })
    .await
    .map_err(|_| "备份预检未完成".to_string())?
}

#[tauri::command]
pub async fn pometodo_import_backup(
    app: tauri::AppHandle,
    token: String,
) -> Result<ActionResult, String> {
    let pending = app.state::<PendingFiles>().take(&token)?;
    let Pending::Import {
        prepared,
        locations,
    } = pending
    else {
        return Err("备份预览类型无效，请重新选择".into());
    };
    let app_copy = app.clone();
    let result = with_storage(app.clone(), move |storage| {
        locations_match(&storage.locations, &locations)?;
        let mut result = snapshot(&app_copy, storage)?;
        let missing_attachment_count = prepared.missing_attachment_count();
        let safety = backup::import_backup(storage, prepared)?;
        let mut message = format!("任务和本机附件已恢复；原记录已备份到 {}。", safety.display());
        if missing_attachment_count > 0 {
            message.push_str(&format!("备份中有 {missing_attachment_count} 个附件缺少文件，其引用已保留，本次未找回这些文件。"));
        }
        match storage.repo.customers() {
            Ok(customers) => result.customers = customers,
            Err(error) => {
                result.customers.clear();
                message.push_str(&format!("客户列表暂未刷新，请重新打开设置：{error}"));
            }
        }
        Ok(ActionResult {
            snapshot: result,
            message,
            missing_attachment_count,
        })
    })
    .await?;
    if let Err(error) = crate::floating::refresh(&app) {
        let _ = app.emit("pometodo-system-error", error);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_messages_distinguish_written_archive_from_complete_attachments() {
        let complete = backup_export_message(std::path::Path::new("backup.zip"), 0);
        assert!(complete.contains("任务和本机附件"));
        assert!(!complete.contains("缺失清单"));
        let incomplete = backup_export_message(std::path::Path::new("backup.zip"), 28);
        assert!(incomplete.contains("28 个附件引用"));
        assert!(incomplete.contains("不是附件齐全的备份"));
        assert!(backup_import_message(28).contains("不能找回这些文件"));
    }

    #[test]
    fn stale_directory_preview_checks_unified_root_as_well_as_subdirectories() {
        let locations = Locations {
            data_directory: PathBuf::from("data"),
            screenshot_directory: PathBuf::from("attachments"),
            storage_root: None,
        };
        let mut changed = locations.clone();
        changed.storage_root = Some(PathBuf::from("root"));
        assert!(locations_match(&locations, &changed).is_err());
    }
    #[test]
    fn directory_result_reports_original_missing_references_without_claiming_they_were_copied() {
        assert_eq!(
            directory_change_message(&DirectoryChangeReport::default()),
            "保存位置已更换，原目录副本已保留。"
        );
        assert_eq!(directory_change_message(&DirectoryChangeReport { missing_attachment_count: 28 }), "保存位置已更换，原目录副本已保留。有 28 个附件原本就未在本机找到，本次未能补齐。");
    }
    #[test]
    fn preview_tokens_are_single_use_and_cannot_supply_arbitrary_paths() {
        let files = PendingFiles::default();
        let locations = Locations {
            data_directory: PathBuf::from("data"),
            screenshot_directory: PathBuf::from("images"),
            storage_root: None,
        };
        let token = files
            .remember(Pending::Directory {
                kind: "data".into(),
                destination: PathBuf::from("selected"),
                locations,
            })
            .unwrap();
        assert!(files.take("C:\\unselected").is_err());
        assert!(files.take(&token).is_ok());
        assert!(files.take(&token).is_err());
    }

    #[test]
    fn failed_directory_execution_still_consumes_its_preview_token() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage =
            pometodo_core::local::LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let destination = tmp.path().join("selected");
        let files = PendingFiles::default();
        let token = files
            .remember(Pending::Directory {
                kind: "screenshots".into(),
                destination: destination.clone(),
                locations: storage.locations.clone(),
            })
            .unwrap();
        // 预览之后目标被占用：执行应失败，token 仍不可用于第二次执行。
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("existing"), b"keep").unwrap();
        let Pending::Directory {
            kind,
            destination,
            locations,
        } = files.take(&token).unwrap()
        else {
            panic!("expected directory preview");
        };
        locations_match(&storage.locations, &locations).unwrap();
        assert!(storage.change_directory(&kind, &destination).is_err());
        assert!(files.take(&token).is_err());
        assert!(storage.uses_default_screenshot_directory());
        assert_eq!(
            std::fs::read(destination.join("existing")).unwrap(),
            b"keep"
        );
    }
}
