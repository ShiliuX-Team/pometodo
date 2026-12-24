use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
mod macos;

pub struct KeyStore {
    root: PathBuf,
}

impl KeyStore {
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
        }
    }
    fn path(&self, provider: &str) -> Result<PathBuf, String> {
        if !matches!(
            provider,
            "deepseek"
                | "qwen"
                | "glm"
        ) {
            return Err("不支持的 AI 服务商".into());
        }
        Ok(self.root.join(format!("{provider}.key")))
    }
    pub fn configured(&self, provider: &str) -> Result<bool, String> {
        match std::fs::metadata(self.path(provider)?) {
            Ok(metadata) => Ok(metadata.is_file()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(_) => Err("无法读取密钥保存状态".into()),
        }
    }
    pub fn save(&self, provider: &str, key: &str) -> Result<(), String> {
        let destination = self.path(provider)?;
        let key = key.trim();
        if key.is_empty()
            || key.len() > 8192
            || key.chars().any(char::is_control)
            || key.chars().all(|c| c == '•' || c == '*')
        {
            return Err("请输入有效的 API Key".into());
        }
        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&self.root).map_err(|_| "无法创建密钥保存目录")?;
        let encrypted = self.crypt(provider, key.as_bytes(), true)?;
        std::fs::create_dir_all(&self.root).map_err(|_| "无法创建密钥保存目录")?;
        static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let sequence = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "系统时间异常")?
            .as_nanos();
        let temporary = self
            .root
            .join(format!(".{provider}-{timestamp}-{sequence}.tmp"));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(target_os = "macos")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|_| "密钥文件无法写入")?;
        let written = file
            .write_all(b"POMEKEY1")
            .and_then(|_| file.write_all(&encrypted))
            .and_then(|_| file.sync_all());
        drop(file);
        if written.is_err() || std::fs::rename(&temporary, &destination).is_err() {
            let _ = std::fs::remove_file(&temporary);
            return Err("密钥保存失败，原密钥保持不变".into());
        }
        Ok(())
    }
    pub fn read(&self, provider: &str) -> Result<Option<String>, String> {
        let file = match std::fs::File::open(self.path(provider)?) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("无法读取本机密钥，请重新保存".into()),
        };
        let mut bytes = Vec::new();
        let limit = 65_536;
        file.take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "密钥读取失败")?;
        if bytes.len() > limit as usize || !bytes.starts_with(b"POMEKEY1") {
            return Err("密钥文件损坏，请重新保存".into());
        }
        let decrypted = self.crypt(provider, &bytes[8..], false)?;
        String::from_utf8(decrypted)
            .map(Some)
            .map_err(|_| "密钥内容无效，请重新保存".into())
    }
    pub fn clear(&self, provider: &str) -> Result<(), String> {
        match std::fs::remove_file(self.path(provider)?) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("密钥未能清除，请检查保存目录".into()),
        }
    }

    fn crypt(&self, provider: &str, bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
        #[cfg(target_os = "macos")]
        return macos::crypt(&self.root, provider, bytes, encrypt);
        #[cfg(not(target_os = "macos"))]
        crypt(provider, bytes, encrypt)
    }
}

#[cfg(target_os = "windows")]
fn crypt(provider: &str, bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::Cryptography::{
                CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            },
        },
    };
    let entropy = format!("PomeTodo/APIKey/v1/{provider}").into_bytes();
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    let result = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    result.map_err(|_| {
        if encrypt {
            "Windows 无法加密密钥".to_string()
        } else {
            "密钥无法解密，请在当前 Windows 账户重新保存".to_string()
        }
    })?;
    if output.pbData.is_null() {
        return Err("Windows 未返回有效的密钥数据".into());
    }
    let data =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        let _ = LocalFree(HLOCAL(output.pbData.cast()));
    }
    Ok(data)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn crypt(_provider: &str, _bytes: &[u8], _encrypt: bool) -> Result<Vec<u8>, String> {
    Err("此版本仅支持 Windows 本机密钥加密".into())
}

#[cfg(all(test, any(target_os = "windows", target_os = "macos")))]
mod tests {
    use super::*;

