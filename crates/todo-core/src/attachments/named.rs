//! 关键定位索引。使用 SQLite 原子事务，不把缺失索引猜成旧布局。
//! 所有连接在操作返回前关闭，DELETE journal 随应用存储锁内的目录复制一起移动。
use super::{names, AttachmentMeta, AttachmentStore, MAX_ATTACHMENT_BYTES};
use rusqlite::{params, Connection, OpenFlags};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::PathBuf,
};

pub(crate) const INDEX: &str = ".pometodo-attachments.sqlite";
const FORMAT: i64 = 1;
fn error(e: impl std::fmt::Display) -> String {
    format!("附件索引操作失败，文件已保留：{e}")
}

#[derive(Debug)]
struct Entry {
    id: String,
    file: String,
    name: String,
    size: u64,
    ready: bool,
    legacy: Option<String>,
}

fn connection(store: &AttachmentStore) -> Result<Connection, String> {
    let path = store
        .managed_file_path(INDEX)
        .map_err(|_| "附件索引缺失或已移动，请恢复完整资料；不会按编号猜测附件".to_string())?;
    let conn =
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(error)?;
    conn.busy_timeout(std::time::Duration::from_secs(3))
        .map_err(error)?;
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(error)?;
    if version != FORMAT {
        return Err("附件索引版本无效或来自较新软件，原文件已保留".into());
    }
    let journal: String = conn
        .pragma_query_value(None, "journal_mode", |r| r.get(0))
        .map_err(error)?;
    if journal != "delete" {
        return Err("附件索引日志模式异常，原文件已保留".into());
    }
    conn.execute_batch("PRAGMA synchronous=FULL;")
        .map_err(error)?;
    Ok(conn)
}

fn entries(conn: &Connection) -> Result<Vec<Entry>, String> {
    let mut stmt = conn
        .prepare("SELECT id,file,name,size,ready,legacy FROM files ORDER BY id")
        .map_err(error)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Entry {
                id: r.get(0)?,
                file: r.get(1)?,
                name: r.get(2)?,
                size: r.get(3)?,
                ready: r.get(4)?,
                legacy: r.get(5)?,
            })
        })
        .map_err(error)?;
    let mut result = Vec::new();
    let mut used = BTreeSet::new();
    for row in rows {
        let row = row.map_err(error)?;
        super::validate_backup_name(&row.id, &row.name)?;
        if !names::portable_file_name(&row.file)
            || super::validate_backup_name(&row.id, &row.file).is_err()
            || row.size == 0
            || row.size > MAX_ATTACHMENT_BYTES
            || !used.insert(row.file.to_lowercase())
            || system_name(&row.file)
            || row.legacy.as_ref().is_some_and(|id| id != &row.id)
        {
            return Err("附件索引包含无效名称或重复路径，原文件已保留".into());
        }
        result.push(row);
    }
    Ok(result)
}

fn system_name(name: &str) -> bool {
    let n = name.to_lowercase();
    n.starts_with(".pometodo-") || n == "attachment-names.json"
}
fn occupied(store: &AttachmentStore) -> Result<BTreeSet<String>, String> {
    fs::read_dir(&store.root)
        .map_err(error)?
        .map(|e| {
            e.map(|e| e.file_name().to_string_lossy().to_lowercase())
                .map_err(error)
        })
        .collect()
}

