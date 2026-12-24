use crate::{attachments::AttachmentStore, store::TodoRepository};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
mod attachment_upgrade;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Locations {
    pub data_directory: PathBuf,
    pub screenshot_directory: PathBuf,
    #[serde(default)]
    pub storage_root: Option<PathBuf>,
}

#[derive(Debug, Default)]
pub struct DirectoryChangeReport {
    /// 迁移前数据库引用、但本机托管清单中没有的附件编号数量（去重）。
    pub missing_attachment_count: usize,
}

pub struct LocalStorage {
    pub profile_directory: PathBuf,
    pub locations: Locations,
    pub repo: TodoRepository,
    pub attachments: Result<AttachmentStore, String>,
}

impl LocalStorage {
    pub fn open(profile: &Path) -> Result<Self, String> {
        fs::create_dir_all(profile).map_err(|e| format!("无法打开本地目录：{e}"))?;
        let profile = profile.canonicalize().map_err(|e| e.to_string())?;
        let manifest = profile.join("locations.json");
        let locations = match fs::File::open(&manifest) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(16_385)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                if bytes.len() > 16_384 {
                    return Err("本地目录配置过大，已保留原文件".into());
                }
                let locations: Locations =
                    serde_json::from_slice(&bytes).map_err(|_| "本地目录配置损坏，已保留原文件")?;
                if !locations.data_directory.is_absolute()
                    || !locations.screenshot_directory.is_absolute()
                    || locations.storage_root.as_ref().is_some_and(|root| {
                        !root.is_absolute()
                            || locations.data_directory != root.join("数据")
                            || locations.screenshot_directory != root.join("附件")
                    })
                {
                    return Err("本地目录配置无效，已保留原文件".into());
                }
                if !locations.data_directory.join("pometodo.sqlite").is_file() {
                    return Err(
                        "选择的数据目录或数据库已被移动，请恢复原位置后重启；不会创建空库覆盖记录"
                            .into(),
                    );
                }
                locations
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Locations {
                data_directory: profile.clone(),
                screenshot_directory: profile.join("attachments"),
                storage_root: None,
            },
            Err(e) => return Err(format!("无法读取本地目录配置：{e}")),
        };
        let existed = locations.data_directory.join("pometodo.sqlite").exists();
        let repo =
            TodoRepository::open_before_repeat(&locations.data_directory.join("pometodo.sqlite"))?;
        let attachments = AttachmentStore::open(&locations.screenshot_directory);
        let mut storage = Self {
            profile_directory: profile,
            locations,
            repo,
            attachments,
        };
        if let Err(error) = attachment_upgrade::upgrade(&mut storage, existed) {
            storage.attachments = Err(error);
        } else {
            let version: i64 = storage
                .repo
                .conn()
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .map_err(|e| e.to_string())?;
            if version < 13 {
                if existed {
                    fs::create_dir_all(storage.backup_directory())
                        .map_err(|e| format!("无法保存重复功能升级前备份，资料未升级：{e}"))?;
                    crate::backup::export_backup(
                        &storage,
                        &storage.backup_directory().join(format!(
                            "pometodo-before-repeat-v13-{}.zip",
                            uuid::Uuid::new_v4()
                        )),
                    )?;
                }
            }
            // The repository upgrade chain also owns versions after repeat v13.
            // Existing v13 profiles must reach workflow v14 before task queries.
            storage.repo.upgrade_repeat_schema()?;
        }
        Ok(storage)
    }

    pub fn attachment_store(&self) -> Result<&AttachmentStore, String> {
        self.attachments.as_ref().map_err(Clone::clone)
    }

    pub fn storage_root(&self) -> Option<&Path> {
        self.locations.storage_root.as_deref()
    }

    pub fn backup_directory(&self) -> PathBuf {
        self.storage_root()
            .map(|root| root.join("自动备份"))
            .unwrap_or_else(|| self.profile_directory.join("backups"))
    }

    pub fn uses_default_data_directory(&self) -> bool {
        self.locations.data_directory == self.profile_directory
    }

    pub fn uses_default_screenshot_directory(&self) -> bool {
        self.locations.screenshot_directory == self.profile_directory.join("attachments")
    }

    pub fn directory(&self, kind: &str) -> Result<&Path, String> {
        match kind {
            "data" => Ok(&self.locations.data_directory),
            "screenshots" => Ok(&self.locations.screenshot_directory),
            "storage" => Ok(self.storage_root().unwrap_or(&self.profile_directory)),
            _ => Err("目录类型无效".into()),
        }
    }

    pub fn check_destination(&self, kind: &str, destination: &Path) -> Result<PathBuf, String> {
        self.directory(kind)?;
        if !destination.is_absolute() {
            return Err("请选择本机的完整目录".into());
        }
        fs::create_dir_all(destination).map_err(|e| format!("无法打开目标目录：{e}"))?;
        let destination = destination.canonicalize().map_err(|e| e.to_string())?;
        if fs::read_dir(&destination)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
        {
            return Err("请选择一个空文件夹，已有文件不会被覆盖".into());
        }
        Ok(destination)
    }

    pub fn change_directory(
        &mut self,
        kind: &str,
        destination: &Path,
    ) -> Result<DirectoryChangeReport, String> {
        let destination = self.check_destination(kind, destination)?;
        if kind == "storage" {
            return self.change_storage_root(destination);
        }
        let mut next = self.locations.clone();
        next.storage_root = None;
        let mut report = DirectoryChangeReport::default();
        if kind == "data" {
            self.repo
                .snapshot_to(&destination.join("pometodo.sqlite"))?;
            let replacement = TodoRepository::open(&destination.join("pometodo.sqlite"))?;
            replacement.list()?;
            replacement.settings()?;
            next.data_directory = destination;
            self.save_locations(&next)?;
            self.repo = replacement;
        } else {
            let store = self.attachment_store()?;
            // 同步会带来只有引用、尚未保存在本机的附件；迁移本机实际文件，
            // 不修改任务引用，也不把扫描或读取失败当作可忽略的缺失。
            let files = store.migration_files()?;
            let present: std::collections::BTreeSet<_> = store
                .managed_files()?
                .iter()
                .filter(|(name, _)| name != "attachment-names.json")
                .map(|(name, _)| name.clone())
                .collect();
            report.missing_attachment_count =
                self.repo.attachment_ids()?.difference(&present).count();
            let mut copies = DirectoryCopies::new(destination.clone());
            let result = (|| {
                for (name, source) in files {
                    copies.copy(&source, &name)?;
                }
                let replacement = AttachmentStore::open_indexed(&destination)?;
                next.screenshot_directory = destination;
                self.save_locations(&next)?;
                Ok(replacement)
            })();
            match result {
                Ok(replacement) => self.attachments = Ok(replacement),
                Err(error) => return Err(copies.rollback(error)),
            }
        }
        self.locations = next;
        Ok(report)
    }

    fn change_storage_root(
        &mut self,
        destination: PathBuf,
    ) -> Result<DirectoryChangeReport, String> {
        // 先冻结本机清单；已有缺失引用保留，扫描与复制错误仍然阻止切换。
        let files = self.attachment_store()?.migration_files()?;
        let present: std::collections::BTreeSet<_> = self
            .attachment_store()?
            .managed_files()?
            .iter()
            .filter(|(name, _)| name != "attachment-names.json")
            .map(|(name, _)| name.clone())
            .collect();
        let report = DirectoryChangeReport {
            missing_attachment_count: self.repo.attachment_ids()?.difference(&present).count(),
        };
        let backups = backup_migration_files(&self.backup_directory())?;
        let mut copies = DirectoryCopies::new(destination.clone());
        let result = (|| {
            for name in ["数据", "附件", "自动备份"] {
                copies.create_directory(name)?;
            }
            // 临时快照目录由 tempfile 独占创建；SQLite 在线快照包含已提交 WAL，
            // 不直接搬运正在使用的数据库和 sidecar 文件。
            let snapshot_dir = tempfile::tempdir().map_err(|e| e.to_string())?;
            let snapshot = snapshot_dir.path().join("pometodo.sqlite");
            self.repo.snapshot_to(&snapshot)?;
            copies.copy(&snapshot, "数据/pometodo.sqlite")?;
            for (name, source) in files {
                copies.copy(&source, &format!("附件/{name}"))?;
            }
            for (name, source) in backups {
                copies.copy(&source, &format!("自动备份/{name}"))?;
            }
            copies.write("使用说明.txt", STORAGE_README.as_bytes())?;
            let next = Locations {
                data_directory: destination.join("数据"),
                screenshot_directory: destination.join("附件"),
                storage_root: Some(destination),
            };
            let replacement = TodoRepository::open(&next.data_directory.join("pometodo.sqlite"))?;
            replacement.list()?;
            replacement.settings()?;
            let attachments = AttachmentStore::open_indexed(&next.screenshot_directory)?;
            // 弹窗确认后外部程序仍可能移动目标文件夹；持久化前再次核对目标。
            copies.check_target(&next.data_directory.join("pometodo.sqlite"))?;
            copies.check_target(&next.screenshot_directory.join("attachment-names.json"))?;
            copies.check_target(
                &next
                    .storage_root
                    .as_ref()
                    .unwrap()
                    .join("自动备份/backup.zip"),
            )?;
            // 所有复制与校验成功后，只提交一次持久化位置，再切换内存指针。
            self.save_locations(&next)?;
            Ok((next, replacement, attachments))
        })();
        match result {
            Ok((next, replacement, attachments)) => {
                self.locations = next;
                self.repo = replacement;
                self.attachments = Ok(attachments);
                Ok(report)
            }
            Err(error) => Err(copies.rollback(error)),
        }
    }

    fn save_locations(&self, locations: &Locations) -> Result<(), String> {
        let temporary = self
            .profile_directory
            .join(format!("locations-{}.tmp", uuid::Uuid::new_v4()));
        let bytes = serde_json::to_vec_pretty(locations).map_err(|e| e.to_string())?;
        write_new(&temporary, &bytes)?;
        if let Err(error) = fs::rename(&temporary, self.profile_directory.join("locations.json")) {
            let _ = fs::remove_file(&temporary); // 只清理本次新建的唯一临时文件。
            return Err(format!("目录设置未保存，仍使用原目录：{error}"));
        }
        Ok(())
    }
}

