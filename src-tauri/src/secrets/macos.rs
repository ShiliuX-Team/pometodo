//! macOS Keychain protects one master key per profile; ring authenticates file contents.
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use security_framework::os::macos::keychain::SecKeychain;
use sha2::{Digest, Sha256};
use std::{os::unix::ffi::OsStrExt, path::Path};

const SERVICE: &str = "com.pome.todo.secrets.aes-gcm.v1";
const HEADER: &[u8; 8] = b"MACGCM1\0";
const NOT_FOUND: i32 = -25300;
const DUPLICATE: i32 = -25299;

fn selected_keychain() -> Result<SecKeychain, String> {
    #[cfg(not(test))]
    return SecKeychain::default().map_err(|_| "无法打开macOS钥匙串，请解锁后重试".into());
    #[cfg(test)]
    {
        use security_framework::os::macos::keychain::CreateOptions;
        use std::sync::OnceLock;
        struct TestContext {
            _directory: tempfile::TempDir,
            keychain: SecKeychain,
        }
        static CONTEXT: OnceLock<Result<TestContext, String>> = OnceLock::new();
        CONTEXT
            .get_or_init(|| {
                let directory = tempfile::Builder::new()
                    .prefix("pometodo-keychain-tests-")
                    .tempdir()
                    .map_err(|_| "无法创建虚构钥匙串目录")?;
                let keychain = CreateOptions::new()
                    .password("PomeTodo-synthetic-tests-only")
                    .create(directory.path().join("pometodo-synthetic.keychain"))
                    .map_err(|_| "无法创建虚构钥匙串，测试不会回退到用户钥匙串")?;
                eprintln!("Synthetic keychain fixture: {}", directory.path().display());
                Ok(TestContext {
                    _directory: directory,
                    keychain,
                })
            })
            .as_ref()
            .map(|context| context.keychain.clone())
            .map_err(Clone::clone)
    }
}

fn profile_id(root: &Path) -> Result<String, String> {
    let canonical = root.canonicalize().map_err(|_| "无法读取密钥目录")?;
    Ok(format!(
        "{:x}",
        Sha256::digest(canonical.as_os_str().as_bytes())
    ))
}

fn existing_master(
    keychain: &SecKeychain,
    account: &str,
) -> Result<Vec<u8>, security_framework::base::Error> {
    keychain
        .find_generic_password(SERVICE, account)
        .map(|(password, _)| password.as_ref().to_vec())
}

fn master_key(keychain: &SecKeychain, account: &str, create: bool) -> Result<Vec<u8>, String> {
    let bytes = match existing_master(keychain, account) {
        Ok(bytes) => bytes,
        Err(error) if error.code() == NOT_FOUND && create => {
            let mut generated = [0; 32];
            SystemRandom::new()
                .fill(&mut generated)
                .map_err(|_| "无法生成安全密钥")?;
            match keychain.add_generic_password(SERVICE, account, &generated) {
                Ok(_) => generated.to_vec(),
                // Another thread/process created the same profile key. Never overwrite it.
                Err(error) if error.code() == DUPLICATE => {
                    existing_master(keychain, account).map_err(|_| "无法读取macOS钥匙串密钥")?
                }
                Err(_) => return Err("macOS钥匙串无法保存密钥，请解锁后重试".into()),
            }
        }
        Err(error) if error.code() == NOT_FOUND => {
            return Err("钥匙串密钥缺失，请重新登录或保存API Key".into())
        }
        Err(_) => return Err("macOS钥匙串无法读取密钥，请允许访问后重试".into()),
    };
    if bytes.len() != 32 {
        return Err("钥匙串密钥无效，已保留原文件".into());
    }
    Ok(bytes)
}

pub(super) fn crypt(
    root: &Path,
    provider: &str,
    bytes: &[u8],
    encrypt: bool,
) -> Result<Vec<u8>, String> {
    if !encrypt
        && (bytes.len() < HEADER.len() + 12 + aead::AES_256_GCM.tag_len()
            || !bytes.starts_with(HEADER))
    {
        return Err("密钥文件格式无效，请重新保存".into());
    }
    let account = profile_id(root)?;
    let keychain = selected_keychain()?;
    let master = master_key(&keychain, &account, encrypt)?;
    let unbound =
        aead::UnboundKey::new(&aead::AES_256_GCM, &master).map_err(|_| "无法初始化安全加密")?;
    let key = aead::LessSafeKey::new(unbound);
    let binding = format!("PomeTodo/macOS/secret/v1/{account}/{provider}");
    let aad = aead::Aad::from(binding.as_bytes());
    if encrypt {
        let mut nonce = [0; 12];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| "无法生成加密随机数")?;
        let mut ciphertext = bytes.to_vec();
        key.seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aad,
            &mut ciphertext,
        )
        .map_err(|_| "macOS密钥加密失败")?;
        let mut envelope = Vec::with_capacity(HEADER.len() + nonce.len() + ciphertext.len());
        envelope.extend_from_slice(HEADER);
        envelope.extend_from_slice(&nonce);
        envelope.extend_from_slice(&ciphertext);
        Ok(envelope)
    } else {
        let nonce: [u8; 12] = bytes[8..20].try_into().map_err(|_| "密钥随机数无效")?;
        let mut ciphertext = bytes[20..].to_vec();
        let plaintext = key
            .open_in_place(
                aead::Nonce::assume_unique_for_key(nonce),
                aad,
                &mut ciphertext,
            )
            .map_err(|_| "密钥认证失败，原文件已保留，请重新登录或保存API Key")?;
        Ok(plaintext.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_master_is_not_generated_while_reading() {
        let dir = tempfile::tempdir().unwrap();
        let account = profile_id(dir.path()).unwrap();
        let keychain = selected_keychain().unwrap();
        assert!(master_key(&keychain, &account, false).is_err());
        assert_eq!(
            existing_master(&keychain, &account).unwrap_err().code(),
            NOT_FOUND
        );
    }

    #[test]
    fn invalid_master_is_not_replaced_while_saving() {
        let dir = tempfile::tempdir().unwrap();
        let account = profile_id(dir.path()).unwrap();
        let keychain = selected_keychain().unwrap();
        keychain
            .add_generic_password(SERVICE, &account, &[7; 16])
            .unwrap();
        assert!(master_key(&keychain, &account, true).is_err());
        assert_eq!(existing_master(&keychain, &account).unwrap(), vec![7; 16]);
    }
}