pub(crate) fn initialize(store: &AttachmentStore, token: &str, plan: bool) -> Result<(), String> {
    // 在创建索引前读取并验证旧展示表；失败不会留下半个索引。
    let old: BTreeMap<_, _> = store.managed_files()?.into_iter().collect();
    let meta = store.backup_meta()?;
    let ids: BTreeSet<_> = old.keys().chain(meta.keys()).cloned().collect();
    let mut used = occupied(store)?;
    let bases: Vec<_> = ids
        .iter()
        .map(|id| names::file_name(meta.get(id).map(|m| m.name.as_str()).unwrap_or(id), id))
        .collect();
    let reserved: BTreeSet<_> = bases.iter().map(|n| n.to_lowercase()).collect();
    let temp = tempfile::NamedTempFile::new_in(&store.root).map_err(error)?;
    let mut conn = Connection::open(temp.path()).map_err(error)?;
    conn.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;")
        .map_err(error)?;
    let tx = conn.transaction().map_err(error)?;
    tx.execute_batch("CREATE TABLE layout(token TEXT NOT NULL, committed INTEGER NOT NULL CHECK(committed IN (0,1))); CREATE TABLE files(id TEXT PRIMARY KEY, file TEXT NOT NULL UNIQUE, name TEXT NOT NULL, size INTEGER NOT NULL, ready INTEGER NOT NULL CHECK(ready IN (0,1)), legacy TEXT); PRAGMA user_version=1;").map_err(error)?;
    tx.execute("INSERT INTO layout VALUES (?1,?2)", params![token, !plan])
        .map_err(error)?;
    for (id, base) in ids.iter().zip(bases) {
        // 没有历史原名的截图保留已有编号，不伪造原名。
        let base = if system_name(&base) {
            format!("_{base}")
        } else {
            base
        };
        let file = if base == *id && old.contains_key(id) {
            id.clone()
        } else {
            names::choose_name(&base, id, &mut used, &reserved)
        };
        let name = meta.get(id).map(|m| m.name.as_str()).unwrap_or(id);
        super::validate_backup_name(id, name)?;
        let size = if let Some(path) = old.get(id) {
            fs::metadata(path).map_err(error)?.len()
        } else {
            meta[id].size
        };
        if size == 0 || size > MAX_ATTACHMENT_BYTES {
            return Err("旧附件为空或超过64MB，升级已停止".into());
        }
        let source = old.get(id).map(|_| id);
        tx.execute(
            "INSERT INTO files VALUES (?1,?2,?3,?4,?5,?6)",
            params![
                id,
                file,
                name,
                size,
                file == *id || source.is_none(),
                source
            ],
        )
        .map_err(error)?;
    }
    tx.commit().map_err(error)?;
    drop(conn);
    temp.as_file().sync_all().map_err(error)?;
    temp.persist_noclobber(store.root.join(INDEX))
        .map_err(error)?;
    Ok(())
}

pub(crate) fn phase(store: &AttachmentStore, token: &str) -> Result<bool, String> {
    let conn = connection(store)?;
    let (found, committed): (String, bool) = conn
        .query_row("SELECT token,committed FROM layout", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(error)?;
    if found != token {
        return Err("附件迁移记录不匹配，原文件已保留".into());
    }
    entries(&conn)?;
    Ok(committed)
}

fn bytes(store: &AttachmentStore, name: &str) -> Result<Vec<u8>, String> {
    let path = store.managed_file_path(name)?;
    let mut result = Vec::new();
    fs::File::open(path)
        .map_err(error)?
        .take(MAX_ATTACHMENT_BYTES + 1)
        .read_to_end(&mut result)
        .map_err(error)?;
    if result.is_empty() || result.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Err("附件为空或过大，文件已保留".into());
    }
    Ok(result)
}
fn same(store: &AttachmentStore, a: &str, b: &str) -> Result<(), String> {
    if bytes(store, a)? != bytes(store, b)? {
        return Err("附件复制校验不一致，所有文件已保留".into());
    }
    Ok(())
}
fn write_new(store: &AttachmentStore, name: &str, data: &[u8]) -> Result<(), String> {
    if !names::portable_file_name(name) || system_name(name) {
        return Err("无效附件文件名".into());
    }
    if store.root.canonicalize().ok().as_ref() != Some(&store.root) {
        return Err("附件目录已移动，保存已停止".into());
    }
    let mut temp = tempfile::NamedTempFile::new_in(&store.root).map_err(error)?;
    temp.write_all(data)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(error)?;
    if store.root.canonicalize().ok().as_ref() != Some(&store.root) {
        return Err("附件目录已移动，保存已停止".into());
    }
    temp.persist_noclobber(store.root.join(name))
        .map_err(error)?;
    Ok(())
}

pub(crate) fn migrate(store: &AttachmentStore, token: &str) -> Result<(), String> {
    if phase(store, token)? {
        return cleanup(store);
    }
    let mut conn = connection(store)?;
    for row in entries(&conn)? {
        if !row.ready {
            write_new(store, &row.file, &bytes(store, &row.id)?)?;
            same(store, &row.id, &row.file)?;
            conn.execute("UPDATE files SET ready=1 WHERE id=?1", [&row.id])
                .map_err(error)?;
        }
    }
    // 所有内容核对后，一次事务提交“本次迁移已完成”。
    for row in entries(&conn)?.into_iter().filter(|r| r.legacy.is_some()) {
        same(store, &row.id, &row.file)?;
    }
    let tx = conn.transaction().map_err(error)?;
    tx.execute("UPDATE layout SET committed=1 WHERE token=?1", [token])
        .map_err(error)?;
    tx.commit().map_err(error)?;
    drop(conn);
    cleanup(store)
}