/// 只登记本次 create_new 成功的文件；失败时不遍历或清空用户选定的目录。
struct DirectoryCopies {
    root: PathBuf,
    created: Vec<PathBuf>,
    directories: Vec<PathBuf>,
}

impl DirectoryCopies {
    fn new(root: PathBuf) -> Self {
        Self {
            root,
            created: Vec::new(),
            directories: Vec::new(),
        }
    }

    fn copy(&mut self, source: &Path, name: &str) -> Result<(), String> {
        let target = self.root.join(name);
        self.check_target(&target)?;
        let mut input = fs::File::open(source).map_err(|e| format!("读取附件失败：{e}"))?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| format!("无法创建附件（不会覆盖已有文件）：{e}"))?;
        self.created.push(target.clone());
        std::io::copy(&mut input, &mut output)
            .and_then(|_| output.sync_all())
            .map_err(|e| format!("附件未复制完整：{e}"))?;
        drop(output);
        self.check_target(&target)?;
        verify_copy(source, &target)?;
        Ok(())
    }

    fn check_target(&self, target: &Path) -> Result<(), String> {
        let safe_parent = target.parent().is_some_and(|parent| {
            parent.starts_with(&self.root) && parent.canonicalize().ok().as_deref() == Some(parent)
        });
        if !self.root.is_absolute()
            || self.root.canonicalize().ok().as_deref() != Some(self.root.as_path())
            || !safe_parent
            || target.strip_prefix(&self.root).ok().is_none_or(|relative| {
                relative
                    .components()
                    .any(|component| !matches!(component, std::path::Component::Normal(_)))
            })
        {
            return Err("目标目录已变化，复制已停止".into());
        }
        Ok(())
    }

    fn create_directory(&mut self, name: &str) -> Result<(), String> {
        let target = self.root.join(name);
        self.check_target(&target)?;
        fs::create_dir(&target)
            .map_err(|e| format!("无法创建专属子目录（不会覆盖已有文件）：{e}"))?;
        self.directories.push(target);
        Ok(())
    }

    fn write(&mut self, name: &str, bytes: &[u8]) -> Result<(), String> {
        let target = self.root.join(name);
        self.check_target(&target)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| format!("无法创建说明文件（不会覆盖已有文件）：{e}"))?;
        self.created.push(target);
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())
    }

    fn rollback(self, mut error: String) -> String {
        for path in self.created.into_iter().rev() {
            // canonicalize 会识别目录被移动或文件被换成越界链接的情况。
            // 此时保留文件并明确报告，不冒险删除其他位置的内容。
            let safe = self.root.is_absolute()
                && path.parent().is_some_and(|parent| {
                    parent.starts_with(&self.root)
                        && parent.canonicalize().ok().as_deref() == Some(parent)
                })
                && self.root.canonicalize().ok().as_ref() == Some(&self.root)
                && path.canonicalize().ok().as_ref() == Some(&path);
            if !safe || fs::remove_file(&path).is_err() {
                error.push_str(&format!(
                    "；未能清理本次复制文件 {}，仍使用原目录",
                    path.display()
                ));
            }
        }
        for path in self.directories.into_iter().rev() {
            let safe = self.root.canonicalize().ok().as_ref() == Some(&self.root)
                && path.parent() == Some(self.root.as_path())
                && path.canonicalize().ok().as_ref() == Some(&path);
            // remove_dir 只删除空目录；其他程序写入的文件原样留下。
            if !safe || fs::remove_dir(&path).is_err() {
                error.push_str(&format!(
                    "；未能清理本次新建目录 {}，仍使用原目录",
                    path.display()
                ));
            }
        }
        error
    }
}

