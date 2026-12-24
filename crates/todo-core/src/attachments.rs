use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
pub(crate) mod named;
pub(crate) mod names;

/// 内部编号、完整原名和磁盘名称分别保存；编号不随显示名称变化。
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct AttachmentMeta {
    pub name: String,
    pub size: u64,
}

pub struct AttachmentStore {
    root: PathBuf,
    indexed: bool,
}
const MAX_PNG_BYTES: u64 = 32 * 1024 * 1024;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
/// 任意格式附件的上限：PDF、表格、压缩包都可能比截图大。
const MAX_ATTACHMENT_BYTES: u64 = 64 * 1024 * 1024;

/// 从原始文件名里取出可安全落盘的扩展名。
/// 只保留字母数字、长度 1..=10；其余（含路径分隔符、点号）一律丢弃，宁可不带后缀。
fn safe_extension(original_name: &str) -> String {
    let ext = Path::new(original_name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext.is_empty() || ext.len() > 10 || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        String::new()
    } else {
        ext
    }
}

/// 附件标识的形状：`<uuid>` 或 `<uuid>.<安全扩展名>`。路径穿越在这里就被挡掉。
pub(crate) fn ensure_valid_attachment_id(id: &str) -> Result<(), String> {
    if id.contains(['/', '\\', ':']) {
        return Err("无效的附件标识".into());
    }
    let (stem, ext) = match id.split_once('.') {
        Some((stem, ext)) => (stem, ext),
        None => (id, ""),
    };
    if uuid::Uuid::parse_str(stem).is_err() {
        return Err("无效的附件标识".into());
    }
    if !ext.is_empty() && (ext.len() > 10 || !ext.chars().all(|c| c.is_ascii_alphanumeric())) {
        return Err("无效的附件标识".into());
    }
    Ok(())
}

/// 原名只用于展示；其文件类型必须与实际托管文件一致，防止可执行文件伪装成文档。
pub(crate) fn validate_backup_name(id: &str, name: &str) -> Result<(), String> {
    ensure_valid_attachment_id(id)?;
    if name.len() > 4096 || name.contains('\0') || safe_extension(id) != safe_extension(name) {
        return Err("附件原名与实际文件类型不一致或无效".into());
    }
    Ok(())
}

impl AttachmentStore {
    pub fn open(root: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(root).map_err(|error| format!("无法创建截图目录：{error}"))?;
        let root = root
            .canonicalize()
            .map_err(|error| format!("无法打开截图目录：{error}"))?;
        Ok(Self {
            root,
            indexed: false,
        })
    }

    pub(crate) fn open_indexed(root: &Path) -> Result<Self, String> {
        let mut store = Self::open(root)?;
        store.indexed = true;
        named::check(&store)?;
        Ok(store)
    }