pub(crate) fn cleanup(store: &AttachmentStore) -> Result<(), String> {
    let conn = connection(store)?;
    for row in entries(&conn)? {
        if let Some(old) = &row.legacy {
            if old != &row.file && store.root.join(old).try_exists().map_err(error)? {
                same(store, old, &row.file)?;
                fs::remove_file(store.managed_file_path(old)?).map_err(error)?;
            }
            conn.execute("UPDATE files SET legacy=NULL WHERE id=?1", [&row.id])
                .map_err(error)?;
        }
    }
    Ok(())
}

pub(crate) fn rollback(store: &AttachmentStore, token: &str) -> Result<(), String> {
    if phase(store, token)? {
        return Err("附件升级已提交，请使用升级前完整副本回退".into());
    }
    let conn = connection(store)?;
    let rows = entries(&conn)?;
    // 先完整检查，再清理；绝不依据名称删除一个内容不符的外部文件。
    for row in rows.iter().filter(|r| r.legacy.is_some()) {
        store.managed_file_path(&row.id)?;
        if row.file != row.id && store.root.join(&row.file).try_exists().map_err(error)? {
            if !row.ready {
                return Err("目标文件的创建尚未确认，不能判定归属；已保留原件、目标及升级记录，请恢复升级前备份".into());
            }
            same(store, &row.id, &row.file)?;
        }
    }
    drop(conn);
    for row in rows.into_iter().filter(|r| r.legacy.is_some() && r.ready) {
        if row.file != row.id && store.root.join(&row.file).try_exists().map_err(error)? {
            fs::remove_file(store.managed_file_path(&row.file)?).map_err(error)?;
        }
    }
    fs::remove_file(store.managed_file_path(INDEX)?).map_err(error)
}

