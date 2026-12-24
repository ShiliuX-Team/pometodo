use crate::{
    attachments::{
        names::{choose_name, file_name as archive_file_name, portable_file_name},
        AttachmentStore,
    },
    local::LocalStorage,
    settings::AutoBackupFrequency,
    store::{validate_backup_records, BackupRecord},
};
use chrono::{DateTime, Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_ENTRIES: usize = 5000;
const MAX_ENTRY: u64 = 64 * 1024 * 1024;
const MAX_TOTAL: u64 = 512 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    format: String,
    version: u32,
    #[serde(default, skip_serializing_if="Option::is_none")]
    workflow: Option<crate::workflow::WorkflowDefinition>,
    tasks: Vec<BackupRecord>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileRecord {
    id: String,
    name: String,
    size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AttachmentManifest {
    format: String,
    version: u32,
    files: Vec<FileRecord>,
    missing: BTreeSet<String>,
}

#[derive(Debug)]
pub struct BackupReport {
    pub attachment_count: usize,
    pub missing_attachment_count: usize,
}

const README: &str = "PomeTodo 备份使用说明\r\n在 PomeTodo 设置中选择“恢复备份”，直接选择本 ZIP，无需手动解压。恢复前程序会另存当前资料。\r\n本包包含所有任务记录（含已删除记录）和本机托管附件（含尚未引用的附件）、附件原名。\r\n包含状态流转定义与任务撤销记录；不包含登录信息、API 密钥和其他软件设置。\r\n附件优先使用原名，同名自动加序号；不适合直接保存的字符或过长名称会做安全调整。attachments.json 记录附件编号、完整原名及包内路径，请勿改动压缩包内部文件。\r\n带附件的新备份请使用支持该格式的新版 PomeTodo 恢复；新版仍可恢复旧备份。\r\n缺失附件清单.txt 列出原本在本机就缺少的附件编号；这些内容无法凭备份找回，其任务引用会保留。\r\n请妥善保管，本包可能包含私人资料。\r\n";

fn assign_archive_paths(files: &mut [FileRecord]) {
    let names: Vec<_> = files
        .iter()
        .map(|f| archive_file_name(&f.name, &f.id))
        .collect();
    // 先预留原有的“文件 (2)”等名称，避免重复文件挤占另一份真实原名。
    let reserved: BTreeSet<_> = names.iter().map(|n| n.to_lowercase()).collect();
    let mut used = BTreeSet::new();
    for (file, name) in files.iter_mut().zip(names) {
        let chosen = choose_name(&name, &file.id, &mut used, &reserved);
        file.path = Some(format!("attachments/{chosen}"));
    }
}

fn local_timestamp(value: &str) -> Result<String, String> {
    DateTime::parse_from_rfc3339(value)
        .map(|value| {
            value
                .with_timezone(&Local)
                .to_rfc3339_opts(SecondsFormat::AutoSi, true)
        })
        .map_err(|_| "备份中包含无效日期".into())
}

fn local_optional_timestamp(value: &mut Option<String>) -> Result<(), String> {
    if let Some(current) = value.clone() {
        *value = Some(local_timestamp(&current)?);
    }
    Ok(())
}

fn localize_backup_record(mut record: BackupRecord) -> Result<BackupRecord, String> {
    if !record.created_at.is_empty() {
        record.created_at = local_timestamp(&record.created_at)?;
    }
    record.task.created_at = record.created_at.clone();
    record.task.received_at = local_timestamp(&record.task.received_at)?;
    local_optional_timestamp(&mut record.task.due_at)?;
    local_optional_timestamp(&mut record.task.reminder_at)?;
    local_optional_timestamp(&mut record.task.reminder_next_at)?;
    local_optional_timestamp(&mut record.task.urgent_at)?;
    local_optional_timestamp(&mut record.task.completed_at)?;
    if let Some(state)=&mut record.task.workflow {
        local_optional_timestamp(&mut state.started_at)?;
        for entry in &mut state.history {local_optional_timestamp(&mut entry.started_at)?;local_optional_timestamp(&mut entry.completed_at)?;}
    }
    record.task.updated_at = local_timestamp(&record.task.updated_at)?;
    local_optional_timestamp(&mut record.deleted_at)?;
    Ok(record)
}

pub struct PreparedBackup {
    records: Vec<BackupRecord>,
    workflow: Option<crate::workflow::WorkflowDefinition>,
    ids: BTreeSet<String>,
    directory: tempfile::TempDir,
    missing: BTreeSet<String>,
    metadata: BTreeMap<String, String>,
    legacy: bool,
}

impl PreparedBackup {
    pub fn task_count(&self) -> usize {
        self.records
            .iter()
            .filter(|r| r.deleted_at.is_none())
            .count()
    }
    pub fn attachment_count(&self) -> usize {
        self.ids.len()
    }
    pub fn missing_attachment_count(&self) -> usize {
        self.missing.len()
    }
}

pub fn export_backup(storage: &LocalStorage, destination: &Path) -> Result<BackupReport, String> {
    if destination.exists() {
        return Err("该备份文件已存在，请使用新的文件名".into());
    }
    let parent = destination
        .parent()
        .filter(|p| p.is_dir())
        .ok_or("备份目录不可用")?;
    let records = storage
        .repo
        .backup_records()?
        .into_iter()
        .map(localize_backup_record)
        .collect::<Result<Vec<_>, _>>()?;
    let referenced: BTreeSet<_> = records
        .iter()
        .flat_map(|r| r.task.attachment_paths.iter().cloned())
        .collect();
    let store = storage.attachment_store()?;
    let files: Vec<_> = store
        .managed_files()?
        .into_iter()
        .filter(|(id, _)| id != "attachment-names.json")
        .collect();
    let ids: BTreeSet<_> = files.iter().map(|(id, _)| id.clone()).collect();
    for id in &referenced {
        crate::attachments::ensure_valid_attachment_id(id)?;
    }
    let missing: BTreeSet<_> = referenced.difference(&ids).cloned().collect();
    let metadata = store.backup_meta()?;
    if ids.len() + 4 > MAX_ENTRIES {
        return Err("备份附件数量超过本版限制".into());
    }
    let mut declarations = Vec::new();
    for (id, path) in &files {
        let size = fs::metadata(path)
            .map_err(|e| format!("无法读取附件信息：{e}"))?
            .len();
        if size > MAX_ENTRY || size == 0 {
            return Err("附件为空或超过 64 MB".into());
        }
        let name = metadata
            .get(id)
            .map(|m| m.name.clone())
            .unwrap_or_else(|| id.clone());
        crate::attachments::validate_backup_name(id, &name)?;
        declarations.push(FileRecord {
            id: id.clone(),
            name,
            size,
            path: None,
        });
    }
    assign_archive_paths(&mut declarations);
    let archive_paths: BTreeMap<_, _> = declarations
        .iter()
        .map(|f| (f.id.clone(), f.path.clone().expect("assigned archive path")))
        .collect();
    let declared_sizes: BTreeMap<_, _> = declarations
        .iter()
        .map(|f| (f.id.clone(), f.size))
        .collect();
    let attachment_manifest = serde_json::to_vec(&AttachmentManifest {
        format: "pometodo-attachments".into(),
        version: if files.is_empty() { 2 } else { 3 },
        files: declarations,
        missing: missing.clone(),
    })
    .map_err(|e| e.to_string())?;
    let missing_text = if missing.is_empty() {
        "本机引用的附件齐全。\r\n".into()
    } else {
        format!(
            "以下 {} 个附件在备份前已不在本机，任务引用仍保留：\r\n{}\r\n",
            missing.len(),
            missing
                .iter()
                .map(|id| metadata
                    .get(id)
                    .map(|m| format!("{id}  {}", m.name.replace(['\r', '\n'], " ")))
                    .unwrap_or_else(|| id.clone()))
                .collect::<Vec<_>>()
                .join("\r\n")
        )
    };
    let manifest = serde_json::to_vec(&Manifest {
        format: "pometodo-backup".into(),
        workflow: Some(storage.repo.workflow()?),
        // v7携带阶段定义与有界撤销历史，旧客户端明确拒绝，避免静默丢字段。
        version: 7,
        tasks: records,
    })
    .map_err(|e| e.to_string())?;
    if manifest.len() as u64 > MAX_ENTRY {
        return Err("备份任务数据超过 64 MB".into());
    }
    let mut temporary =
        tempfile::NamedTempFile::new_in(parent).map_err(|e| format!("无法创建备份：{e}"))?;
    {
        let mut zip = zip::ZipWriter::new(temporary.as_file_mut());
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("tasks.json", options)
            .map_err(|e| e.to_string())?;
        zip.write_all(&manifest).map_err(|e| e.to_string())?;
        let mut total = manifest.len() as u64;
        for (name, bytes) in [
            ("attachments.json", attachment_manifest.as_slice()),
            ("使用说明.txt", README.as_bytes()),
            ("缺失附件清单.txt", missing_text.as_bytes()),
        ] {
            if bytes.len() as u64 > MAX_ENTRY {
                return Err("备份清单超过限制".into());
            }
            total += bytes.len() as u64;
            zip.start_file(name, options).map_err(|e| e.to_string())?;
            zip.write_all(bytes).map_err(|e| e.to_string())?;
        }
        for (id, _) in &files {
            let bytes = store.read_bytes(id)?;
            if declared_sizes.get(id).copied() != Some(bytes.len() as u64) {
                return Err("备份期间附件已改变，请重试".into());
            }
            total += bytes.len() as u64;
            if total > MAX_TOTAL {
                return Err("备份内容超过 512 MB，请分开保存截图".into());
            }
            zip.start_file(&archive_paths[id], options)
                .map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?;
    }
    temporary
        .as_file()
        .sync_all()
        .map_err(|e| format!("备份尚未写入磁盘：{e}"))?;
    if temporary
        .as_file()
        .metadata()
        .map_err(|e| e.to_string())?
        .len()
        > MAX_TOTAL
    {
        return Err("备份文件超过 512 MB".into());
    }
    temporary
        .persist_noclobber(destination)
        .map_err(|e| format!("备份未完成，已有文件未覆盖：{e}"))?;
    Ok(BackupReport {
        attachment_count: ids.len(),
        missing_attachment_count: missing.len(),
    })
}

const AUTO_BACKUP_PREFIX: &str = "auto-";

/// 首次或无效记录立即备份；每天按本机日历日，每周按上次成功后满七天判断。
pub fn auto_backup_due(
    last: Option<&str>,
    now: DateTime<Local>,
    frequency: AutoBackupFrequency,
) -> bool {
    let Some(last) = last else { return true };
    let Ok(parsed) = DateTime::parse_from_rfc3339(last) else {
        return true;
    };
    match frequency {
        AutoBackupFrequency::Daily => parsed.with_timezone(&Local).date_naive() != now.date_naive(),
        AutoBackupFrequency::Weekly => {
            now.signed_duration_since(parsed) >= chrono::Duration::days(7)
        }
    }
}

/// 往当前保存位置的自动备份目录存一份整包，并按保留策略清掉多余的旧包。
/// 返回新备份的路径；清理失败不会让备份本身失败（备份已经落盘了）。
pub fn auto_backup(storage: &LocalStorage, now: DateTime<Local>) -> Result<PathBuf, String> {
    auto_backup_with_report(storage, now).map(|(path, _)| path)
}

pub fn auto_backup_with_report(
    storage: &LocalStorage,
    now: DateTime<Local>,
) -> Result<(PathBuf, BackupReport), String> {
    let keep = usize::from(storage.repo.settings()?.auto_backup_keep);
    let backups = storage.backup_directory();
    fs::create_dir_all(&backups).map_err(|e| format!("无法创建自动备份目录：{e}"))?;
    let destination = backups.join(format!(
        "{AUTO_BACKUP_PREFIX}{}.zip",
        now.format("%Y%m%d-%H%M%S")
    ));
    let report = export_backup(storage, &destination)?;
    let _ = prune_auto_backups(&backups, keep);
    Ok((destination, report))
}

/// 只清理 auto-*.zip。导入前的 before-import-*.zip 和用户自己导出的文件一律不碰。
pub fn prune_auto_backups(dir: &Path, keep: usize) -> Result<usize, String> {
    if !(1..=10).contains(&keep) {
        return Err("自动备份保留份数须为 1 到 10".into());
    }
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(AUTO_BACKUP_PREFIX) && name.ends_with(".zip"))
        })
        .filter(|path| path.is_file())
        .collect();
    // 文件名带本机时间戳，字典序就是新旧顺序，倒过来即「最新在前」。
    files.sort_by(|a, b| b.cmp(a));
    let mut removed = 0;
    // 最新的 keep 份保留，从其余文件中最旧的一份开始清理。
    for path in files.iter().skip(keep).rev() {
        if fs::remove_file(path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

pub fn prepare_backup(path: &Path) -> Result<PreparedBackup, String> {
    let file = File::open(path).map_err(|e| format!("无法打开备份：{e}"))?;
    if file.metadata().map_err(|e| e.to_string())?.len() > MAX_TOTAL {
        return Err("备份文件超过 512 MB".into());
    }
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "备份 ZIP 无效或损坏")?;
    if zip.len() > MAX_ENTRIES {
        return Err("备份文件数量超过限制".into());
    }
    let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
    let images = directory.path().join("screenshots");
    fs::create_dir(&images).map_err(|e| e.to_string())?;
    let mut names = BTreeSet::new();
    let mut ids = BTreeSet::new();
    let mut manifest = None;
    let mut attachment_manifest: Option<AttachmentManifest> = None;
    let mut payloads = BTreeMap::new();
    let mut layout = None;
    let mut total = 0;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|_| "备份文件无法读取")?;
        let name = entry.name().to_string();
        let mode = entry.unix_mode().unwrap_or(0) & 0o170000;
        if entry.enclosed_name().is_none()
            || name.contains(['\\', ':'])
            || !names.insert(name.clone())
            || (mode != 0 && mode != 0o100000 && mode != 0o040000)
        {
            return Err("备份包含不安全或重复的文件路径".into());
        }
        if entry.is_dir() && (name == "screenshots/" || name == "attachments/") {
            continue;
        }
        let image_id = name.strip_prefix("screenshots/").filter(|id| {
            id.strip_suffix(".png")
                .and_then(|s| uuid::Uuid::parse_str(s).ok())
                .is_some_and(|id_uuid| format!("{id_uuid}.png") == *id)
        });
        let attachment_name = name
            .strip_prefix("attachments/")
            .filter(|leaf| portable_file_name(leaf));
        if ![
            "tasks.json",
            "attachments.json",
            "使用说明.txt",
            "缺失附件清单.txt",
        ]
        .contains(&name.as_str())
            && image_id.is_none()
            && attachment_name.is_none()
        {
            return Err(
                "这不是当前 PomeTodo 的任务备份；当前版本尚不支持旧 WPF 备份，请保留原备份文件"
                    .into(),
            );
        }
        if entry.size() > MAX_ENTRY {
            return Err("备份中的单个文件超过 64 MB".into());
        }
        let mut bytes = Vec::new();
        (&mut entry)
            .take(MAX_ENTRY + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "备份内容损坏或未下载完整")?;
        total += bytes.len() as u64;
        if bytes.len() as u64 > MAX_ENTRY || total > MAX_TOTAL {
            return Err("备份解压大小超过限制".into());
        }
        if name == "tasks.json" {
            let data: Manifest = serde_json::from_slice(&bytes).map_err(|_| "备份任务格式无效")?;
            if data.format != "pometodo-backup" || ![1, 2, 3, 4, 5, 6, 7].contains(&data.version) {
                return Err("备份版本不兼容，请使用对应版本的 PomeTodo".into());
            }
            if data.version < 6
                && data.tasks.iter().any(|r| {
                    r.task.repeat.is_some()
                        || r.task.repeat_completion.is_some()
                        || r.task.repeat_source_id.is_some()
                        || r.repeat_known.is_some()
                })
            {
                return Err("重复任务备份需要新版备份格式".into());
            }
            manifest = Some(data);
        } else if name == "attachments.json" {
            attachment_manifest =
                Some(serde_json::from_slice(&bytes).map_err(|_| "备份附件清单无效")?);
        } else if image_id.is_some() || attachment_name.is_some() {
            let current_layout = image_id.is_some();
            if layout.is_some_and(|previous| previous != current_layout) {
                return Err("备份附件格式混杂".into());
            }
            layout = Some(current_layout);
            if let Some(id) = image_id {
                crate::local::write_new(&images.join(id), &bytes)?;
                ids.insert(id.to_string());
            } else {
                // 不把 ZIP 内的人类文件名作为落盘路径，清单验证后才无覆盖地映射到 ID。
                let mut staged = tempfile::NamedTempFile::new_in(directory.path())
                    .map_err(|_| "备份附件暂存失败")?;
                staged.write_all(&bytes).map_err(|_| "备份附件暂存失败")?;
                payloads.insert(name.clone(), (staged, bytes.len() as u64));
            }
        }
    }
    let manifest = manifest.ok_or("备份缺少任务清单")?;
    let legacy = manifest.version == 1;
    if manifest.version == 7 && manifest.workflow.is_none() {return Err("备份缺少状态流转定义".into());}
    if manifest.version < 7 && (manifest.workflow.is_some() || manifest.tasks.iter().any(|r|r.task.workflow.is_some())) {return Err("备份流转内容与格式版本不一致".into());}
    if let Some(definition)=&manifest.workflow {
        crate::workflow::validate_definition(definition)?;
        for record in &manifest.tasks {if let Some(state)=&record.task.workflow {crate::workflow::validate_references(state,definition)?;}}
    }
    let named = manifest.version == 5
        || ((manifest.version == 6 || manifest.version == 7)
            && attachment_manifest
                .as_ref()
                .is_some_and(|value: &AttachmentManifest| value.version == 3));
    let records = manifest.tasks;
    validate_backup_records(&records)?;
    let store = AttachmentStore::open(&images)?;
    let mut metadata = BTreeMap::new();
    let missing;
    if legacy {
        if attachment_manifest.is_some()
            || layout == Some(false)
            || names
                .iter()
                .any(|n| !n.starts_with("screenshots/") && n != "tasks.json")
        {
            return Err("旧备份包含不支持的内容".into());
        }
        missing = BTreeSet::new();
        for id in &ids {
            store.read_png(id)?;
        }
    } else {
        if layout == Some(true)
            || !names.contains("使用说明.txt")
            || !names.contains("缺失附件清单.txt")
        {
            return Err("完整备份缺少说明或包含旧附件格式".into());
        }
        let declaration = attachment_manifest.ok_or("备份缺少附件清单")?;
        if declaration.format != "pometodo-attachments"
            || declaration.version != if named { 3 } else { 2 }
        {
            return Err("备份附件清单版本无效".into());
        }
        let mut paths = BTreeSet::new();
        for item in declaration.files {
            crate::attachments::ensure_valid_attachment_id(&item.id)?;
            crate::attachments::validate_backup_name(&item.id, &item.name)?;
            let path = match (named, item.path) {
                (true, Some(path)) => {
                    let leaf = path
                        .strip_prefix("attachments/")
                        .filter(|leaf| portable_file_name(leaf))
                        .ok_or("备份附件路径无效")?;
                    crate::attachments::validate_backup_name(&item.id, leaf)?;
                    path
                }
                (false, None) => format!("attachments/{}", item.id),
                _ => return Err("备份附件路径与版本不一致".into()),
            };
            if metadata.contains_key(&item.id) || !paths.insert(path.to_lowercase()) {
                return Err("备份附件清单与文件不一致".into());
            }
            let (staged, size) = payloads.remove(&path).ok_or("备份附件清单与文件不一致")?;
            if size == 0 || size != item.size || item.name.len() > 4096 || item.name.contains('\0')
            {
                return Err("备份附件大小或原名无效".into());
            }
            staged
                .persist_noclobber(images.join(&item.id))
                .map_err(|_| "备份附件映射失败")?;
            ids.insert(item.id.clone());
            metadata.insert(item.id, item.name);
        }
        if !payloads.is_empty() {
            return Err("备份包含未声明的附件".into());
        }
        missing = declaration.missing;
        for id in &missing {
            crate::attachments::ensure_valid_attachment_id(id)?;
        }
        if !missing.is_disjoint(&ids) {
            return Err("备份附件不能同时存在和缺失".into());
        }
    }
    let references: BTreeSet<_> = records
        .iter()
        .flat_map(|r| r.task.attachment_paths.iter().cloned())
        .collect();
    if !missing.is_subset(&references) {
        return Err("缺失附件清单包含无关引用".into());
    }
    for record in &records {
        for id in &record.task.attachment_paths {
            if !ids.contains(id) && !missing.contains(id) {
                return Err("备份缺少任务引用的截图，当前记录未改变".into());
            }
        }
    }
    Ok(PreparedBackup {
        records,
        workflow: manifest.workflow,
        ids,
        directory,
        missing,
        metadata,
        legacy,
    })
}