    pub fn save_png(&self, bytes: &[u8]) -> Result<String, String> {
        if !bytes.starts_with(PNG_SIGNATURE) || bytes.len() as u64 > MAX_PNG_BYTES {
            return Err("截图格式无效或超过 32 MB，请缩小后重试".into());
        }
        if self.indexed {
            let id = format!("{}.png", uuid::Uuid::new_v4());
            return named::save_with_id(self, bytes, &id, &id);
        }
        let id = format!("{}.png", uuid::Uuid::new_v4());
        let target = self.root.join(&id);
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|error| format!("保存截图失败：{error}"))?;
        if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
            drop(file);
            // target 由本方法在已核实的托管目录中创建，只清理该未完成文件。
            let _ = std::fs::remove_file(&target);
            return Err(format!("保存截图失败：{error}"));
        }
        Ok(id)
    }

    /// 文件图片会转成 PNG：保留可辨识的原始主名，扩展名必须如实写 PNG。
    pub fn save_png_named(&self, bytes: &[u8], name: Option<&str>) -> Result<String, String> {
        let Some(name) = name.filter(|s| !s.is_empty()) else {
            return self.save_png(bytes);
        };
        if !bytes.starts_with(PNG_SIGNATURE) || bytes.len() as u64 > MAX_PNG_BYTES {
            return Err("截图格式无效或超过32MB".into());
        }
        let leaf = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let stem = Path::new(leaf)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(leaf);
        self.save_file_with_meta(bytes, &format!("{stem}.png"))
    }

    /// 保存任意格式的附件：保留原扩展名，内容原样落盘（不做转码）。
    pub fn save_file(&self, bytes: &[u8], original_name: &str) -> Result<String, String> {
        if self.indexed {
            return named::save(self, bytes, original_name);
        }
        if bytes.is_empty() {
            return Err("附件内容为空".into());
        }
        if bytes.len() as u64 > MAX_ATTACHMENT_BYTES {
            return Err("附件超过 64 MB，请压缩后重试".into());
        }
        let ext = safe_extension(original_name);
        let id = if ext.is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            format!("{}.{ext}", uuid::Uuid::new_v4())
        };
        let target = self.root.join(&id);
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|error| format!("保存附件失败：{error}"))?;
        if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
            drop(file);
            // target 由本方法在已核实的托管目录中创建，只清理该未完成文件。
            let _ = std::fs::remove_file(&target);
            return Err(format!("保存附件失败：{error}"));
        }
        Ok(id)
    }

    pub fn path_for(&self, id: &str) -> Result<PathBuf, String> {
        ensure_valid_attachment_id(id)?;
        if self.indexed {
            return named::path_for(self, id);
        }
        self.managed_file_path(id)
    }

    fn managed_file_path(&self, name: &str) -> Result<PathBuf, String> {
        if std::fs::symlink_metadata(self.root.join(name))
            .map_err(|_| "附件不存在或已被移动")?
            .file_type()
            .is_symlink()
        {
            return Err("附件不能使用符号链接，原文件已保留".into());
        }
        let resolved = self
            .root
            .join(name)
            .canonicalize()
            .map_err(|_| "附件不存在或已被移动".to_string())?;
        if resolved.parent() != Some(self.root.as_path()) || !resolved.is_file() {
            return Err("只能读取 PomeTodo 保存的附件".into());
        }
        Ok(resolved)
    }

    /// 迁移所有托管文件，包括尚未保存到任务的附件和原名对照表。
    /// 仅复用附件标识和路径约束，不把任意格式附件当成 PNG 解码或限流读取。
    pub(crate) fn migration_files(&self) -> Result<Vec<(String, PathBuf)>, String> {
        if self.indexed {
            return named::physical_files(self);
        }
        let mut files = BTreeMap::new();
        let mut names = None;
        for entry in
            std::fs::read_dir(&self.root).map_err(|error| format!("无法读取附件目录：{error}"))?
        {
            let entry = entry.map_err(|error| format!("无法读取附件目录：{error}"))?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if name == "attachment-names.json" {
                names = Some((name.clone(), self.managed_file_path(&name)?));
            } else if ensure_valid_attachment_id(&name).is_ok() {
                files.insert(name.clone(), self.path_for(&name)?);
            }
        }
        let mut files: Vec<_> = files.into_iter().collect();
        // 原样复制映射，保留原名、大小及旧版本可能保存的展示信息。
        files.extend(names);
        Ok(files)
    }

    pub(crate) fn managed_files(&self) -> Result<Vec<(String, PathBuf)>, String> {
        if self.indexed {
            return named::managed_files(self);
        }
        Ok(self
            .migration_files()?
            .into_iter()
            .filter(|(id, _)| id != "attachment-names.json")
            .collect())
    }

    pub fn metadata(&self) -> Result<BTreeMap<String, AttachmentMeta>, String> {
        if self.indexed {
            named::metadata(self)
        } else {
            self.backup_meta()
        }
    }

    /// 编号 → 原名／大小的对照表文件。放在附件目录里，但它的名字不符合附件标识规则，
    /// 因此不会被 path_for 当成附件读取。
    fn names_file(&self) -> PathBuf {
        self.root.join("attachment-names.json")
    }

    /// 读对照表。文件缺失或损坏时返回空表——它只是展示用的附加信息，
    /// 坏了也不该影响附件本身能不能用。
    pub fn all_meta(&self) -> BTreeMap<String, AttachmentMeta> {
        if self.indexed {
            return self.metadata().unwrap_or_default();
        }
        let Ok(text) = std::fs::read_to_string(self.names_file()) else {
            return BTreeMap::new();
        };
        serde_json::from_str(&text).unwrap_or_default()
    }

    /// 备份不能把损坏、不可读的原名表伪装成空表。
    pub(crate) fn backup_meta(&self) -> Result<BTreeMap<String, AttachmentMeta>, String> {
        if self.indexed {
            return named::metadata(self);
        }
        match std::fs::symlink_metadata(self.names_file()) {
            Ok(_) => {
                let path = self.managed_file_path("attachment-names.json")?;
                let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
                if file.metadata().map_err(|e| e.to_string())?.len() > MAX_ATTACHMENT_BYTES {
                    return Err("附件原名记录过大".into());
                }
                serde_json::from_reader(file.take(MAX_ATTACHMENT_BYTES + 1))
                    .map_err(|e| format!("附件原名记录损坏：{e}"))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(format!("无法读取附件原名记录：{e}")),
        }
    }

    /// 恢复时原名与附件必须共同成功，临时文件原子替换旧表。
    pub(crate) fn save_backup_file(
        &self,
        bytes: &[u8],
        id: &str,
        name: &str,
    ) -> Result<String, String> {
        validate_backup_name(id, name)?;
        if self.indexed {
            return named::save(self, bytes, name);
        }
        let new_id = self.save_file(bytes, id)?;
        let result = (|| {
            let mut all = self.backup_meta()?;
            all.insert(
                new_id.clone(),
                AttachmentMeta {
                    name: name.into(),
                    size: bytes.len() as u64,
                },
            );
            let mut temp =
                tempfile::NamedTempFile::new_in(&self.root).map_err(|e| e.to_string())?;
            serde_json::to_writer(temp.as_file_mut(), &all).map_err(|e| e.to_string())?;
            temp.as_file().sync_all().map_err(|e| e.to_string())?;
            temp.persist(self.names_file())
                .map_err(|e| format!("记录附件原名失败：{e}"))?;
            Ok::<_, String>(())
        })();
        if let Err(error) = result {
            let _ = std::fs::remove_file(self.root.join(&new_id));
            return Err(error);
        }
        Ok(new_id)
    }

    /// 记下某个附件的原始文件名与大小（读-改-写，单进程内调用）。
    fn remember_meta(&self, id: &str, name: &str, size: u64) -> Result<(), String> {
        let mut all = self.all_meta();
        all.insert(
            id.to_string(),
            AttachmentMeta {
                name: name.to_string(),
                size,
            },
        );
        let text =
            serde_json::to_string(&all).map_err(|error| format!("记录附件信息失败：{error}"))?;
        std::fs::write(self.names_file(), text)
            .map_err(|error| format!("记录附件信息失败：{error}"))
    }

    /// 保存任意格式附件并记住它的原名与大小。
    pub fn save_file_with_meta(&self, bytes: &[u8], original_name: &str) -> Result<String, String> {
        if self.indexed {
            return named::save(self, bytes, original_name);
        }
        let id = self.save_file(bytes, original_name)?;
        if let Err(error) = self.remember_meta(&id, original_name, bytes.len() as u64) {
            // 对照表写失败不该让整次保存失败：文件已经落盘，只是显示名会退化成编号。
            eprintln!("{error}");
        }
        Ok(id)
    }

    /// 按原样读出附件字节（非图片附件用这个；图片走 read_png 保留签名校验）。
    pub fn read_bytes(&self, id: &str) -> Result<Vec<u8>, String> {
        let path = self.path_for(id)?;
        let file = std::fs::File::open(path).map_err(|error| format!("读取附件失败：{error}"))?;
        let mut bytes = Vec::new();
        file.take(MAX_ATTACHMENT_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("读取附件失败：{error}"))?;
        if bytes.len() as u64 > MAX_ATTACHMENT_BYTES {
            return Err("附件超过 64 MB".into());
        }
        Ok(bytes)
    }

    pub fn read_png(&self, id: &str) -> Result<Vec<u8>, String> {
        let path = self.path_for(id)?;
        let file = std::fs::File::open(path).map_err(|error| format!("读取截图失败：{error}"))?;
        let mut bytes = Vec::new();
        file.take(MAX_PNG_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("读取截图失败：{error}"))?;
        if bytes.len() as u64 > MAX_PNG_BYTES || !bytes.starts_with(PNG_SIGNATURE) {
            return Err("截图文件无效或超过 32 MB".into());
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PNG_SAMPLE: &[u8] = b"\x89PNG\r\n\x1a\nsynthetic-test-payload";

    #[test]
    fn only_managed_attachments_can_be_read() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("attachments");
        let store = AttachmentStore::open(&root).unwrap();
        let id = store.save_png(PNG_SAMPLE).unwrap();
        assert!(!Path::new(&id).is_absolute());
        assert_eq!(store.read_png(&id).unwrap(), PNG_SAMPLE);
        assert!(store.path_for("../private.png").is_err());
        assert!(store.path_for("C:\\private.png").is_err());
        assert!(store.path_for("missing.png").is_err());
        assert!(store.path_for("..\\private.png").is_err());
        assert!(store.save_png(b"not-png").is_err());
    }

    #[test]
    fn arbitrary_file_types_keep_their_extension_and_name() {
        let temp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::open(temp.path()).unwrap();
        let pdf = store
            .save_file_with_meta(b"%PDF-1.4 synthetic", "城南广告报价单.pdf")
            .unwrap();
        assert!(pdf.ends_with(".pdf"));
        assert_eq!(store.read_bytes(&pdf).unwrap(), b"%PDF-1.4 synthetic");
        // 对照表里记着原名，界面才能显示成"用户认得出的文件名"。
        let meta = store.all_meta();
        assert_eq!(
            meta.get(&pdf).map(|item| item.name.as_str()),
            Some("城南广告报价单.pdf")
        );
        assert_eq!(meta.get(&pdf).map(|item| item.size), Some(18));
    }

    #[test]
    fn unsafe_names_are_neutralized_but_content_still_saved() {
        let temp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::open(temp.path()).unwrap();
        // 路径穿越形状的"文件名"：扩展名被丢弃，落盘的是纯编号，内容照常可读。
        let weird = store.save_file(b"data", "../escape").unwrap();
        assert!(!weird.contains('.'));
        assert_eq!(store.read_bytes(&weird).unwrap(), b"data");
        // 读取路径仍然只认托管目录里的合法标识。
        assert!(store.path_for("../private.pdf").is_err());
        assert!(store.path_for("aa/bb.pdf").is_err());
        assert!(store.path_for("missing.pdf").is_err());
    }

    #[test]
    fn separate_saves_never_overwrite_each_other() {
        let temp = tempfile::tempdir().unwrap();
        let store = AttachmentStore::open(temp.path()).unwrap();
        let one = store.save_png(PNG_SAMPLE).unwrap();
        let two = store.save_png(PNG_SAMPLE).unwrap();
        assert_ne!(one, two);
        assert_eq!(store.read_png(&one).unwrap(), PNG_SAMPLE);
        assert_eq!(store.read_png(&two).unwrap(), PNG_SAMPLE);
    }
}
