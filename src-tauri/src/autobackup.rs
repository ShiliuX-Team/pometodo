use crate::commands::StorageState;
use chrono::{DateTime, Local};
use pometodo_core::{
    backup::{auto_backup_with_report, BackupReport},
    local::LocalStorage,
};
use serde::Serialize;
use serde_json::json;
use std::path::PathBuf;
use tauri::Manager;

/// 自动备份线程的检查间隔。真正触发由本机每天／每周偏好和上次成功时间决定。
const CHECK_INTERVAL_SECS: u64 = 20 * 60;
/// 启动后先等一会儿再干活：避开开机自启时的建窗、同步拉取和剪贴板读取。
const STARTUP_DELAY_SECS: u64 = 90;

pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(STARTUP_DELAY_SECS));
        loop {
            // 备份失败不打扰使用，也不重复报同一个错；下一轮自然会再试。
            if let Err(error) = run_once(&app, false) {
                eprintln!("[autobackup] {error}");
            }
            std::thread::sleep(std::time::Duration::from_secs(CHECK_INTERVAL_SECS));
        }
    });
}

/// 设置页「立即备份」：开启自动备份时，跳过频率限制直接来一份。
pub fn backup_now(app: &tauri::AppHandle) -> Result<BackupNowResult, String> {
    run_once(app, true)
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupNowResult {
    path: String,
    message: String,
    missing_attachment_count: usize,
}

fn backup_now_result(path: PathBuf, report: BackupReport) -> BackupNowResult {
    let mut message = "备份已保存，包含任务和本机附件，并附使用说明。".to_string();
    if report.missing_attachment_count > 0 {
        message.push_str(&format!(
            "有 {} 个附件引用在本机缺少文件，已列入缺失清单；这不是附件齐全的备份。",
            report.missing_attachment_count
        ));
    }
    BackupNowResult {
        path: path.display().to_string(),
        message,
        missing_attachment_count: report.missing_attachment_count,
    }
}

/// 跑一轮备份。未开启或未到所选频率时跳过，返回空结果。
fn run_once(app: &tauri::AppHandle, force: bool) -> Result<BackupNowResult, String> {
    let state = app.state::<StorageState>();
    let now = Local::now();
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "自动备份未能读取数据".to_string())?;
    let storage = guard.as_mut().map_err(|e| e.clone())?;
    run_for_storage(storage, now, force)
}

fn run_for_storage(
    storage: &mut LocalStorage,
    now: DateTime<Local>,
    force: bool,
) -> Result<BackupNowResult, String> {
    let settings = storage.repo.settings()?;
    if !settings.auto_backup_enabled {
        return Ok(BackupNowResult::default());
    }
    if !force
        && !pometodo_core::backup::auto_backup_due(
            settings.last_auto_backup_at.as_deref(),
            now,
            settings.auto_backup_frequency,
        )
    {
        return Ok(BackupNowResult::default());
    }
    let result = write_backup(storage, now).map_err(|error| format!("自动备份没成功：{error}"))?;
    Ok(result)
}

/// 先落盘备份，再记时间戳。时间戳写不进去只影响"下次什么时候再备份"，
/// 不能把已经成功的备份说成失败。
fn write_backup(
    storage: &mut LocalStorage,
    now: DateTime<Local>,
) -> Result<BackupNowResult, String> {
    let (path, report) = auto_backup_with_report(storage, now)?;
    let timestamp = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let _ = storage
        .repo
        .update_settings(json!({ "lastAutoBackupAt": timestamp }));
    Ok(backup_now_result(path, report))
}

/// 在系统文件管理器里打开某个目录：data＝任务数据，screenshots＝附件，backups＝自动备份。
/// 路径只作为参数交给外壳，不经过 shell 解释，避免被拼进命令。
pub fn reveal_folder(app: &tauri::AppHandle, target: &str) -> Result<(), String> {
    let state = app.state::<StorageState>();
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "未能读取数据目录".to_string())?;
    let storage = guard.as_mut().map_err(|e| e.clone())?;
    let path = if target == "backups" {
        let backups = storage.backup_directory();
        std::fs::create_dir_all(&backups).map_err(|e| format!("无法创建备份文件夹：{e}"))?;
        backups
    } else {
        storage.directory(target)?.to_path_buf()
    };
    open_in_shell(&path)
}

fn open_in_shell(path: &std::path::Path) -> Result<(), String> {
    let spawned = {
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer").arg(path).spawn()
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open").arg(path).spawn()
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            std::process::Command::new("xdg-open").arg(path).spawn()
        }
    };
    spawned
        .map(|_| ())
        .map_err(|e| format!("无法打开文件夹：{e}"))
}

/// 设置页「立即备份」：备份可能几秒，放到阻塞线程里做，别卡住界面。
#[tauri::command]
pub async fn pometodo_backup_now(app: tauri::AppHandle) -> Result<BackupNowResult, String> {
    tauri::async_runtime::spawn_blocking(move || backup_now(&app))
        .await
        .map_err(|_| "备份未能完成".to_string())?
}

