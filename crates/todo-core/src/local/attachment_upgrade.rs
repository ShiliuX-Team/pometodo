use super::LocalStorage;
use crate::attachments::{named, AttachmentStore};
use rusqlite::{params, OptionalExtension};
use std::fs;

const KEY: &str = "attachment_names_v12_pending";
const PLANNED: &str = "attachment_names_v12_plan_started";
const COMPLETE: &str = "attachment_names_v12_complete";

fn set_guard(storage: &mut LocalStorage, token: Option<&str>) -> Result<(), String> {
    let tx = storage
        .repo
        .conn_mut()
        .transaction()
        .map_err(|e| e.to_string())?;
    if let Some(token) = token {
        tx.execute(
            "INSERT OR REPLACE INTO app_preferences(key,value) VALUES (?1,?2)",
            params![KEY, token],
        )
        .map_err(|e| e.to_string())?;
        let version: i64 = tx
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        tx.pragma_update(None, "user_version", version.max(12))
            .map_err(|e| e.to_string())?;
    } else {
        tx.execute("DELETE FROM app_preferences WHERE key=?1", [KEY])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM app_preferences WHERE key=?1", [PLANNED])
            .map_err(|e| e.to_string())?;
        let version: i64 = tx
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| e.to_string())?;
        tx.pragma_update(
            None,
            "user_version",
            if version > 12 { version } else { 11 },
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

pub(super) fn upgrade(storage: &mut LocalStorage, existed: bool) -> Result<(), String> {
    let version: i64 = storage
        .repo
        .conn()
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let pending: bool = storage
        .repo
        .conn()
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_preferences WHERE key=?1)",
            [KEY],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let complete = storage.repo.read_preference(COMPLETE)?.is_some();
    if !pending && (version == 12 || (version >= 13 && complete)) {
        storage.attachments =
            AttachmentStore::open_indexed(&storage.locations.screenshot_directory);
        return storage.attachment_store().map(|_| ());
    }
    // 主程序单实例、启动期尚未向 UI/同步暴露 storage；另以 SQLite 排他锁
    // 拦住已打开此库的写连接。版本门只拦之后启动的旧客户端，不替代锁。
    if let Err(error) = storage
        .repo
        .conn()
        .execute_batch("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;")
    {
        let _ = storage
            .repo
            .conn()
            .execute_batch("PRAGMA locking_mode=NORMAL;");
        return Err(format!("资料正在使用，附件升级未执行：{error}"));
    }
    let result = upgrade_locked(storage, existed);
    // WAL 下 EXCLUSIVE 不能只靠 locking_mode=NORMAL 释放，先退出 WAL。
    // SQLite 官方 pragma / wal 文档规定此顺序；随后恢复程序常用 WAL 模式。
    let unlock = storage
        .repo
        .conn()
        .execute_batch(
            "PRAGMA journal_mode=DELETE; PRAGMA locking_mode=NORMAL; PRAGMA journal_mode=WAL;",
        )
        .map_err(|e| format!("无法结束附件升级事务：{e}"));
    result.and(unlock)
}

fn upgrade_locked(storage: &mut LocalStorage, existed: bool) -> Result<(), String> {
    let version: i64 = storage
        .repo
        .conn()
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let pending: Option<String> = storage
        .repo
        .conn()
        .query_row(
            "SELECT value FROM app_preferences WHERE key=?1",
            [KEY],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let planned: Option<String> = storage
        .repo
        .conn()
        .query_row(
            "SELECT value FROM app_preferences WHERE key=?1",
            [PLANNED],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let root = storage.locations.screenshot_directory.clone();
    let legacy = AttachmentStore::open(&root)?;
    if let Some(token) = pending {
        uuid::Uuid::parse_str(&token).map_err(|_| "附件升级记录无效，原文件已保留")?;
        if version < 12 {
            return Err("附件升级版本记录不匹配，原文件已保留".into());
        }
        if planned.as_ref().is_some_and(|value| value != &token) {
            return Err("附件升级阶段记录不匹配，原文件已保留".into());
        }
        if root
            .join(named::INDEX)
            .try_exists()
            .map_err(|e| e.to_string())?
        {
            if named::phase(&legacy, &token)? {
                named::cleanup(&legacy)?;
                finish(storage)?;
                storage.attachments = AttachmentStore::open_indexed(&root);
                return storage.attachment_store().map(|_| ());
            }
            named::rollback(&legacy, &token)?;
        } else if planned.is_some() {
            return Err("附件升级计划索引缺失，已保留版本与全部文件；请恢复升级前完整副本".into());
        }
        // 计划尚未提交或还没开始复制，旧 UUID 文件始终保留。
        set_guard(storage, None)?;
    } else if version >= 12 && root.join(named::INDEX).is_file() {
        storage.attachments = AttachmentStore::open_indexed(&root);
        return storage.attachment_store().map(|_| ());
    }
    if root
        .join(named::INDEX)
        .try_exists()
        .map_err(|e| e.to_string())?
    {
        return Err("发现未匹配资料版本的附件索引，原文件已保留".into());
    }
    storage.attachments = Ok(legacy);
    let token = uuid::Uuid::new_v4().to_string();
    if existed
        || !storage.attachment_store()?.managed_files()?.is_empty()
        || !storage.attachment_store()?.backup_meta()?.is_empty()
    {
        // 两份升级前副本均成功，才允许修改资料版本或实际附件名称。
        fs::create_dir_all(storage.backup_directory())
            .map_err(|e| format!("无法建立附件升级备份：{e}"))?;
        crate::backup::export_backup(
            storage,
            &storage
                .backup_directory()
                .join(format!("pometodo-before-attachment-names-v12-{token}.zip")),
        )?;
        storage
            .repo
            .snapshot_to(&storage.locations.data_directory.join(format!(
                "pometodo-before-attachment-names-v12-{token}.sqlite"
            )))?;
        // ZIP 仅声明实际存在的文件；另存完整名称表，保留已缺失附件的名称。
        let metadata = storage.attachment_store()?.backup_meta()?;
        if !metadata.is_empty() {
            super::write_new(
                &storage
                    .locations
                    .data_directory
                    .join(format!("pometodo-before-attachment-names-v12-{token}.json")),
                &serde_json::to_vec(&metadata).map_err(|e| e.to_string())?,
            )?;
        }
    }
    set_guard(storage, Some(&token))?;
    let store = storage.attachment_store()?;
    let result = named::initialize(store, &token, true).and_then(|_| {
        // 初始化索引成功后、复制开始前持久化阶段；初始化窗口可安全回退。
        storage
            .repo
            .conn()
            .execute(
                "INSERT OR REPLACE INTO app_preferences VALUES (?1,?2)",
                params![PLANNED, token],
            )
            .map_err(|e| e.to_string())?;
        named::migrate(store, &token)
    });
    if let Err(error) = result {
        if root
            .join(named::INDEX)
            .try_exists()
            .map_err(|e| e.to_string())?
        {
            if named::phase(store, &token)? {
                return Err(format!(
                    "{error}；升级已提交，重启将继续安全清理，副本已保留"
                ));
            }
            named::rollback(store, &token).map_err(|e| format!("{error}；回退未完成：{e}"))?;
        }
        set_guard(storage, None)?;
        return Err(format!("{error}；已回退原附件布局，升级前副本已保留"));
    }
    finish(storage)?;
    storage.attachments = AttachmentStore::open_indexed(&root);
    storage.attachment_store().map(|_| ())
}

fn finish(storage: &mut LocalStorage) -> Result<(), String> {
    storage.repo.save_preferences(&[(COMPLETE, "1")])?;
    storage
        .repo
        .conn()
        .execute(
            "DELETE FROM app_preferences WHERE key IN (?1,?2)",
            params![KEY, PLANNED],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{local::Locations, store::TodoRepository};

    fn legacy() -> (tempfile::TempDir, LocalStorage, String) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let repo = TodoRepository::open_before_repeat(&root.join("pometodo.sqlite")).unwrap();
        let store = AttachmentStore::open(&root.join("attachments")).unwrap();
        let id = store
            .save_file_with_meta(b"original bytes", "合同.pdf")
            .unwrap();
        let storage = LocalStorage {
            profile_directory: root.clone(),
            locations: Locations {
                data_directory: root.clone(),
                screenshot_directory: root.join("attachments"),
                storage_root: None,
            },
            repo,
            attachments: Ok(store),
        };
        (temp, storage, id)
    }
    fn stage(storage: &mut LocalStorage) -> String {
        let token = uuid::Uuid::new_v4().to_string();
        set_guard(storage, Some(&token)).unwrap();
        storage
            .repo
            .conn()
            .execute(
                "INSERT INTO app_preferences VALUES (?1,?2)",
                params![PLANNED, token],
            )
            .unwrap();
        named::initialize(storage.attachment_store().unwrap(), &token, true).unwrap();
        token
    }
    fn version(storage: &LocalStorage) -> i64 {
        storage
            .repo
            .conn()
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn interrupted_copy_rolls_back_then_retries_without_losing_original_or_numbering() {
        let (temp, mut storage, id) = legacy();
        stage(&mut storage);
        let root = &storage.locations.screenshot_directory;
        fs::copy(root.join(&id), root.join("合同.pdf")).unwrap();
        let conn = rusqlite::Connection::open(root.join(named::INDEX)).unwrap();
        conn.execute("UPDATE files SET ready=1", []).unwrap();
        drop(conn);
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert_eq!(version(&reopened), 14);
        let store = reopened.attachment_store().unwrap();
        assert_eq!(store.read_bytes(&id).unwrap(), b"original bytes");
        assert_eq!(
            store.path_for(&id).unwrap().file_name().unwrap(),
            "合同.pdf"
        );
        assert!(!reopened
            .locations
            .screenshot_directory
            .join("合同 (2).pdf")
            .exists());
    }
    #[test]
    fn conflicting_interrupted_copy_preserves_both_and_pending_journal() {
        let (temp, mut storage, id) = legacy();
        stage(&mut storage);
        let root = storage.locations.screenshot_directory.clone();
        fs::write(root.join("合同.pdf"), b"another writer").unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 12);
        assert_eq!(fs::read(root.join(id)).unwrap(), b"original bytes");
        assert_eq!(fs::read(root.join("合同.pdf")).unwrap(), b"another writer");
        assert!(root.join(named::INDEX).is_file());
    }
    #[test]
    fn unconfirmed_same_content_target_is_preserved_instead_of_assumed_owned() {
        let (temp, mut storage, id) = legacy();
        stage(&mut storage);
        let root = storage.locations.screenshot_directory.clone();
        let external = temp.path().join("external.pdf");
        fs::copy(root.join(&id), &external).unwrap();
        fs::hard_link(&external, root.join("合同.pdf")).unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 12);
        assert_eq!(fs::read(root.join(&id)).unwrap(), b"original bytes");
        assert_eq!(fs::read(root.join("合同.pdf")).unwrap(), b"original bytes");
        assert!(root.join(named::INDEX).exists());
        fs::write(&external, b"same external file identity").unwrap();
        assert_eq!(
            fs::read(root.join("合同.pdf")).unwrap(),
            b"same external file identity"
        );
    }
    #[test]
    fn committed_migration_finishes_cleanup_on_restart() {
        let (temp, mut storage, id) = legacy();
        stage(&mut storage);
        let root = storage.locations.screenshot_directory.clone();
        fs::copy(root.join(&id), root.join("合同.pdf")).unwrap();
        let conn = rusqlite::Connection::open(root.join(named::INDEX)).unwrap();
        conn.execute_batch("UPDATE files SET ready=1; UPDATE layout SET committed=1;")
            .unwrap();
        drop(conn);
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert_eq!(
            reopened
                .attachment_store()
                .unwrap()
                .read_bytes(&id)
                .unwrap(),
            b"original bytes"
        );
        assert!(!root.join(id).exists());
        assert!(reopened.repo.read_preference(KEY).unwrap().is_none());
    }
    #[test]
    fn version_guard_without_plan_recovers_before_any_file_was_copied() {
        let (temp, mut storage, id) = legacy();
        set_guard(&mut storage, Some(&uuid::Uuid::new_v4().to_string())).unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert_eq!(
            reopened
                .attachment_store()
                .unwrap()
                .read_bytes(&id)
                .unwrap(),
            b"original bytes"
        );
    }
    #[test]
    fn initialized_plan_before_stage_marker_recovers_without_locking_old_attachments() {
        let (temp, mut storage, id) = legacy();
        let token = uuid::Uuid::new_v4().to_string();
        set_guard(&mut storage, Some(&token)).unwrap();
        named::initialize(storage.attachment_store().unwrap(), &token, true).unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert_eq!(
            reopened
                .attachment_store()
                .unwrap()
                .read_bytes(&id)
                .unwrap(),
            b"original bytes"
        );
        assert_eq!(version(&reopened), 14);
    }
    #[test]
    fn missing_committed_index_never_falls_back_to_uuid_layout() {
        let (temp, storage, id) = legacy();
        drop(storage);
        let storage = LocalStorage::open(temp.path()).unwrap();
        let root = storage.locations.screenshot_directory.clone();
        drop(storage);
        fs::remove_file(root.join(named::INDEX)).unwrap();
        fs::write(root.join(&id), b"wrong fallback bytes").unwrap();
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 14);
        assert_eq!(fs::read(root.join("合同.pdf")).unwrap(), b"original bytes");
    }
    #[test]
    fn pending_committed_migration_with_missing_index_cannot_reinterpret_named_files_as_empty() {
        let (temp, mut storage, id) = legacy();
        let token = stage(&mut storage);
        named::migrate(storage.attachment_store().unwrap(), &token).unwrap();
        let root = storage.locations.screenshot_directory.clone();
        assert!(!root.join(id).exists());
        fs::remove_file(root.join(named::INDEX)).unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 12);
        assert!(reopened.repo.read_preference(KEY).unwrap().is_some());
        assert!(reopened.repo.read_preference(PLANNED).unwrap().is_some());
        assert_eq!(fs::read(root.join("合同.pdf")).unwrap(), b"original bytes");
        assert!(!root.join(named::INDEX).exists());
    }
    #[test]
    fn failed_backup_keeps_legacy_files_and_version_unchanged() {
        let (temp, storage, id) = legacy();
        fs::write(storage.backup_directory(), b"blocked directory").unwrap();
        drop(storage);
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 11);
        assert_eq!(
            fs::read(reopened.locations.screenshot_directory.join(id)).unwrap(),
            b"original bytes"
        );
        assert!(!reopened
            .locations
            .screenshot_directory
            .join(named::INDEX)
            .exists());
    }
    #[test]
    fn concurrent_writer_blocks_upgrade_before_backups_or_changes() {
        let (temp, storage, id) = legacy();
        drop(storage);
        let conn = rusqlite::Connection::open(temp.path().join("pometodo.sqlite")).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE;").unwrap();
        let reopened = LocalStorage::open(temp.path()).unwrap();
        assert!(reopened.attachment_store().is_err());
        assert_eq!(version(&reopened), 11);
        assert!(temp.path().join("attachments").join(id).is_file());
        conn.execute_batch("ROLLBACK;").unwrap();
        drop(conn);
        reopened
            .repo
            .conn()
            .execute_batch("BEGIN IMMEDIATE; ROLLBACK;")
            .unwrap();
    }
}