fn verify_copy(source: &Path, destination: &Path) -> Result<(), String> {
    let mut original = fs::File::open(source).map_err(|e| format!("无法校验来源文件：{e}"))?;
    let mut copied = fs::File::open(destination).map_err(|e| format!("无法校验复制文件：{e}"))?;
    let mut original_buffer = [0u8; 64 * 1024];
    let mut copied_buffer = [0u8; 64 * 1024];
    loop {
        let original_read = original
            .read(&mut original_buffer)
            .map_err(|e| e.to_string())?;
        if original_read == 0 {
            let mut extra = [0u8; 1];
            if copied.read(&mut extra).map_err(|e| e.to_string())? == 0 {
                return Ok(());
            }
            return Err("复制校验不一致，仍使用原目录".into());
        }
        copied
            .read_exact(&mut copied_buffer[..original_read])
            .map_err(|_| "复制校验不一致，仍使用原目录")?;
        if original_buffer[..original_read] != copied_buffer[..original_read] {
            return Err("来源文件在复制时发生变化，仍使用原目录".into());
        }
    }
}

fn backup_migration_files(directory: &Path) -> Result<Vec<(String, PathBuf)>, String> {
    if !directory.exists() {
        return Ok(Vec::new());
    }
    let metadata = fs::symlink_metadata(directory).map_err(|e| e.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("自动备份目录不是普通文件夹，操作已停止".into());
    }
    let root = directory
        .canonicalize()
        .map_err(|e| format!("无法打开自动备份目录：{e}"))?;
    let mut files = Vec::new();
    for entry in fs::read_dir(&root).map_err(|e| format!("无法读取自动备份目录：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if entry
            .path()
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
        {
            let metadata = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
            let source = entry.path().canonicalize().map_err(|e| e.to_string())?;
            if !metadata.is_file()
                || metadata.file_type().is_symlink()
                || source.parent() != Some(root.as_path())
            {
                return Err("自动备份目录包含非普通备份文件，操作已停止".into());
            }
            files.push((name, source));
        }
    }
    files.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(files)
}

const STORAGE_README: &str = "PomeTodo 保存位置说明\r\n\r\n数据：任务、备注、分类和软件设置保存在数据库中。请不要手动改名、编辑或单独删除数据库及其关联文件。\r\n附件：本机附件使用原名，同名自动加序号；图片转码后如实使用PNG后缀。历史缺少原名的截图保留编号。隐藏的.pometodo-attachments.sqlite保存编号与文件名对应关系，必须与附件一起保留。请不要手动改名或移动内部文件。\r\n自动备份：开启自动备份后生成的 ZIP 备份。换机时请在软件的“备份与恢复”中导出、恢复备份。\r\n\r\n更换保存位置请在软件设置中操作。迁移会保留原目录副本，但原副本不会继续更新。\r\n云端同步不等于本机附件备份；本机原本缺失的附件无法通过更换位置补齐。\r\n";

pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("无法创建文件（不会覆盖已有文件）：{e}"))?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("文件未写入完整：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attachments::named;
    use crate::models::TodoDraft;

    fn task() -> TodoDraft {
        TodoDraft {
            repeat: None,
            steps: None,
            completed_step_id: None,
            category: String::new(),
            start_at: None,
            customer_name: "验收客户".into(),
            title: "安全换目录".into(),
            note: String::new(),
            received_at: "2026-09-06T00:00:00Z".into(),
            due_at: None,
            reminder_at: None,
            attachment_paths: vec![],
        }
    }

    #[test]
    fn unified_storage_moves_split_locations_all_files_backups_and_database_then_reopens() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        storage
            .change_directory("data", &tmp.path().join("old/data"))
            .unwrap();
        storage
            .change_directory("screenshots", &tmp.path().join("old/files"))
            .unwrap();
        let original_data = storage.locations.data_directory.clone();
        let original_files = storage.locations.screenshot_directory.clone();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"synthetic pdf", "合同.pdf")
            .unwrap();
        let unsaved = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"synthetic word", "草稿.docx")
            .unwrap();
        let missing = format!("{}.jpg", uuid::Uuid::new_v4());
        let mut draft = task();
        draft.attachment_paths = vec![id.clone(), missing.clone()];
        let saved = storage.repo.create(draft).unwrap();
        storage
            .repo
            .update_settings(serde_json::json!({"theme":"dark", "customerLabel":"项目"}))
            .unwrap();
        storage
            .repo
            .save_preferences(&[("migration_marker", "\"database metadata\"")])
            .unwrap();
        let mut deleted = task();
        deleted.attachment_paths = vec![missing.clone()];
        let deleted = storage.repo.create(deleted).unwrap();
        storage.repo.delete(&deleted.id).unwrap();
        let records_before = serde_json::to_value(storage.repo.backup_records().unwrap()).unwrap();
        fs::create_dir(profile.join("backups")).unwrap();
        fs::write(profile.join("backups/backup.zip"), b"existing backup").unwrap();
        let destination = tmp.path().join("unified");
        let report = storage.change_directory("storage", &destination).unwrap();
        assert_eq!(report.missing_attachment_count, 1);
        assert_eq!(
            storage.locations.data_directory,
            destination.canonicalize().unwrap().join("数据")
        );
        assert_eq!(
            storage.locations.screenshot_directory,
            destination.canonicalize().unwrap().join("附件")
        );
        assert_eq!(
            fs::read(destination.join("自动备份/backup.zip")).unwrap(),
            b"existing backup"
        );
        assert_eq!(
            fs::read(profile.join("backups/backup.zip")).unwrap(),
            b"existing backup"
        );
        assert!(fs::read_to_string(destination.join("使用说明.txt"))
            .unwrap()
            .contains("不要"));
        assert!(original_data.join("pometodo.sqlite").is_file());
        assert_eq!(
            fs::read(original_files.join("合同.pdf")).unwrap(),
            b"synthetic pdf"
        );
        drop(storage);
        let storage = LocalStorage::open(&profile).unwrap();
        assert_eq!(
            storage.storage_root(),
            Some(destination.canonicalize().unwrap().as_path())
        );
        assert_eq!(
            storage.backup_directory(),
            destination.canonicalize().unwrap().join("自动备份")
        );
        assert_eq!(storage.repo.settings().unwrap().theme, "dark");
        assert_eq!(storage.repo.settings().unwrap().customer_label, "项目");
        assert_eq!(
            storage.repo.read_preference("migration_marker").unwrap(),
            Some("\"database metadata\"".into())
        );
        assert_eq!(
            serde_json::to_value(storage.repo.backup_records().unwrap()).unwrap(),
            records_before
        );
        assert_eq!(storage.repo.list().unwrap()[0].id, saved.id);
        assert_eq!(
            storage.repo.list().unwrap()[0].attachment_paths,
            [id.clone(), missing]
        );
        assert_eq!(
            storage
                .attachment_store()
                .unwrap()
                .read_bytes(&unsaved)
                .unwrap(),
            b"synthetic word"
        );
        assert_eq!(
            storage.attachment_store().unwrap().all_meta()[&id].name,
            "合同.pdf"
        );
    }

    #[test]
    fn unified_storage_second_move_copies_current_backups_and_old_entry_points_clear_root() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let first = tmp.path().join("first");
        storage.change_directory("storage", &first).unwrap();
        fs::write(storage.backup_directory().join("new.zip"), b"new backup").unwrap();
        let second = tmp.path().join("second");
        storage.change_directory("storage", &second).unwrap();
        assert_eq!(
            fs::read(second.join("自动备份/new.zip")).unwrap(),
            b"new backup"
        );
        assert_eq!(
            fs::read(first.join("自动备份/new.zip")).unwrap(),
            b"new backup"
        );
        storage
            .change_directory("data", &tmp.path().join("separate-data"))
            .unwrap();
        assert!(storage.storage_root().is_none());
        drop(storage);
        let storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        assert!(storage.storage_root().is_none());
    }

    #[test]
    fn unified_storage_rejects_occupied_target_without_changing_any_source() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let destination = tmp.path().join("occupied");
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join("keep.txt"), b"user file").unwrap();
        assert!(storage.change_directory("storage", &destination).is_err());
        assert!(storage.storage_root().is_none());
        assert_eq!(
            fs::read(destination.join("keep.txt")).unwrap(),
            b"user file"
        );
        assert_eq!(fs::read_dir(destination).unwrap().count(), 1);
    }

    #[test]
    fn unified_storage_rejects_directory_disguised_as_backup_and_keeps_source() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        fs::create_dir_all(storage.backup_directory().join("invalid.zip")).unwrap();
        let destination = tmp.path().join("destination");
        assert!(storage.change_directory("storage", &destination).is_err());
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        assert!(storage.storage_root().is_none());
    }

    #[cfg(windows)]
    #[test]
    fn unified_storage_locked_attachment_rolls_back_database_and_generated_directories() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file(b"source", "合同.pdf")
            .unwrap();
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(storage.attachment_store().unwrap().path_for(&id).unwrap())
            .unwrap();
        let destination = tmp.path().join("destination");
        assert!(storage.change_directory("storage", &destination).is_err());
        assert!(storage.storage_root().is_none());
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        drop(locked);
        assert_eq!(
            storage.attachment_store().unwrap().read_bytes(&id).unwrap(),
            b"source"
        );
    }

    #[test]
    fn nested_copy_rollback_preserves_concurrent_unrelated_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let source = root.join("source");
        fs::write(&source, b"source").unwrap();
        let mut copies = DirectoryCopies::new(root.clone());
        copies.create_directory("附件").unwrap();
        copies.copy(&source, "附件/copied").unwrap();
        fs::write(root.join("附件/keep"), b"other writer").unwrap();
        let error = copies.rollback("copy failed".into());
        assert!(error.contains("未能清理本次新建目录"));
        assert!(!root.join("附件/copied").exists());
        assert_eq!(fs::read(root.join("附件/keep")).unwrap(), b"other writer");
    }

    #[test]
    fn copy_validation_detects_changed_content_and_size() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("source");
        let target = tmp.path().join("target");
        fs::write(&source, b"original").unwrap();
        for bytes in [b"modified".as_slice(), b"short", b"original extra"] {
            fs::write(&target, bytes).unwrap();
            assert!(verify_copy(&source, &target).is_err());
        }
        fs::write(&target, b"original").unwrap();
        verify_copy(&source, &target).unwrap();
    }

    #[test]
    fn unified_configuration_with_inconsistent_child_paths_is_rejected_without_writing_data() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let root = tmp.path().join("unified");
        storage.change_directory("storage", &root).unwrap();
        drop(storage);
        let mut config: serde_json::Value =
            serde_json::from_slice(&fs::read(profile.join("locations.json")).unwrap()).unwrap();
        config["dataDirectory"] = serde_json::json!(tmp.path().join("not-the-root"));
        fs::write(
            profile.join("locations.json"),
            serde_json::to_vec(&config).unwrap(),
        )
        .unwrap();
        assert!(LocalStorage::open(&profile).is_err());
        assert!(!tmp.path().join("not-the-root").exists());
        assert!(root.join("数据/pometodo.sqlite").is_file());
    }

    #[cfg(any(windows, unix))]
    #[test]
    fn unified_storage_rejects_backup_file_links_without_reading_outside_content() {
        #[cfg(unix)]
        use std::os::unix::fs::symlink as link_file;
        #[cfg(windows)]
        use std::os::windows::fs::symlink_file as link_file;
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        fs::create_dir(storage.backup_directory()).unwrap();
        let outside = tmp.path().join("outside.zip");
        fs::write(&outside, b"outside must remain").unwrap();
        link_file(&outside, storage.backup_directory().join("linked.zip")).unwrap();
        let destination = tmp.path().join("destination");
        assert!(storage.change_directory("storage", &destination).is_err());
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        assert_eq!(fs::read(outside).unwrap(), b"outside must remain");
    }

    #[test]
    fn unified_storage_failed_configuration_save_keeps_sources_and_removes_only_new_files() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let saved = storage.repo.create(task()).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file(b"file", "合同.pdf")
            .unwrap();
        fs::create_dir(profile.join("locations.json")).unwrap();
        let destination = tmp.path().join("destination");
        assert!(storage.change_directory("storage", &destination).is_err());
        assert_eq!(storage.repo.list().unwrap()[0].id, saved.id);
        assert_eq!(
            storage.attachment_store().unwrap().read_bytes(&id).unwrap(),
            b"file"
        );
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
    }

    #[test]
    fn legacy_locations_configuration_is_not_moved_on_open() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        storage
            .change_directory("data", &tmp.path().join("legacy-data"))
            .unwrap();
        let expected = storage.locations.data_directory.clone();
        drop(storage);
        let mut config: serde_json::Value =
            serde_json::from_slice(&fs::read(profile.join("locations.json")).unwrap()).unwrap();
        config.as_object_mut().unwrap().remove("storageRoot");
        fs::write(
            profile.join("locations.json"),
            serde_json::to_vec(&config).unwrap(),
        )
        .unwrap();
        let reopened = LocalStorage::open(&profile).unwrap();
        assert_eq!(reopened.locations.data_directory, expected);
        assert!(!profile.join("数据").exists());
    }

    #[test]
    fn default_location_state_tracks_custom_paths_independently() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();

        assert!(storage.uses_default_data_directory());
        assert!(storage.uses_default_screenshot_directory());

        storage
            .change_directory("data", &tmp.path().join("custom-data"))
            .unwrap();
        assert!(!storage.uses_default_data_directory());
        assert!(storage.uses_default_screenshot_directory());

        storage
            .change_directory("screenshots", &tmp.path().join("custom-attachments"))
            .unwrap();
        assert!(!storage.uses_default_data_directory());
        assert!(!storage.uses_default_screenshot_directory());
    }

    #[test]
    fn changing_data_directory_keeps_source_and_survives_restart() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let destination = tmp.path().join("new-data");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let saved = storage.repo.create(task()).unwrap();
        assert_eq!(
            storage
                .change_directory("data", &destination)
                .unwrap()
                .missing_attachment_count,
            0
        );
        assert_eq!(storage.repo.list().unwrap()[0].id, saved.id);
        assert!(profile.join("pometodo.sqlite").is_file());
        assert_eq!(
            storage.locations.data_directory,
            destination.canonicalize().unwrap()
        );
        drop(storage);
        let reopened = LocalStorage::open(&profile).unwrap();
        assert_eq!(reopened.repo.list().unwrap()[0].id, saved.id);
        assert_eq!(
            reopened.locations.data_directory,
            destination.canonicalize().unwrap()
        );
    }

    #[test]
    fn missing_selected_database_never_becomes_an_empty_database() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let destination = tmp.path().join("new-data");
        let mut storage = LocalStorage::open(&profile).unwrap();
        storage.change_directory("data", &destination).unwrap();
        drop(storage);
        std::fs::rename(
            destination.join("pometodo.sqlite"),
            destination.join("moved.sqlite"),
        )
        .unwrap();
        assert!(LocalStorage::open(&profile).is_err());
        assert!(!destination.join("pometodo.sqlite").exists());
    }

    #[test]
    fn occupied_target_and_failed_location_save_keep_current_tasks() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let destination = tmp.path().join("new-data");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let saved = storage.repo.create(task()).unwrap();
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(destination.join("pometodo.sqlite"), b"existing data").unwrap();
        assert!(storage.change_directory("data", &destination).is_err());
        assert_eq!(
            std::fs::read(destination.join("pometodo.sqlite")).unwrap(),
            b"existing data"
        );
        std::fs::create_dir(profile.join("locations.json")).unwrap();
        assert!(storage
            .change_directory("data", &tmp.path().join("another"))
            .is_err());
        assert_eq!(storage.repo.list().unwrap()[0].id, saved.id);
        assert_eq!(
            storage.locations.data_directory,
            profile.canonicalize().unwrap()
        );
    }

    #[test]
    fn screenshot_move_preserves_ids_and_original_files() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let bytes = b"\x89PNG\r\n\x1a\nfixture";
        let id = storage.attachment_store().unwrap().save_png(bytes).unwrap();
        let mut draft = task();
        draft.attachment_paths.push(id.clone());
        storage.repo.create(draft).unwrap();
        let destination = tmp.path().join("pictures");
        storage
            .change_directory("screenshots", &destination)
            .unwrap();
        assert!(profile.join("attachments").join(&id).is_file());
        assert_eq!(
            storage.attachment_store().unwrap().read_png(&id).unwrap(),
            bytes
        );
        drop(storage);
        assert_eq!(
            LocalStorage::open(&profile)
                .unwrap()
                .attachment_store()
                .unwrap()
                .read_png(&id)
                .unwrap(),
            bytes
        );
    }

    #[test]
    fn attachment_directory_move_keeps_every_format_names_and_unsaved_files_after_restart() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let samples: &[(&str, &[u8])] = &[
            ("现场截图.png", b"\x89PNG\r\n\x1a\nfixture"),
            ("现场照片.JPG", b"synthetic jpeg"),
            ("合同.pdf", b"%PDF synthetic"),
            ("合同.docx", b"synthetic word"),
            ("无扩展名", b"synthetic plain file"),
        ];
        let mut ids = Vec::new();
        for (name, bytes) in samples {
            ids.push(
                storage
                    .attachment_store()
                    .unwrap()
                    .save_file_with_meta(bytes, name)
                    .unwrap(),
            );
        }
        let mut draft = task();
        draft.attachment_paths = ids[..4].to_vec();
        let saved = storage.repo.create(draft).unwrap();
        let source = profile.join("attachments");
        let original_names = fs::read(source.join(named::INDEX)).unwrap();
        fs::write(source.join("unmanaged.txt"), b"not managed").unwrap();
        let destination = tmp.path().join("new-attachments");
        storage
            .change_directory("screenshots", &destination)
            .unwrap();
        assert!(!storage.uses_default_screenshot_directory());
        assert!(storage.uses_default_data_directory());
        drop(storage);
        let reopened = LocalStorage::open(&profile).unwrap();
        assert_eq!(reopened.repo.list().unwrap()[0].id, saved.id);
        assert_eq!(reopened.repo.list().unwrap()[0].attachment_paths, ids[..4]);
        for (id, (name, bytes)) in ids.iter().zip(samples) {
            assert_eq!(
                reopened.attachment_store().unwrap().read_bytes(id).unwrap(),
                *bytes
            );
            assert_eq!(fs::read(source.join(name)).unwrap(), *bytes);
            assert_eq!(
                reopened.attachment_store().unwrap().all_meta()[id].name,
                *name
            );
        }
        assert_eq!(
            fs::read(destination.join(named::INDEX)).unwrap(),
            original_names
        );
        assert!(!destination.join("unmanaged.txt").exists());
    }

    #[test]
    fn attachment_directory_move_streams_files_larger_than_screenshot_limit() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let bytes = vec![0x5a; 33 * 1024 * 1024];
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(&bytes, "大文件.pdf")
            .unwrap();
        let mut draft = task();
        draft.attachment_paths.push(id.clone());
        storage.repo.create(draft).unwrap();
        storage
            .change_directory("screenshots", &tmp.path().join("new-attachments"))
            .unwrap();
        assert_eq!(
            storage.attachment_store().unwrap().read_bytes(&id).unwrap(),
            bytes
        );
    }

    #[test]
    fn failed_attachment_location_save_removes_only_new_copies_and_keeps_source() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let bytes = b"\x89PNG\r\n\x1a\nfixture";
        let id = storage.attachment_store().unwrap().save_png(bytes).unwrap();
        fs::create_dir(profile.join("locations.json")).unwrap();
        let destination = tmp.path().join("new-attachments");
        assert!(storage
            .change_directory("screenshots", &destination)
            .is_err());
        assert!(storage.uses_default_screenshot_directory());
        assert_eq!(
            storage.attachment_store().unwrap().read_png(&id).unwrap(),
            bytes
        );
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
    }

    #[test]
    fn attachment_directory_move_rejects_non_file_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_png(b"\x89PNG\r\n\x1a\nfixture")
            .unwrap();
        fs::remove_file(profile.join("attachments").join(named::INDEX)).unwrap();
        fs::create_dir(profile.join("attachments").join(named::INDEX)).unwrap();
        let destination = tmp.path().join("new-attachments");
        assert!(storage
            .change_directory("screenshots", &destination)
            .is_err());
        assert!(storage.uses_default_screenshot_directory());
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
        assert!(profile.join("attachments").join(id).is_file());
    }

    #[test]
    fn attachment_directory_move_preserves_existing_missing_references_in_live_and_deleted_tasks() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let present = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"present", "合同.pdf")
            .unwrap();
        let unsaved = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"unsaved", "未保存.docx")
            .unwrap();
        let missing_live = format!("{}.jpg", uuid::Uuid::new_v4());
        let missing_deleted = format!("{}.png", uuid::Uuid::new_v4());
        let mut live = task();
        live.attachment_paths = vec![present.clone(), missing_live.clone()];
        let live = storage.repo.create(live).unwrap();
        let mut deleted = task();
        deleted.attachment_paths = vec![missing_deleted.clone(), missing_live.clone()];
        let deleted = storage.repo.create(deleted).unwrap();
        storage.repo.delete(&deleted.id).unwrap();
        let before_ids = storage.repo.attachment_ids().unwrap();
        let live_before =
            serde_json::to_value(storage.repo.get_for_sync(&live.id).unwrap().unwrap()).unwrap();
        let deleted_before =
            serde_json::to_value(storage.repo.get_for_sync(&deleted.id).unwrap().unwrap()).unwrap();
        let original_meta = fs::read(profile.join("attachments").join(named::INDEX)).unwrap();
        let destination = tmp.path().join("destination");
        let report = storage
            .change_directory("screenshots", &destination)
            .unwrap();
        assert_eq!(report.missing_attachment_count, 2);
        drop(storage);
        let reopened = LocalStorage::open(&profile).unwrap();
        assert_eq!(reopened.repo.attachment_ids().unwrap(), before_ids);
        let present_after: std::collections::BTreeSet<_> = reopened
            .attachment_store()
            .unwrap()
            .managed_files()
            .unwrap()
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        let missing_after: std::collections::BTreeSet<_> = reopened
            .repo
            .attachment_ids()
            .unwrap()
            .difference(&present_after)
            .cloned()
            .collect();
        assert_eq!(
            missing_after,
            [missing_live.clone(), missing_deleted.clone()]
                .into_iter()
                .collect()
        );
        assert_eq!(
            serde_json::to_value(reopened.repo.get_for_sync(&live.id).unwrap().unwrap()).unwrap(),
            live_before
        );
        assert_eq!(
            serde_json::to_value(reopened.repo.get_for_sync(&deleted.id).unwrap().unwrap())
                .unwrap(),
            deleted_before
        );
        assert_eq!(
            reopened
                .attachment_store()
                .unwrap()
                .read_bytes(&present)
                .unwrap(),
            b"present"
        );
        assert_eq!(
            reopened
                .attachment_store()
                .unwrap()
                .read_bytes(&unsaved)
                .unwrap(),
            b"unsaved"
        );
        assert_eq!(
            fs::read(destination.join(named::INDEX)).unwrap(),
            original_meta
        );
        assert_eq!(
            fs::read(profile.join("attachments/合同.pdf")).unwrap(),
            b"present"
        );
        assert_eq!(
            fs::read(profile.join("attachments/未保存.docx")).unwrap(),
            b"unsaved"
        );
        assert!(!destination.join(missing_live).exists());
        assert!(!destination.join(missing_deleted).exists());
        assert!(!reopened.uses_default_screenshot_directory());
    }

    #[test]
    fn disappearance_after_attachment_scan_is_a_copy_failure_not_an_existing_missing_reference() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let storage = LocalStorage::open(&profile).unwrap();
        storage
            .attachment_store()
            .unwrap()
            .save_file(b"present", "合同.pdf")
            .unwrap();
        storage
            .attachment_store()
            .unwrap()
            .save_file(b"another", "附件.docx")
            .unwrap();
        let files = storage
            .attachment_store()
            .unwrap()
            .migration_files()
            .unwrap();
        let destination = tmp.path().join("destination");
        fs::create_dir(&destination).unwrap();
        let destination = destination.canonicalize().unwrap();
        let mut copies = DirectoryCopies::new(destination.clone());
        copies.copy(&files[0].1, &files[0].0).unwrap();
        fs::remove_file(&files[1].1).unwrap();
        let error = copies.copy(&files[1].1, &files[1].0).unwrap_err();
        copies.rollback(error);
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        assert!(storage.uses_default_screenshot_directory());
    }

    #[test]
    fn data_directory_report_stays_zero_even_with_local_missing_attachment_references() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let mut draft = task();
        draft.attachment_paths = vec![format!("{}.pdf", uuid::Uuid::new_v4())];
        storage.repo.create(draft).unwrap();
        let report = storage
            .change_directory("data", &tmp.path().join("destination"))
            .unwrap();
        assert_eq!(report.missing_attachment_count, 0);
    }

    #[cfg(windows)]
    #[test]
    fn locked_existing_attachment_is_not_classified_as_an_original_missing_reference() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file(b"present", "合同.pdf")
            .unwrap();
        let mut draft = task();
        draft.attachment_paths = vec![id.clone(), format!("{}.pdf", uuid::Uuid::new_v4())];
        storage.repo.create(draft).unwrap();
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(storage.attachment_store().unwrap().path_for(&id).unwrap())
            .unwrap();
        let destination = tmp.path().join("destination");
        assert!(storage
            .change_directory("screenshots", &destination)
            .is_err());
        assert!(storage.uses_default_screenshot_directory());
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        drop(locked);
        assert_eq!(
            storage.attachment_store().unwrap().read_bytes(&id).unwrap(),
            b"present"
        );
    }

    #[test]
    fn attachment_directory_move_never_overwrites_an_occupied_target() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file(b"source", "合同.pdf")
            .unwrap();
        let destination = tmp.path().join("occupied");
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join(&id), b"existing target").unwrap();
        assert!(storage
            .change_directory("screenshots", &destination)
            .is_err());
        assert_eq!(fs::read(destination.join(id)).unwrap(), b"existing target");
        assert!(storage.uses_default_screenshot_directory());
    }

    #[test]
    fn attachment_copy_failure_cleans_only_files_created_by_that_attempt() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("source");
        fs::write(&source, b"source").unwrap();
        let destination = tmp.path().join("destination");
        fs::create_dir(&destination).unwrap();
        let destination = destination.canonicalize().unwrap();
        let mut copies = DirectoryCopies::new(destination.clone());
        copies.copy(&source, "first").unwrap();
        // 模拟空目录检查后其他程序写入：既不覆盖，也不能在回滚时删除。
        fs::write(destination.join("occupied"), b"other writer").unwrap();
        let error = copies.copy(&source, "occupied").unwrap_err();
        copies.rollback(error);
        assert!(!destination.join("first").exists());
        assert_eq!(
            fs::read(destination.join("occupied")).unwrap(),
            b"other writer"
        );
        assert_eq!(fs::read(source).unwrap(), b"source");
    }

    #[cfg(windows)]
    #[test]
    fn unreadable_metadata_after_attachment_copy_rolls_back_without_switching() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let profile = tmp.path().join("profile");
        let mut storage = LocalStorage::open(&profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"source", "合同.pdf")
            .unwrap();
        let names = profile.join("attachments").join(named::INDEX);
        let original_names = fs::read(&names).unwrap();
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&names)
            .unwrap();
        let destination = tmp.path().join("destination");
        let error = storage
            .change_directory("screenshots", &destination)
            .unwrap_err();
        assert!(!error.is_empty());
        assert!(storage.uses_default_screenshot_directory());
        assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
        drop(locked);
        assert_eq!(fs::read(names).unwrap(), original_names);
        assert_eq!(
            storage.attachment_store().unwrap().read_bytes(&id).unwrap(),
            b"source"
        );
    }

    #[cfg(any(windows, unix))]
    #[test]
    fn attachment_directory_move_rejects_escaping_attachment_and_metadata_links() {
        #[cfg(unix)]
        use std::os::unix::fs::symlink as link_file;
        #[cfg(windows)]
        use std::os::windows::fs::symlink_file as link_file;
        let tmp = tempfile::tempdir().unwrap();
        let outside = tmp.path().join("outside");
        fs::write(&outside, b"outside must remain untouched").unwrap();
        for metadata in [false, true] {
            let profile = tmp.path().join(uuid::Uuid::new_v4().to_string());
            let mut storage = LocalStorage::open(&profile).unwrap();
            let id = storage
                .attachment_store()
                .unwrap()
                .save_file_with_meta(b"original", "合同.pdf")
                .unwrap();
            let victim = if metadata {
                profile.join("attachments").join(named::INDEX)
            } else {
                storage.attachment_store().unwrap().path_for(&id).unwrap()
            };
            fs::remove_file(&victim).unwrap();
            link_file(&outside, victim).unwrap();
            let destination = tmp.path().join(uuid::Uuid::new_v4().to_string());
            assert!(storage
                .change_directory("screenshots", &destination)
                .is_err());
            assert!(storage.uses_default_screenshot_directory());
            assert_eq!(fs::read_dir(destination).unwrap().count(), 0);
            assert_eq!(
                fs::read(&outside).unwrap(),
                b"outside must remain untouched"
            );
        }
    }
}