    #[test]
    fn fake_keys_round_trip_without_plaintext_and_can_be_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::new(dir.path());
        assert_eq!(store.read("deepseek").unwrap(), None);
        store
            .save("deepseek", "pometodo-fake-key-for-local-test")
            .unwrap();
        let bytes = std::fs::read(dir.path().join("deepseek.key")).unwrap();
        assert!(!bytes.windows(8).any(|w| w == b"fake-key"));
        assert_eq!(
            store.read("deepseek").unwrap().as_deref(),
            Some("pometodo-fake-key-for-local-test")
        );
        store.save("deepseek", "second-fake-local-key").unwrap();
        assert_eq!(
            store.read("deepseek").unwrap().as_deref(),
            Some("second-fake-local-key")
        );
        assert_eq!(store.read("qwen").unwrap(), None);
        store.clear("deepseek").unwrap();
        store.clear("deepseek").unwrap();
        assert_eq!(store.read("deepseek").unwrap(), None);
        assert!(store.save("../escaped", "invalid").is_err());
        assert!(store.save("glm", " \n ").is_err());
    }

    #[test]
    fn corrupt_key_is_reported_and_not_overwritten_by_reading() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("glm.key");
        std::fs::write(&path, b"broken-secret-file").unwrap();
        let store = KeyStore::new(dir.path());
        assert!(store.read("glm").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"broken-secret-file");
    }

    #[test]
    fn community_rejects_non_byok_secret_slots_before_read_or_write() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::new(dir.path());
        for suffix in ["session", "order", "extraction"] {
            let provider = format!("official-{suffix}");
            let path = dir.path().join(format!("{provider}.key"));
            std::fs::write(&path, b"synthetic-placeholder").unwrap();
            assert!(store.configured(&provider).is_err());
            assert!(store.read(&provider).is_err());
            assert!(store.save(&provider, "synthetic-only").is_err());
            assert!(store.clear(&provider).is_err());
            assert_eq!(std::fs::read(&path).unwrap(), b"synthetic-placeholder");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_ciphertext_rejects_tampering_and_other_profiles_or_providers() {
        let first = tempfile::tempdir().unwrap();
        let store = KeyStore::new(first.path());
        store.save("deepseek", "fake-mac-secret").unwrap();
        let ciphertext = std::fs::read(first.path().join("deepseek.key")).unwrap();
        std::fs::write(first.path().join("qwen.key"), &ciphertext).unwrap();
        assert!(store.read("qwen").is_err());
        let second = tempfile::tempdir().unwrap();
        std::fs::write(second.path().join("deepseek.key"), &ciphertext).unwrap();
        let other = KeyStore::new(second.path());
        assert!(other.read("deepseek").is_err());
        assert!(other.read("deepseek").is_err());
        let mut damaged = ciphertext.clone();
        *damaged.last_mut().unwrap() ^= 1;
        std::fs::write(first.path().join("deepseek.key"), &damaged).unwrap();
        assert!(store.read("deepseek").is_err());
        assert_eq!(
            std::fs::read(first.path().join("deepseek.key")).unwrap(),
            damaged
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_nonce_replacement_and_byok_maximum_survive_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::new(dir.path());
        store.save("glm", "fake-identical-key").unwrap();
        let before = std::fs::read(dir.path().join("glm.key")).unwrap();
        store.save("glm", "fake-identical-key").unwrap();
        assert_ne!(std::fs::read(dir.path().join("glm.key")).unwrap(), before);
        let record = "x".repeat(8192);
        store.save("qwen", &record).unwrap();
        drop(store);
        assert_eq!(
            KeyStore::new(dir.path())
                .read("qwen")
                .unwrap(),
            Some(record)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_concurrent_first_saves_share_a_stable_master_key() {
        let dir = tempfile::tempdir().unwrap();
        let providers = ["deepseek", "qwen", "glm"];
        let barrier = std::sync::Barrier::new(providers.len());
        std::thread::scope(|scope| {
            for provider in providers {
                let barrier = &barrier;
                let root = dir.path();
                scope.spawn(move || {
                    barrier.wait();
                    KeyStore::new(root)
                        .save(provider, &format!("fake-{provider}"))
                        .unwrap();
                });
            }
        });
        for provider in providers {
            assert_eq!(
                KeyStore::new(dir.path()).read(provider).unwrap(),
                Some(format!("fake-{provider}"))
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_failed_write_keeps_previous_ciphertext_and_value() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::new(dir.path());
        store.save("glm", "fake-previous-key").unwrap();
        let before = std::fs::read(dir.path().join("glm.key")).unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
        let result = store.save("glm", "fake-replacement-key");
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.is_err());
        assert_eq!(std::fs::read(dir.path().join("glm.key")).unwrap(), before);
        assert_eq!(
            store.read("glm").unwrap().as_deref(),
            Some("fake-previous-key")
        );
    }
}