pub fn import_backup(
    storage: &mut LocalStorage,
    prepared: PreparedBackup,
) -> Result<PathBuf, String> {
    let backups = storage.backup_directory();
    fs::create_dir_all(&backups).map_err(|e| format!("无法保存导入前备份，当前记录未改变：{e}"))?;
    let safety = backups.join(format!("before-import-{}.zip", uuid::Uuid::new_v4()));
    export_backup(storage, &safety)?;
    let source = AttachmentStore::open(&prepared.directory.path().join("screenshots"))?;
    let mut image_map = BTreeMap::new();
    for id in prepared.ids {
        // 新发放标识，绝不覆盖已有截图；数据库提交失败时旧引用仍然有效。
        let new_id = if prepared.legacy {
            storage
                .attachment_store()?
                .save_png(&source.read_png(&id)?)?
        } else {
            storage.attachment_store()?.save_backup_file(
                &source.read_bytes(&id)?,
                &id,
                &prepared.metadata[&id],
            )?
        };
        image_map.insert(id, new_id);
    }
    for id in prepared.missing {
        // 缺失引用也换新编号，避免与接收机器已有文件偶然同名后产生错误关联。
        let ext = id
            .split_once('.')
            .map(|(_, ext)| format!(".{ext}"))
            .unwrap_or_default();
        let new_id = loop {
            let candidate = format!("{}{ext}", uuid::Uuid::new_v4());
            if !storage
                .locations
                .screenshot_directory
                .join(&candidate)
                .exists()
                && !image_map.values().any(|v| v == &candidate)
            {
                break candidate;
            }
        };
        image_map.insert(id, new_id);
    }
    storage
        .repo
        .replace_backup_records_with_workflow(&prepared.records, &image_map, prepared.workflow.as_ref())?;
    Ok(safety)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        local::LocalStorage,
        models::{TodoDraft, TodoStatus},
    };
    use std::io::Write;

    fn draft() -> TodoDraft {
        TodoDraft {
            repeat: None,
            steps: None,
            completed_step_id: None,
            category: String::new(),
            start_at: None,
            customer_name: "虚构客户".into(),
            title: "备份验证".into(),
            note: "无真实数据".into(),
            received_at: "2026-09-06T00:00:00Z".into(),
            due_at: None,
            reminder_at: None,
            attachment_paths: vec![],
        }
    }

    #[test]
    fn complete_backup_preserves_files_names_and_preexisting_missing_references() {
        let tmp = tempfile::tempdir().unwrap();
        let mut source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let store = source.attachment_store().unwrap();
        let pdf = store
            .save_file_with_meta(b"%PDF synthetic", "报价.pdf")
            .unwrap();
        let orphan = store.save_file_with_meta(b"orphan", "未保存.docx").unwrap();
        let missing = format!("{}.png", uuid::Uuid::new_v4());
        let mut input = draft();
        input.attachment_paths = vec![pdf.clone(), missing.clone()];
        source.repo.create(input).unwrap();
        let archive = tmp.path().join("complete.zip");
        export_backup(&source, &archive).unwrap();
        let prepared = prepare_backup(&archive).unwrap();
        assert_eq!(prepared.attachment_count(), 2);
        let mut target = LocalStorage::open(&tmp.path().join("target")).unwrap();
        std::fs::write(
            target.locations.screenshot_directory.join(&missing),
            b"collision",
        )
        .unwrap();
        import_backup(&mut target, prepared).unwrap();
        let task = target.repo.list().unwrap().remove(0);
        assert_eq!(
            target
                .attachment_store()
                .unwrap()
                .read_bytes(&task.attachment_paths[0])
                .unwrap(),
            b"%PDF synthetic"
        );
        assert_ne!(task.attachment_paths[1], missing);
        assert!(target
            .attachment_store()
            .unwrap()
            .path_for(&task.attachment_paths[1])
            .is_err());
        let meta = target.attachment_store().unwrap().all_meta();
        assert_eq!(meta[&task.attachment_paths[0]].name, "报价.pdf");
        assert!(meta.values().any(|m| m.name == "未保存.docx"));
        assert!(source.attachment_store().unwrap().path_for(&orphan).is_ok());
    }

    fn make_zip(path: &Path, entries: Vec<(&str, Vec<u8>)>) {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, bytes) in entries {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn named_backup_exports_original_names_and_restores_duplicate_files_without_changing_source() {
        let tmp = tempfile::tempdir().unwrap();
        let mut source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        for (index, name) in ["报价.pdf", "报价.pdf", "报价 (2).pdf"].iter().enumerate() {
            let bytes = format!("synthetic-{index}").into_bytes();
            let id = source
                .attachment_store()
                .unwrap()
                .save_file_with_meta(&bytes, name)
                .unwrap();
            let mut input = draft();
            input.title = index.to_string();
            input.attachment_paths.push(id);
            source.repo.create(input).unwrap();
        }
        let before = serde_json::to_value(source.repo.backup_records().unwrap()).unwrap();
        let archive = tmp.path().join("original-names.zip");
        export_backup(&source, &archive).unwrap();
        assert_eq!(
            serde_json::to_value(source.repo.backup_records().unwrap()).unwrap(),
            before
        );
        let mut zip = zip::ZipArchive::new(File::open(&archive).unwrap()).unwrap();
        let names: BTreeSet<_> = zip
            .file_names()
            .filter(|name| name.starts_with("attachments/"))
            .map(str::to_owned)
            .collect();
        assert_eq!(
            names,
            BTreeSet::from([
                "attachments/报价.pdf".into(),
                "attachments/报价 (2).pdf".into(),
                "attachments/报价 (3).pdf".into()
            ])
        );
        let manifest: serde_json::Value =
            serde_json::from_reader(zip.by_name("tasks.json").unwrap()).unwrap();
        assert_eq!(manifest["version"], 7);
        let declaration: serde_json::Value =
            serde_json::from_reader(zip.by_name("attachments.json").unwrap()).unwrap();
        assert_eq!(declaration["version"], 3);
        assert!(declaration["files"]
            .as_array()
            .unwrap()
            .iter()
            .all(|file| file["path"].as_str().is_some_and(|p| names.contains(p))));
        let mut target = LocalStorage::open(&tmp.path().join("target")).unwrap();
        import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
        for task in target.repo.list().unwrap() {
            let index: usize = task.title.parse().unwrap();
            let id = &task.attachment_paths[0];
            let store = target.attachment_store().unwrap();
            assert_eq!(
                store.read_bytes(id).unwrap(),
                format!("synthetic-{index}").as_bytes()
            );
            assert_eq!(
                store.all_meta()[id].name,
                if index == 2 {
                    "报价 (2).pdf"
                } else {
                    "报价.pdf"
                }
            );
        }
    }

    #[test]
    fn named_backup_handles_case_collisions_and_unsafe_portable_names() {
        let tmp = tempfile::tempdir().unwrap();
        let source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        for name in [
            "Report.PDF",
            "report.pdf",
            "CON.pdf",
            "COM¹.txt",
            "../资料\\最终:报价?.pdf",
        ] {
            source
                .attachment_store()
                .unwrap()
                .save_file_with_meta(b"synthetic", name)
                .unwrap();
        }
        let archive = tmp.path().join("names.zip");
        export_backup(&source, &archive).unwrap();
        let zip = zip::ZipArchive::new(File::open(&archive).unwrap()).unwrap();
        let names: Vec<_> = zip
            .file_names()
            .filter_map(|name| name.strip_prefix("attachments/"))
            .collect();
        assert_eq!(names.len(), 5);
        assert_eq!(
            names
                .iter()
                .map(|name| name.to_lowercase())
                .collect::<BTreeSet<_>>()
                .len(),
            5
        );
        assert!(names.contains(&"_CON.pdf"));
        assert!(names.contains(&"_COM¹.txt"));
        assert!(names.contains(&"最终_报价_.pdf"));
        assert!(names
            .iter()
            .all(|name| !name.contains(['/', '\\', ':', '?'])));
        assert_eq!(prepare_backup(&archive).unwrap().attachment_count(), 5);
    }

    #[test]
    fn named_backup_rejects_forged_paths_extensions_and_ambiguous_mappings() {
        let tmp = tempfile::tempdir().unwrap();
        let id = format!("{}.pdf", uuid::Uuid::new_v4());
        let second_id = format!("{}.pdf", uuid::Uuid::new_v4());
        for case in 0..11 {
            let mut files = vec![
                serde_json::json!({"id":id,"name":"报价.pdf","size":4,"path":"attachments/报价.pdf"}),
            ];
            let mut members = vec![("attachments/报价.pdf".to_string(), b"data".to_vec())];
            match case {
                1 => files[0]["path"] = "attachments/../outside.pdf".into(),
                2 => { files[0]["path"] = "attachments/报价.exe".into(); members[0].0 = "attachments/报价.exe".into(); }
                3 => files[0]["path"] = "attachments/missing.pdf".into(),
                4 => files.push(serde_json::json!({"id":second_id,"name":"另一个.pdf","size":4,"path":"attachments/报价.pdf"})),
                5 => members.push(("attachments/多余.pdf".into(), b"other".to_vec())),
                6 => { files[0].as_object_mut().unwrap().remove("path"); }
                7 => {
                    files.push(serde_json::json!({"id":second_id,"name":"另一个.pdf","size":4,"path":"attachments/报价.PDF"}));
                    members.push(("attachments/报价.PDF".into(), b"data".to_vec()));
                }
                8 => files[0]["size"] = 99.into(),
                9 => { files[0]["path"] = "attachments/CON.pdf".into(); members[0].0 = "attachments/CON.pdf".into(); }
                _ => {}
            }
            let mut entries = vec![
                ("tasks.json".to_string(), serde_json::to_vec(&serde_json::json!({"format":"pometodo-backup","version":if case == 10 { 4 } else { 5 },"tasks":[]})).unwrap()),
                ("attachments.json".to_string(), serde_json::to_vec(&serde_json::json!({"format":"pometodo-attachments","version":3,"files":files,"missing":[]})).unwrap()),
                ("使用说明.txt".to_string(), vec![]), ("缺失附件清单.txt".to_string(), vec![]),
            ];
            entries.extend(members);
            let archive = tmp.path().join(format!("forged-{case}.zip"));
            make_zip(
                &archive,
                entries
                    .iter()
                    .map(|(name, data)| (name.as_str(), data.clone()))
                    .collect(),
            );
            let result = prepare_backup(&archive);
            if case == 0 {
                assert!(result.is_ok());
            } else {
                assert!(result.is_err(), "case {case}");
            }
        }
    }

    #[test]
    fn named_backup_preserves_long_original_metadata_and_step_sync_provenance() {
        let tmp = tempfile::tempdir().unwrap();
        let mut source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let name = format!("{}.pdf", "很长的中文报价文件名".repeat(25));
        let id = source
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"synthetic", &name)
            .unwrap();
        let mut input = draft();
        input.attachment_paths.push(id);
        let task = source.repo.create(input).unwrap();
        let steps = vec![
            crate::models::TodoStep {
                id: "s2".into(),
                text: "先确认".into(),
                completed: true,
            },
            crate::models::TodoStep {
                id: "s1".into(),
                text: "再交付".into(),
                completed: false,
            },
        ];
        source
            .repo
            .set_steps(&task.id, steps.clone(), None, None)
            .unwrap();
        let cleared = source.repo.create(draft()).unwrap();
        source
            .repo
            .set_steps(&cleared.id, vec![], None, None)
            .unwrap();
        let before = serde_json::to_value(source.repo.backup_records().unwrap()).unwrap();
        let archive = tmp.path().join("long-name.zip");
        export_backup(&source, &archive).unwrap();
        let zip = zip::ZipArchive::new(File::open(&archive).unwrap()).unwrap();
        assert!(zip
            .file_names()
            .filter_map(|path| path.strip_prefix("attachments/"))
            .all(|leaf| leaf.len() <= 240 && leaf.ends_with(".pdf")));
        assert_eq!(
            serde_json::to_value(source.repo.backup_records().unwrap()).unwrap(),
            before
        );
        let mut target = LocalStorage::open(&tmp.path().join("target")).unwrap();
        import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
        let restored = target
            .repo
            .list()
            .unwrap()
            .into_iter()
            .find(|row| row.id == task.id)
            .unwrap();
        assert_eq!(restored.steps, steps);
        assert_eq!(
            target.repo.get_for_sync(&task.id).unwrap().unwrap().steps,
            Some(steps)
        );
        assert_eq!(
            target
                .repo
                .get_for_sync(&cleared.id)
                .unwrap()
                .unwrap()
                .steps,
            Some(vec![])
        );
        assert_eq!(
            target.attachment_store().unwrap().all_meta()[&restored.attachment_paths[0]].name,
            name
        );
    }

    #[test]
    fn old_v2_v3_v4_uuid_backups_restore_names_bytes_and_steps() {
        let tmp = tempfile::tempdir().unwrap();
        for version in 2..=4 {
            let mut source =
                LocalStorage::open(&tmp.path().join(format!("source-{version}"))).unwrap();
            let id = source
                .attachment_store()
                .unwrap()
                .save_file_with_meta(b"old synthetic", "旧报价.pdf")
                .unwrap();
            let mut input = draft();
            input.attachment_paths.push(id.clone());
            let task = source.repo.create(input).unwrap();
            let mut records = source.repo.backup_records().unwrap();
            for record in &mut records {record.task.workflow=None;}
            if version >= 3 {
                records[0].task.steps = vec![crate::models::TodoStep {
                    id: "step-1".into(),
                    text: "核对旧步骤".into(),
                    completed: false,
                }];
            }
            if version == 4 {
                records[0].steps_known = Some(true);
            }
            let manifest = serde_json::to_vec(&Manifest {
                workflow: None,
                format: "pometodo-backup".into(),
                version,
                tasks: records,
            })
            .unwrap();
            let declaration = serde_json::to_vec(&serde_json::json!({"format":"pometodo-attachments","version":2,"files":[{"id":id,"name":"旧报价.pdf","size":13}],"missing":[]})).unwrap();
            let archive = tmp.path().join(format!("old-v{version}.zip"));
            let member = format!("attachments/{id}");
            make_zip(
                &archive,
                vec![
                    (&member, b"old synthetic".to_vec()),
                    ("attachments.json", declaration),
                    ("使用说明.txt", vec![]),
                    ("缺失附件清单.txt", vec![]),
                    ("tasks.json", manifest),
                ],
            );
            let mut target =
                LocalStorage::open(&tmp.path().join(format!("target-{version}"))).unwrap();
            import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
            let restored = target.repo.list().unwrap().remove(0);
            assert_eq!(restored.id, task.id);
            assert_eq!(restored.steps.len(), usize::from(version >= 3));
            let store = target.attachment_store().unwrap();
            assert_eq!(
                store.read_bytes(&restored.attachment_paths[0]).unwrap(),
                b"old synthetic"
            );
            assert_eq!(
                store.all_meta()[&restored.attachment_paths[0]].name,
                "旧报价.pdf"
            );
        }
    }

    #[test]
    fn legacy_v1_package_remains_restorable_and_validates_png() {
        let tmp = tempfile::tempdir().unwrap();
        let mut source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let id = source
            .attachment_store()
            .unwrap()
            .save_png(b"\x89PNG\r\n\x1a\nfixture")
            .unwrap();
        let mut input = draft();
        input.attachment_paths.push(id.clone());
        source.repo.create(input).unwrap();
        let mut records=source.repo.backup_records().unwrap();
        for record in &mut records {record.task.workflow=None;}
        let manifest = serde_json::to_vec(&Manifest {
            workflow: None,
            format: "pometodo-backup".into(),
            version: 1,
            tasks: records,
        })
        .unwrap();
        let path = tmp.path().join("legacy.zip");
        let image_name = format!("screenshots/{id}");
        make_zip(
            &path,
            vec![
                ("tasks.json", manifest.clone()),
                (&image_name, b"\x89PNG\r\n\x1a\nfixture".to_vec()),
            ],
        );
        let prepared = prepare_backup(&path).unwrap();
        assert_eq!(prepared.attachment_count(), 1);
        import_backup(&mut source, prepared).unwrap();
        let invalid = tmp.path().join("badpng.zip");
        make_zip(
            &invalid,
            vec![("tasks.json", manifest), (&image_name, b"corrupt".to_vec())],
        );
        assert!(prepare_backup(&invalid).is_err());
    }

    #[test]
    fn v2_rejects_unlisted_duplicate_mismatched_and_traversing_attachments() {
        let tmp = tempfile::tempdir().unwrap();
        let manifest = serde_json::to_vec(&Manifest {
            workflow: None,
            format: "pometodo-backup".into(),
            version: 2,
            tasks: vec![],
        })
        .unwrap();
        let id = format!("{}.pdf", uuid::Uuid::new_v4());
        let name = format!("attachments/{id}");
        for case in 0..5 {
            let files = if case == 0 {
                vec![]
            } else {
                vec![FileRecord {
                    id: id.clone(),
                    name: "展示名.pdf".into(),
                    size: if case == 1 { 99 } else { 4 },
                    path: None,
                }]
            };
            let declaration = serde_json::to_vec(&AttachmentManifest {
                format: "pometodo-attachments".into(),
                version: 2,
                files,
                missing: BTreeSet::new(),
            })
            .unwrap();
            let mut entries = vec![
                ("tasks.json", manifest.clone()),
                ("attachments.json", declaration),
                ("使用说明.txt", vec![]),
                ("缺失附件清单.txt", vec![]),
            ];
            if case != 2 {
                entries.push((&name, b"data".to_vec()));
            }
            if case == 3 {
                entries.push(("attachments/invalid.pdf", b"data".to_vec()));
            }
            if case == 4 {
                entries.push(("attachments/../escape.pdf", b"data".to_vec()));
            }
            let archive = tmp.path().join(format!("bad-{case}.zip"));
            make_zip(&archive, entries);
            assert!(prepare_backup(&archive).is_err(), "case {case}");
        }
    }

    #[test]
    fn duplicate_zip_members_are_rejected_even_when_the_zip_writer_would_refuse_them() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("duplicate.zip");
        make_zip(
            &path,
            vec![
                ("tasks.json", b"{}".to_vec()),
                ("other.json", b"{}".to_vec()),
            ],
        );
        let mut bytes = fs::read(&path).unwrap();
        for start in 0..bytes.len() - "other.json".len() {
            if &bytes[start..start + 10] == b"other.json" {
                bytes[start..start + 10].copy_from_slice(b"tasks.json");
            }
        }
        fs::write(&path, bytes).unwrap();
        assert!(prepare_backup(&path).is_err());
    }

    #[test]
    fn executable_attachment_cannot_impersonate_a_document_name() {
        let tmp = tempfile::tempdir().unwrap();
        let source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let id = source
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"MZ synthetic", "工具.exe")
            .unwrap();
        let archive = tmp.path().join("real-exe.zip");
        export_backup(&source, &archive).unwrap();
        assert_eq!(prepare_backup(&archive).unwrap().attachment_count(), 1);
        let mut zip = zip::ZipArchive::new(File::open(&archive).unwrap()).unwrap();
        let mut entries = Vec::new();
        for index in 0..zip.len() {
            let mut entry = zip.by_index(index).unwrap();
            let name = entry.name().to_string();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            if name == "attachments.json" {
                let mut declaration: AttachmentManifest = serde_json::from_slice(&bytes).unwrap();
                declaration.files[0].name = "报价.pdf".into();
                bytes = serde_json::to_vec(&declaration).unwrap();
            }
            entries.push((name, bytes));
        }
        let forged = tmp.path().join("forged.zip");
        make_zip(
            &forged,
            entries
                .iter()
                .map(|(name, bytes)| (name.as_str(), bytes.clone()))
                .collect(),
        );
        assert!(prepare_backup(&forged).is_err());
        rusqlite::Connection::open(
            source
                .locations
                .screenshot_directory
                .join(crate::attachments::named::INDEX),
        )
        .unwrap()
        .execute("UPDATE files SET name='报价.pdf' WHERE id=?1", [id])
        .unwrap();
        assert!(export_backup(&source, &tmp.path().join("invalid-local.zip")).is_err());
    }

    #[test]
    fn missing_references_are_reported_and_documented_in_manual_and_auto_backups() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let missing = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"gone", "原报价单.pdf")
            .unwrap();
        fs::remove_file(
            storage
                .attachment_store()
                .unwrap()
                .path_for(&missing)
                .unwrap(),
        )
        .unwrap();
        let mut input = draft();
        input.attachment_paths.push(missing.clone());
        let task = storage.repo.create(input).unwrap();
        storage.repo.delete(&task.id).unwrap();
        let (path, report) =
            auto_backup_with_report(&storage, parsed("2026-09-22T09:00:00+08:00")).unwrap();
        assert_eq!(report.missing_attachment_count, 1);
        assert_eq!(report.attachment_count, 0);
        let prepared = prepare_backup(&path).unwrap();
        assert_eq!(prepared.task_count(), 0);
        assert_eq!(prepared.missing_attachment_count(), 1);
        let mut zip = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
        let mut text = String::new();
        zip.by_name("缺失附件清单.txt")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert!(text.contains(&missing));
        assert!(text.contains("原报价单.pdf"));
        let mut instructions = String::new();
        zip.by_name("使用说明.txt")
            .unwrap()
            .read_to_string(&mut instructions)
            .unwrap();
        assert!(instructions.contains("不包含登录信息、API 密钥和其他软件设置"));
        assert!(instructions.contains("包含状态流转定义与任务撤销记录"));
    }

    #[test]
    fn metadata_corruption_or_write_failure_never_replaces_old_tasks() {
        let tmp = tempfile::tempdir().unwrap();
        let source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        source
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"data", "原名.pdf")
            .unwrap();
        let archive = tmp.path().join("good.zip");
        export_backup(&source, &archive).unwrap();
        let mut target = LocalStorage::open(&tmp.path().join("target")).unwrap();
        let original = target.repo.create(draft()).unwrap();
        std::fs::write(
            target
                .locations
                .screenshot_directory
                .join(crate::attachments::named::INDEX),
            b"corrupt",
        )
        .unwrap();
        assert!(export_backup(&target, &tmp.path().join("bad.zip")).is_err());
        assert!(import_backup(&mut target, prepare_backup(&archive).unwrap()).is_err());
        assert_eq!(target.repo.list().unwrap()[0].id, original.id);
        assert_eq!(
            std::fs::read(
                target
                    .locations
                    .screenshot_directory
                    .join(crate::attachments::named::INDEX)
            )
            .unwrap(),
            b"corrupt"
        );
    }

    #[test]
    fn full_backup_accepts_files_above_old_32mb_limit_and_rejects_above_64mb() {
        let tmp = tempfile::tempdir().unwrap();
        let source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let data = vec![42; 33 * 1024 * 1024];
        source
            .attachment_store()
            .unwrap()
            .save_file_with_meta(&data, "大文件.pdf")
            .unwrap();
        let archive = tmp.path().join("large.zip");
        assert_eq!(
            export_backup(&source, &archive).unwrap().attachment_count,
            1
        );
        assert_eq!(prepare_backup(&archive).unwrap().attachment_count(), 1);
        let id = source
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"data", "超大.pdf")
            .unwrap();
        let oversized = source.attachment_store().unwrap().path_for(&id).unwrap();
        File::create(oversized)
            .unwrap()
            .set_len(MAX_ENTRY + 1)
            .unwrap();
        assert!(export_backup(&source, &tmp.path().join("oversized.zip")).is_err());
    }

    #[test]
    fn backup_round_trip_keeps_task_identity_status_images_and_safety_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let png = include_bytes!("../tests/fixtures/synthetic-chat.png");
        let attachment = storage.attachment_store().unwrap().save_png(png).unwrap();
        let mut input = draft();
        input.attachment_paths.push(attachment.clone());
        input.reminder_at = Some("2026-09-07T09:00:00+08:00".into());
        let task = storage.repo.create(input).unwrap();
        let task = storage
            .repo
            .set_status(&task.id, TodoStatus::InProgress)
            .unwrap();
        // 待回复标记也要能跟着备份走：它是用户手动贴上去的，丢了就得重新标一遍。
        let task = storage.repo.set_waiting(&task.id, true).unwrap();
        let first_due = chrono::DateTime::parse_from_rfc3339("2026-09-07T09:00:01+08:00").unwrap();
        let reminder = storage
            .repo
            .claim_due_reminders(first_due)
            .unwrap()
            .remove(0);
        storage
            .repo
            .handle_reminder(
                &reminder.instance_id,
                crate::models::ReminderAction::Snooze,
                first_due,
            )
            .unwrap();
        let archive = tmp.path().join("backup.zip");
        export_backup(&storage, &archive).unwrap();
        storage.repo.delete(&task.id).unwrap();
        let new_task = storage.repo.create(draft()).unwrap();
        storage.repo.set_theme("dark").unwrap();
        let prepared = prepare_backup(&archive).unwrap();
        assert_eq!(prepared.task_count(), 1);
        assert_eq!(prepared.attachment_count(), 1);
        let safety = import_backup(&mut storage, prepared).unwrap();
        drop(storage);
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let current = storage.repo.list().unwrap();
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].id, task.id);
        assert_eq!(current[0].status, TodoStatus::InProgress);
        assert_eq!(current[0].reminder_at, task.reminder_at);
        assert_eq!(current[0].waiting_at, task.waiting_at);
        assert_eq!(
            current[0].reminder_next_at.as_deref(),
            Some("2026-09-07T09:10:01+08:00")
        );
        let expected_updated = chrono::DateTime::parse_from_rfc3339(&task.updated_at).unwrap();
        let actual_updated = chrono::DateTime::parse_from_rfc3339(&current[0].updated_at).unwrap();
        assert_eq!(
            actual_updated.timestamp_millis(),
            expected_updated.timestamp_millis()
        );
        assert_eq!(storage.repo.theme().unwrap(), "dark");
        assert_ne!(current[0].attachment_paths[0], attachment);
        assert_eq!(
            storage
                .attachment_store()
                .unwrap()
                .read_png(&current[0].attachment_paths[0])
                .unwrap(),
            png
        );
        assert!(storage
            .attachment_store()
            .unwrap()
            .path_for(&attachment)
            .is_ok());
        let reminder_time =
            chrono::DateTime::parse_from_rfc3339("2026-09-07T09:10:02+08:00").unwrap();
        assert_eq!(
            storage
                .repo
                .claim_due_reminders(reminder_time)
                .unwrap()
                .len(),
            1
        );
        let old = prepare_backup(&safety).unwrap();
        assert_eq!(
            old.records
                .iter()
                .find(|r| r.deleted_at.is_none())
                .unwrap()
                .task
                .id,
            new_task.id
        );
    }

    #[test]
    fn export_never_overwrites_an_existing_file_or_includes_secrets() {
        let tmp = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        std::fs::create_dir(storage.profile_directory.join("secrets")).unwrap();
        std::fs::write(
            storage.profile_directory.join("secrets/key"),
            b"dummy-secret",
        )
        .unwrap();
        let archive = tmp.path().join("backup.zip");
        export_backup(&storage, &archive).unwrap();
        let before = std::fs::read(&archive).unwrap();
        assert!(export_backup(&storage, &archive).is_err());
        assert_eq!(std::fs::read(&archive).unwrap(), before);
        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
        assert_eq!(zip.len(), 4);
        assert_eq!(zip.by_index(0).unwrap().name(), "tasks.json");
    }

    #[test]
    fn new_backup_keeps_the_legacy_core_task_shape_readable() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct LegacyTask {
            id: String,
            customer_name: String,
            title: String,
            note: String,
            status: TodoStatus,
            received_at: String,
            due_at: Option<String>,
            urgent_at: Option<String>,
            completed_at: Option<String>,
            attachment_paths: Vec<String>,
            updated_at: String,
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct LegacyRecord {
            task: LegacyTask,
            created_at: String,
            deleted_at: Option<String>,
            version: i64,
        }
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct LegacyManifest {
            format: String,
            version: u32,
            tasks: Vec<LegacyRecord>,
        }

        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let mut input = draft();
        input.title = "旧版仍能读取的核心任务".into();
        input.reminder_at = Some("2030-01-01T09:00:00+08:00".into());
        let created = storage.repo.create(input).unwrap();
        let archive = tmp.path().join("compat.zip");
        export_backup(&storage, &archive).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
        let mut bytes = Vec::new();
        zip.by_name("tasks.json")
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        assert!(serde_json::from_slice::<LegacyManifest>(&bytes).is_err(), "旧清单解析器应拒绝带流转定义的新包");
        let mut core:serde_json::Value=serde_json::from_slice(&bytes).unwrap();
        core.as_object_mut().unwrap().remove("workflow");
        let legacy: LegacyManifest = serde_json::from_value(core).unwrap();

        assert_eq!(legacy.format, "pometodo-backup");
        assert_eq!(legacy.version, 7);
        assert_eq!(legacy.tasks.len(), 1);
        let record = &legacy.tasks[0];
        assert_eq!(record.task.id, created.id);
        assert_eq!(record.task.customer_name, "虚构客户");
        assert_eq!(record.task.title, "旧版仍能读取的核心任务");
        assert_eq!(record.task.note, "无真实数据");
        assert_eq!(record.task.status, TodoStatus::Pending);
        assert!(!record.task.received_at.is_empty());
        assert!(record.task.due_at.is_none());
        assert!(record.task.urgent_at.is_none());
        assert!(record.task.completed_at.is_none());
        assert!(record.task.attachment_paths.is_empty());
        assert!(!record.task.updated_at.is_empty());
        assert!(!record.created_at.is_empty());
        assert!(record.deleted_at.is_none());
        assert!(record.version >= 1);
    }

    #[test]
    fn export_writes_timestamps_in_local_timezone_without_changing_the_instant() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let mut input = draft();
        input.due_at = Some("2026-09-08T16:00:00.000Z".into());
        let task = storage.repo.create(input).unwrap();
        let archive = tmp.path().join("backup.zip");
        export_backup(&storage, &archive).unwrap();

        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
        let mut json = String::new();
        zip.by_name("tasks.json")
            .unwrap()
            .read_to_string(&mut json)
            .unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&json).unwrap();
        let exported = manifest["tasks"][0]["task"]["receivedAt"].as_str().unwrap();
        let exported_due = manifest["tasks"][0]["task"]["dueAt"].as_str().unwrap();
        let original = chrono::DateTime::parse_from_rfc3339(&task.received_at).unwrap();
        let actual = chrono::DateTime::parse_from_rfc3339(exported).unwrap();
        let original_due =
            chrono::DateTime::parse_from_rfc3339(task.due_at.as_ref().unwrap()).unwrap();
        let actual_due = chrono::DateTime::parse_from_rfc3339(exported_due).unwrap();

        assert_eq!(actual.timestamp_millis(), original.timestamp_millis());
        assert_eq!(
            actual_due.timestamp_millis(),
            original_due.timestamp_millis()
        );
        assert_eq!(
            actual.offset().local_minus_utc(),
            chrono::Local::now().offset().local_minus_utc()
        );
        assert_eq!(
            actual_due.offset().local_minus_utc(),
            chrono::Local::now().offset().local_minus_utc()
        );

        let exported_created = manifest["tasks"][0]["createdAt"].as_str().unwrap();
        let exported_updated = manifest["tasks"][0]["task"]["updatedAt"].as_str().unwrap();
        for value in [exported_created, exported_updated] {
            let parsed = chrono::DateTime::parse_from_rfc3339(value).unwrap();
            assert_eq!(
                parsed.offset().local_minus_utc(),
                chrono::Local::now().offset().local_minus_utc()
            );
        }
    }

    #[test]
    fn export_localizes_optional_task_and_deleted_timestamps() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let urgent = storage.repo.create(draft()).unwrap();
        storage.repo.set_urgent(&urgent.id, true).unwrap();
        let completed = storage.repo.create(draft()).unwrap();
        storage
            .repo
            .set_status(&completed.id, TodoStatus::Completed)
            .unwrap();
        let deleted = storage.repo.create(draft()).unwrap();
        storage.repo.delete(&deleted.id).unwrap();

        let records = storage.repo.backup_records().unwrap();
        let local_offset = chrono::Local::now().offset().local_minus_utc();
        for record in records {
            let localized = localize_backup_record(record).unwrap();
            for value in [
                Some(&localized.created_at),
                Some(&localized.task.updated_at),
                localized.task.urgent_at.as_ref(),
                localized.task.completed_at.as_ref(),
                localized.deleted_at.as_ref(),
            ]
            .into_iter()
            .flatten()
            {
                assert_eq!(
                    chrono::DateTime::parse_from_rfc3339(value)
                        .unwrap()
                        .offset()
                        .local_minus_utc(),
                    local_offset
                );
            }
        }
    }

    #[test]
    fn unknown_creation_roundtrips_through_export_prepare_and_import() {
        let tmp = tempfile::tempdir().unwrap();
        let mut source = LocalStorage::open(&tmp.path().join("source")).unwrap();
        let task = source.repo.create(draft()).unwrap();
        let mut sync = source.repo.get_for_sync(&task.id).unwrap().unwrap();
        sync.created_at = None;
        let mut destination = LocalStorage::open(&tmp.path().join("destination")).unwrap();
        destination.repo.upsert_from_sync(&sync).unwrap();
        let archive = tmp.path().join("unknown.zip");
        export_backup(&destination, &archive).unwrap();
        let prepared = prepare_backup(&archive).unwrap();
        import_backup(&mut source, prepared).unwrap();
        assert_eq!(source.repo.list().unwrap()[0].created_at, "");
        assert_eq!(
            source
                .repo
                .get_for_sync(&task.id)
                .unwrap()
                .unwrap()
                .created_at,
            None
        );
    }

    #[test]
    fn unsafe_zip_paths_and_incomplete_archives_are_rejected() {
        let tmp = tempfile::tempdir().unwrap();
        for (index, name) in [
            "../escape.txt",
            "screenshots/../../escape.png",
            "secrets/deepseek.key",
            "tasks.json",
        ]
        .iter()
        .enumerate()
        {
            let path = tmp.path().join(format!("invalid-{index}.zip"));
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"invalid data").unwrap();
            writer.finish().unwrap();
            assert!(prepare_backup(&path).is_err());
        }
        assert!(!tmp.path().join("escape.txt").exists());
    }

    #[test]
    fn backup_failure_does_not_replace_current_records() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let original = storage.repo.create(draft()).unwrap();
        let archive = tmp.path().join("backup.zip");
        export_backup(&storage, &archive).unwrap();
        let prepared = prepare_backup(&archive).unwrap();
        std::fs::write(storage.profile_directory.join("backups"), b"blocked folder").unwrap();
        assert!(import_backup(&mut storage, prepared).is_err());
        assert_eq!(storage.repo.list().unwrap()[0].id, original.id);
    }

    fn parsed(date: &str) -> DateTime<Local> {
        DateTime::parse_from_rfc3339(date)
            .unwrap()
            .with_timezone(&Local)
    }

    #[test]
    fn auto_backup_is_due_on_a_new_local_day_but_not_twice_a_day() {
        // 上次备份在昨天晚上 → 今天该备份。
        assert!(auto_backup_due(
            Some("2026-09-21T22:00:00+08:00"),
            parsed("2026-09-22T09:00:00+08:00"),
            AutoBackupFrequency::Daily
        ));
        // 今天凌晨已经备份过 → 同一天不再备份。
        assert!(!auto_backup_due(
            Some("2026-09-22T00:30:00+08:00"),
            parsed("2026-09-22T23:30:00+08:00"),
            AutoBackupFrequency::Daily
        ));
        // 从没备份过、或时间戳读不出（手改过设置）→ 都当成该备份。
        assert!(auto_backup_due(
            None,
            parsed("2026-09-22T09:00:00+08:00"),
            AutoBackupFrequency::Daily
        ));
        assert!(auto_backup_due(
            Some("昨天下午"),
            parsed("2026-09-22T09:00:00+08:00"),
            AutoBackupFrequency::Daily
        ));
    }

    #[test]
    fn auto_backup_weekly_waits_seven_complete_days_since_success() {
        let now = parsed("2026-10-11T12:00:00+08:00");
        for last in [
            "2026-10-11T11:00:00+08:00",
            "2026-10-05T12:00:00+08:00",
            "2026-10-04T12:00:01+08:00",
            "2026-10-12T12:00:00+08:00",
        ] {
            assert!(
                !auto_backup_due(Some(last), now, AutoBackupFrequency::Weekly),
                "提前触发：{last}"
            );
        }
        for last in [
            "2026-10-04T12:00:00+08:00",
            "2026-10-04T04:00:00Z",
            "2026-10-03T12:00:00+08:00",
            "无效日期",
        ] {
            assert!(
                auto_backup_due(Some(last), now, AutoBackupFrequency::Weekly),
                "未到期触发：{last}"
            );
        }
        assert!(auto_backup_due(None, now, AutoBackupFrequency::Weekly));
    }

    #[test]
    fn auto_backup_writes_a_restorable_package_into_the_data_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        storage.repo.create(draft()).unwrap();

        let file = auto_backup(&storage, parsed("2026-09-22T09:00:00+08:00")).unwrap();
        assert_eq!(
            file.parent().unwrap(),
            storage.profile_directory.join("backups").as_path()
        );
        assert!(file
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("auto-20260922-"));
        // 自动备份必须和用户手动导出的是同一种包，能直接拿去导入。
        assert_eq!(prepare_backup(&file).unwrap().task_count(), 1);
    }

    #[test]
    fn auto_backup_prune_keeps_the_newest_seven_and_never_touches_other_files() {
        let tmp = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let backups = storage.profile_directory.join("backups");
        fs::create_dir_all(&backups).unwrap();
        for day in 1..=9 {
            fs::write(
                backups.join(format!("auto-202609{day:02}-090000.zip")),
                b"package",
            )
            .unwrap();
        }
        // 导入前的安全副本和用户自己起的名字都不属于自动备份。
        fs::write(backups.join("before-import-keep.zip"), b"package").unwrap();
        fs::write(backups.join("我的导出.zip"), b"package").unwrap();

        assert_eq!(prune_auto_backups(&backups, 7).unwrap(), 2);
        assert!(backups.join("auto-20260909-090000.zip").exists());
        assert!(backups.join("auto-20260903-090000.zip").exists());
        assert!(!backups.join("auto-20260901-090000.zip").exists());
        assert!(!backups.join("auto-20260902-090000.zip").exists());
        assert!(backups.join("before-import-keep.zip").exists());
        assert!(backups.join("我的导出.zip").exists());
    }

    #[test]
    fn auto_backup_capacity_does_not_remove_the_three_newest_backups() {
        let tmp = tempfile::tempdir().unwrap();
        let backups = tmp.path();
        // 只调整临时文件长度模拟容量，不生成或读取真实附件。
        for day in 2..=4 {
            fs::File::create(backups.join(format!("auto-202610{day:02}-090000.zip")))
                .unwrap()
                .set_len(1024 * 1024 * 1024 / 3 + 1)
                .unwrap();
        }
        let oldest = backups.join("auto-20261001-090000.zip");
        fs::write(&oldest, b"older small backup").unwrap();
        let safety = backups.join("before-import-keep.zip");
        let exported = backups.join("我的导出.zip");
        fs::write(&safety, b"safety backup").unwrap();
        fs::write(&exported, b"manual export").unwrap();

        assert_eq!(prune_auto_backups(backups, 3).unwrap(), 1);
        assert!(!oldest.exists());
        assert!(backups.join("auto-20261002-090000.zip").exists());
        assert!(backups.join("auto-20261003-090000.zip").exists());
        assert!(backups.join("auto-20261004-090000.zip").exists());
        assert!(safety.exists());
        assert!(exported.exists());
    }

    #[test]
    fn auto_backup_capacity_does_not_remove_the_seven_newest_backups() {
        let tmp = tempfile::tempdir().unwrap();
        for day in 1..=8 {
            File::create(tmp.path().join(format!("auto-202610{day:02}-090000.zip")))
                .unwrap()
                .set_len(160 * 1024 * 1024)
                .unwrap();
        }
        assert_eq!(prune_auto_backups(tmp.path(), 7).unwrap(), 1);
        assert!(!tmp.path().join("auto-20261001-090000.zip").exists());
        for day in 2..=8 {
            assert!(tmp
                .path()
                .join(format!("auto-202610{day:02}-090000.zip"))
                .exists());
        }
    }

    #[test]
    fn auto_backup_success_prunes_to_the_selected_count_but_settings_changes_do_not() {
        for keep in 1..=10 {
            let tmp = tempfile::tempdir().unwrap();
            let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
            let backups = storage.backup_directory();
            fs::create_dir_all(&backups).unwrap();
            for day in 1..=12 {
                fs::write(
                    backups.join(format!("auto-202610{day:02}-090000.zip")),
                    b"old",
                )
                .unwrap();
            }
            storage
                .repo
                .update_settings(serde_json::json!({"autoBackupKeep": keep}))
                .unwrap();
            assert_eq!(fs::read_dir(&backups).unwrap().count(), 12);
            drop(storage);
            let storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
            assert_eq!(fs::read_dir(&backups).unwrap().count(), 12);
            let safety = backups.join("before-import-keep.zip");
            let exported = backups.join("我的导出.zip");
            fs::write(&safety, b"safety").unwrap();
            fs::write(&exported, b"manual").unwrap();
            let (created, _) =
                auto_backup_with_report(&storage, parsed("2026-10-13T09:00:00+08:00")).unwrap();
            assert!(created.exists());
            assert_eq!(prepare_backup(&created).unwrap().task_count(), 0);
            assert_eq!(fs::read_dir(&backups).unwrap().count(), keep + 2);
            assert!(!backups.join("auto-20261001-090000.zip").exists());
            assert!(safety.exists());
            assert!(exported.exists());
        }
    }

    #[test]
    fn auto_backup_failure_keeps_every_previous_backup() {
        let tmp = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
        let backups = storage.backup_directory();
        fs::create_dir_all(&backups).unwrap();
        for day in 1..=9 {
            fs::write(
                backups.join(format!("auto-202610{day:02}-090000.zip")),
                b"old",
            )
            .unwrap();
        }
        // 用附件元数据校验失败阻止导出，不读取这个虚构大文件。
        let id = storage
            .attachment_store()
            .unwrap()
            .save_file_with_meta(b"data", "超大.png")
            .unwrap();
        File::create(storage.attachment_store().unwrap().path_for(&id).unwrap())
            .unwrap()
            .set_len(MAX_ENTRY + 1)
            .unwrap();
        assert!(auto_backup_with_report(&storage, parsed("2026-10-10T09:00:00+08:00")).is_err());
        assert_eq!(fs::read_dir(&backups).unwrap().count(), 9);
        for day in 1..=9 {
            assert!(backups
                .join(format!("auto-202610{day:02}-090000.zip"))
                .exists());
        }
    }

    #[test]
    fn auto_backup_prune_rejects_invalid_counts_without_deleting_files() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join("auto-20261001-090000.zip");
        fs::write(&old, b"old").unwrap();
        for keep in [0, 11, usize::MAX] {
            assert!(prune_auto_backups(tmp.path(), keep).is_err());
            assert!(old.exists());
        }
    }
}