/// 打开备份文件夹（backups=true）或数据目录本身。
#[tauri::command]
pub async fn pometodo_reveal_folder(app: tauri::AppHandle, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reveal_folder(&app, &target))
        .await
        .map_err(|_| "打开文件夹未能完成".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(date: &str) -> DateTime<Local> {
        DateTime::parse_from_rfc3339(date)
            .unwrap()
            .with_timezone(&Local)
    }

    #[test]
    fn forced_backup_skips_weekly_wait_but_still_respects_enabled() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let now = parsed("2026-10-11T12:00:00+08:00");
        let last = "2026-10-11T11:00:00+08:00";
        storage
            .repo
            .update_settings(json!({"autoBackupFrequency": "weekly", "lastAutoBackupAt": last}))
            .unwrap();
        let skipped = run_for_storage(&mut storage, now, false).unwrap();
        assert!(skipped.path.is_empty());
        assert!(!storage.backup_directory().exists());
        assert_eq!(
            storage
                .repo
                .settings()
                .unwrap()
                .last_auto_backup_at
                .as_deref(),
            Some(last)
        );

        storage
            .repo
            .update_settings(json!({"autoBackupEnabled": false}))
            .unwrap();
        for force in [false, true] {
            assert!(run_for_storage(&mut storage, now, force)
                .unwrap()
                .path
                .is_empty());
            assert!(!storage.backup_directory().exists());
        }
        storage
            .repo
            .update_settings(json!({"autoBackupEnabled": true}))
            .unwrap();
        let created = run_for_storage(&mut storage, now, true).unwrap();
        assert!(std::path::Path::new(&created.path).is_file());
        let saved = storage.repo.settings().unwrap();
        assert_eq!(
            saved.last_auto_backup_at.as_deref(),
            Some(
                now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
                    .as_str()
            )
        );
    }

    #[test]
    fn periodic_weekly_backup_runs_only_after_a_full_week_and_records_success() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        storage.repo.update_settings(json!({"autoBackupFrequency": "weekly", "lastAutoBackupAt": "2026-10-04T12:00:00+08:00"})).unwrap();
        assert!(
            run_for_storage(&mut storage, parsed("2026-10-11T11:59:59+08:00"), false)
                .unwrap()
                .path
                .is_empty()
        );
        let now = parsed("2026-10-11T12:00:00+08:00");
        let result = run_for_storage(&mut storage, now, false).unwrap();
        assert!(std::path::Path::new(&result.path).is_file());
        assert!(
            run_for_storage(&mut storage, now + chrono::Duration::days(6), false)
                .unwrap()
                .path
                .is_empty()
        );
    }

    #[test]
    fn failed_backup_preserves_timestamp_and_previous_archives() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let backups = storage.backup_directory();
        std::fs::create_dir_all(&backups).unwrap();
        for day in 1..=8 {
            std::fs::write(
                backups.join(format!("auto-202610{day:02}-090000.zip")),
                b"old",
            )
            .unwrap();
        }
        let last = "2026-10-01T12:00:00+08:00";
        storage
            .repo
            .update_settings(json!({"autoBackupFrequency": "weekly", "lastAutoBackupAt": last}))
            .unwrap();
        let id=storage.attachment_store().unwrap().save_file_with_meta(b"data", "虚构超大.pdf").unwrap();
        std::fs::File::create(storage.attachment_store().unwrap().path_for(&id).unwrap())
        .unwrap()
        .set_len(64 * 1024 * 1024 + 1)
        .unwrap();
        for force in [false, true] {
            assert!(
                run_for_storage(&mut storage, parsed("2026-10-11T12:00:00+08:00"), force).is_err()
            );
            assert_eq!(
                storage
                    .repo
                    .settings()
                    .unwrap()
                    .last_auto_backup_at
                    .as_deref(),
                Some(last)
            );
            assert_eq!(std::fs::read_dir(&backups).unwrap().count(), 8);
            for day in 1..=8 {
                assert!(backups
                    .join(format!("auto-202610{day:02}-090000.zip"))
                    .is_file());
            }
        }
    }

    #[test]
    fn immediate_backup_result_reports_missing_files_without_claiming_completeness() {
        let result = backup_now_result(
            PathBuf::from("backup.zip"),
            BackupReport {
                missing_attachment_count: 28,
                attachment_count: 2,
            },
        );
        assert!(result.message.contains("28 个附件引用"));
        assert!(result.message.contains("不是附件齐全的备份"));
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["missingAttachmentCount"], 28);
        assert_eq!(value["path"], "backup.zip");
    }

    #[test]
    fn immediate_backup_uses_unified_folder_and_updates_timestamp_after_archive_exists() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        storage
            .change_directory("storage", &tmp.path().join("统一位置"))
            .unwrap();
        let now = Local::now();
        let result = write_backup(&mut storage, now).unwrap();
        assert!(std::path::Path::new(&result.path).is_file());
        assert_eq!(
            std::path::Path::new(&result.path).parent().unwrap(),
            storage.backup_directory()
        );
        assert_eq!(result.missing_attachment_count, 0);
        assert!(storage
            .repo
            .settings()
            .unwrap()
            .last_auto_backup_at
            .is_some());
    }
}