pub(crate) fn check(store: &AttachmentStore) -> Result<(), String> {
    let conn = connection(store)?;
    let ok: String = conn
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .map_err(error)?;
    let committed: bool = conn
        .query_row("SELECT committed FROM layout", [], |r| r.get(0))
        .map_err(error)?;
    if ok != "ok" || !committed {
        return Err("附件索引损坏或升级未完成，原文件已保留".into());
    }
    // pending 只可能是尚未向任务返回编号的导入。崩溃后保留完整文件，清理无文件的预留。
    for row in entries(&conn)? {
        if !row.ready {
            if store.root.join(&row.file).try_exists().map_err(error)? {
                let path = store.managed_file_path(&row.file)?;
                if fs::metadata(path).map_err(error)?.len() != row.size {
                    return Err("未完成附件大小异常，文件已保留".into());
                }
                conn.execute("UPDATE files SET ready=1 WHERE id=?1", [row.id])
                    .map_err(error)?;
            } else {
                conn.execute("DELETE FROM files WHERE id=?1", [row.id])
                    .map_err(error)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn save(store: &AttachmentStore, data: &[u8], name: &str) -> Result<String, String> {
    let ext = super::safe_extension(name);
    let id = format!(
        "{}{}",
        uuid::Uuid::new_v4(),
        if ext.is_empty() {
            String::new()
        } else {
            format!(".{ext}")
        }
    );
    save_with_id(store, data, name, &id)
}
pub(crate) fn save_with_id(
    store: &AttachmentStore,
    data: &[u8],
    name: &str,
    id: &str,
) -> Result<String, String> {
    if data.is_empty() || data.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Err("附件为空或超过64MB".into());
    }
    super::validate_backup_name(&id, name)?;
    let mut conn = connection(store)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(error)?;
    let mut used = occupied(store)?;
    for row in entries(&tx)? {
        used.insert(row.file.to_lowercase());
    }
    let mut base = names::file_name(name, &id);
    if system_name(&base) {
        base = format!("_{base}");
    }
    let file = names::choose_name(&base, &id, &mut used, &BTreeSet::new());
    tx.execute(
        "INSERT INTO files VALUES (?1,?2,?3,?4,0,NULL)",
        params![id, file, name, data.len() as u64],
    )
    .map_err(error)?;
    tx.commit().map_err(error)?;
    if let Err(e) = write_new(store, &file, data) {
        // persist_noclobber 失败时目标可能属于别人，不能删除。
        conn.execute("DELETE FROM files WHERE id=?1", [&id])
            .map_err(error)?;
        return Err(e);
    }
    if let Err(e) = conn.execute("UPDATE files SET ready=1 WHERE id=?1", [&id]) {
        let message = error(e);
        if bytes(store, &file).ok().as_deref() != Some(data) {
            return Err(format!(
                "{message}；本次文件内容已变化，保留文件及待处理记录"
            ));
        }
        fs::remove_file(store.managed_file_path(&file)?)
            .map_err(|e| format!("{message}；本次文件未能清理：{e}"))?;
        conn.execute("DELETE FROM files WHERE id=?1", [&id])
            .map_err(error)?;
        return Err(message);
    }
    Ok(id.into())
}

pub(crate) fn path_for(store: &AttachmentStore, id: &str) -> Result<PathBuf, String> {
    let conn = connection(store)?;
    let row = entries(&conn)?
        .into_iter()
        .find(|r| r.id == id && r.ready)
        .ok_or("附件不存在或尚未保存完整")?;
    store.managed_file_path(&row.file)
}
pub(crate) fn metadata(
    store: &AttachmentStore,
) -> Result<BTreeMap<String, AttachmentMeta>, String> {
    Ok(entries(&connection(store)?)?
        .into_iter()
        .filter(|r| r.ready)
        .map(|r| {
            (
                r.id,
                AttachmentMeta {
                    name: r.name,
                    size: r.size,
                },
            )
        })
        .collect())
}
pub(crate) fn managed_files(store: &AttachmentStore) -> Result<Vec<(String, PathBuf)>, String> {
    let mut result = Vec::new();
    for row in entries(&connection(store)?)?
        .into_iter()
        .filter(|r| r.ready)
    {
        if store.root.join(&row.file).try_exists().map_err(error)? {
            result.push((row.id, store.managed_file_path(&row.file)?));
        }
    }
    Ok(result)
}
pub(crate) fn physical_files(store: &AttachmentStore) -> Result<Vec<(String, PathBuf)>, String> {
    // 每次调用的连接均已关闭，日志模式强制 DELETE。调用方持应用存储锁。
    check(store)?;
    let mut result = Vec::new();
    for (_, path) in managed_files(store)? {
        result.push((
            path.file_name()
                .unwrap()
                .to_str()
                .ok_or("无效附件名")?
                .to_string(),
            path,
        ));
    }
    result.push((INDEX.into(), store.managed_file_path(INDEX)?));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn store(temp: &tempfile::TempDir) -> AttachmentStore {
        let legacy = AttachmentStore::open(temp.path()).unwrap();
        initialize(&legacy, &uuid::Uuid::new_v4().to_string(), false).unwrap();
        AttachmentStore::open_indexed(temp.path()).unwrap()
    }
    #[test]
    fn failed_index_commit_removes_only_the_new_file_and_preserves_previous_files() {
        let temp = tempfile::tempdir().unwrap();
        let store = store(&temp);
        let old = store.save_file_with_meta(b"old", "文件.pdf").unwrap();
        connection(&store).unwrap().execute_batch("CREATE TRIGGER fail_ready BEFORE UPDATE ON files BEGIN SELECT RAISE(ABORT,'synthetic index failure'); END;").unwrap();
        assert!(store.save_file_with_meta(b"new", "文件.pdf").is_err());
        assert_eq!(store.read_bytes(&old).unwrap(), b"old");
        assert!(!temp.path().join("文件 (2).pdf").exists());
        assert_eq!(entries(&connection(&store).unwrap()).unwrap().len(), 1);
    }
    #[test]
    fn interrupted_new_file_is_recovered_and_empty_reservation_is_removed() {
        let temp = tempfile::tempdir().unwrap();
        let store = store(&temp);
        let complete = format!("{}.pdf", uuid::Uuid::new_v4());
        let empty = format!("{}.pdf", uuid::Uuid::new_v4());
        let conn = connection(&store).unwrap();
        conn.execute(
            "INSERT INTO files VALUES (?1,'已写入.pdf','原名.pdf',4,0,NULL)",
            [&complete],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO files VALUES (?1,'未写入.pdf','未写入.pdf',4,0,NULL)",
            [&empty],
        )
        .unwrap();
        fs::write(temp.path().join("已写入.pdf"), b"data").unwrap();
        drop(conn);
        drop(store);
        let reopened = AttachmentStore::open_indexed(temp.path()).unwrap();
        assert_eq!(reopened.read_bytes(&complete).unwrap(), b"data");
        assert!(!reopened.metadata().unwrap().contains_key(&empty));
    }
}
