//! Install layout validation shared by startup and the optional updater.
use std::path::PathBuf;

pub(crate) fn ordinary_install_path(path: &std::path::Path, directory: bool) -> bool {
    let Ok(metadata) = std::fs::symlink_metadata(path) else { return false; };
    if metadata.file_type().is_symlink() || if directory { !metadata.is_dir() } else { !metadata.is_file() } { return false; }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 { return false; }
    }
    true
}

pub(crate) fn is_versioned_executable(exe: &std::path::Path) -> bool {
    exe.parent().and_then(std::path::Path::parent)
        .is_some_and(|parent| parent.file_name().is_some_and(|name| install_component_eq(name, "versions")))
}

fn install_component_eq(name: &std::ffi::OsStr, expected: &str) -> bool {
    #[cfg(windows)]
    { name.to_str().is_some_and(|value| value.eq_ignore_ascii_case(expected)) }
    #[cfg(not(windows))]
    { name == expected }
}

fn definitely_absent(path: &std::path::Path) -> bool {
    matches!(std::fs::symlink_metadata(path), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
}

pub(crate) fn install_root_for_executable(exe: &std::path::Path) -> Option<PathBuf> {
    let registration = if is_versioned_executable(exe) { legacy_install_registration(exe) } else { None };
    install_root_for_executable_with_registration(exe, registration.as_ref())
}

pub(crate) fn install_root_for_executable_with_registration(exe: &std::path::Path, registration: Option<&(PathBuf, PathBuf)>) -> Option<PathBuf> {
    if !install_component_eq(exe.file_name()?, "pometodo-desktop.exe") || !ordinary_install_path(exe, false) { return None; }
    let dir = exe.parent()?;
    if !is_versioned_executable(exe) {
        return ordinary_install_path(&dir.join("uninstall.exe"), false).then(|| dir.to_path_buf());
    }
    let slot = dir.file_name()?.to_str()?;
    if slot.is_empty() || slot.len() > 64 || !slot.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') { return None; }
    let versions = dir.parent()?;
    if !install_component_eq(versions.file_name()?, "versions") || !ordinary_install_path(versions, true) || !ordinary_install_path(dir, true) { return None; }
    let root = versions.parent()?;
    if !root.ancestors().all(|path| ordinary_install_path(path, true)) { return None; }
    let marker = root.join("current-version.txt");
    // A legacy install may itself live beneath a directory named versions.
    // Require registration matching both paths and no evidence of a versioned
    // parent; an absent/broken registration must never select a slot as /D.
    if definitely_absent(&marker) && definitely_absent(&root.join("pometodo-desktop.exe")) {
        if let Some((registered_dir, registered_uninstaller)) = registration {
            let uninstaller = dir.join("uninstall.exe");
            if ordinary_install_path(&uninstaller, false)
                && std::fs::canonicalize(registered_dir).ok() == std::fs::canonicalize(dir).ok()
                && std::fs::canonicalize(registered_uninstaller).ok() == std::fs::canonicalize(&uninstaller).ok() {
                return Some(dir.to_path_buf());
            }
        }
    }
    if !ordinary_install_path(&marker, false) || !ordinary_install_path(&root.join("uninstall.exe"), false)
        || !ordinary_install_path(&root.join("pometodo-desktop.exe"), false) { return None; }
    if std::fs::metadata(&marker).ok()?.len() > 80 { return None; }
    let current = std::fs::read_to_string(marker).ok()?;
    let current = current.trim_end_matches(['\r', '\n']);
    if current.is_empty() || current.len() > 64 || !current.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') { return None; }
    if current == slot { return Some(root.to_path_buf()); }
    // Windows may expose the same directory with different case, but a
    // case-sensitive directory may also contain two distinct slots. Compare
    // the resolved directories rather than folding their names blindly.
    let current_dir = versions.join(current);
    if !ordinary_install_path(&current_dir, true) { return None; }
    (std::fs::canonicalize(current_dir).ok()? == std::fs::canonicalize(dir).ok()?).then(|| root.to_path_buf())
}

#[cfg(windows)]
pub(crate) fn legacy_install_registration(exe: &std::path::Path) -> Option<(PathBuf, PathBuf)> {
    use windows::{core::PCWSTR, Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ}};
    fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(std::iter::once(0)).collect() }
    fn read(key: windows::Win32::System::Registry::HKEY, value: &str) -> Option<String> {
        let subkey = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\PomeTodo");
        let name = wide(value);
        let mut size = 0u32;
        let result = unsafe { RegGetValueW(key, PCWSTR(subkey.as_ptr()), PCWSTR(name.as_ptr()), RRF_RT_REG_SZ, None, None, Some(&mut size)) };
        if result.0 != 0 || size < 2 || size > 16384 || size % 2 != 0 { return None; }
        let mut buffer = vec![0u16; size as usize / 2];
        let result = unsafe { RegGetValueW(key, PCWSTR(subkey.as_ptr()), PCWSTR(name.as_ptr()), RRF_RT_REG_SZ, None, Some(buffer.as_mut_ptr().cast()), Some(&mut size)) };
        if result.0 != 0 || size as usize > buffer.len() * 2 || size % 2 != 0 { return None; }
        buffer.truncate(size as usize / 2);
        if buffer.last() != Some(&0) { return None; }
        buffer.pop();
        if buffer.contains(&0) { return None; }
        String::from_utf16(&buffer).ok()
    }
    fn path(value: String) -> Option<PathBuf> {
        let value = value.trim();
        let value = if value.starts_with('"') && value.ends_with('"') && value.len() >= 2 { &value[1..value.len()-1] } else { value };
        if value.contains('"') { return None; }
        let result = PathBuf::from(value);
        result.is_absolute().then_some(result)
    }
    let dir = exe.parent()?;
    let actual_dir = std::fs::canonicalize(dir).ok()?;
    let actual_uninstaller = std::fs::canonicalize(dir.join("uninstall.exe")).ok()?;
    for key in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        if let (Some(dir), Some(uninstaller)) = (read(key, "InstallLocation").and_then(path), read(key, "UninstallString").and_then(path)) {
            if std::fs::canonicalize(&dir).ok().as_ref() == Some(&actual_dir)
                && std::fs::canonicalize(&uninstaller).ok().as_ref() == Some(&actual_uninstaller) {
                return Some((dir, uninstaller));
            }
        }
    }
    None
}

#[cfg(not(windows))]
pub(crate) fn legacy_install_registration(_: &std::path::Path) -> Option<(PathBuf, PathBuf)> { None }

#[cfg(test)]
mod tests {
    use super::*;

#[test]
fn install_root_is_preserved_for_legacy_and_validated_versioned_executables() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    std::fs::write(root.join("uninstall.exe"), b"synthetic").unwrap();
    std::fs::write(root.join("pometodo-desktop.exe"), b"synthetic launcher").unwrap();
    assert_eq!(install_root_for_executable(&root.join("pometodo-desktop.exe")), Some(root.to_path_buf()));

    let slot = root.join("versions").join("slot-123");
    std::fs::create_dir_all(&slot).unwrap();
    let exe = slot.join("pometodo-desktop.exe");
    std::fs::write(&exe, b"synthetic application").unwrap();
    std::fs::write(root.join("current-version.txt"), b"slot-123").unwrap();
    assert_eq!(install_root_for_executable(&exe), Some(root.to_path_buf()));

    std::fs::write(root.join("current-version.txt"), b"slot-other").unwrap();
    assert_eq!(install_root_for_executable(&exe), None);
    std::fs::write(root.join("current-version.txt"), vec![b'a'; 81]).unwrap();
    assert_eq!(install_root_for_executable(&exe), None);
    std::fs::write(root.join("current-version.txt"), b"slot-123\r\n").unwrap();
    assert_eq!(install_root_for_executable(&exe), Some(root.to_path_buf()));
    std::fs::write(slot.join("uninstall.exe"), b"synthetic unrelated file").unwrap();
    assert_eq!(install_root_for_executable(&exe), Some(root.to_path_buf()));
    std::fs::remove_file(root.join("current-version.txt")).unwrap();
    assert_eq!(install_root_for_executable(&exe), None);
    assert_eq!(install_root_for_executable(&slot.join("other.exe")), None);
    std::fs::write(root.join("current-version.txt"), b"slot-123").unwrap();
    std::fs::remove_file(root.join("pometodo-desktop.exe")).unwrap();
    assert_eq!(install_root_for_executable(&exe), None, "a version directory cannot become a legacy installation when the root launcher is missing");
}

#[cfg(windows)]
#[test]
fn versioned_install_root_does_not_follow_a_directory_junction() {
    let temp = tempfile::tempdir().unwrap();
    let actual = temp.path().join("actual");
    let slot = actual.join("versions").join("slot-123");
    std::fs::create_dir_all(&slot).unwrap();
    std::fs::write(slot.join("pometodo-desktop.exe"), b"app").unwrap();
    std::fs::write(actual.join("pometodo-desktop.exe"), b"launcher").unwrap();
    std::fs::write(actual.join("uninstall.exe"), b"uninstaller").unwrap();
    std::fs::write(actual.join("current-version.txt"), b"slot-123").unwrap();
    let alias = temp.path().join("alias");
    assert!(std::process::Command::new("cmd.exe").args(["/C", "mklink", "/J"]).arg(&alias).arg(&actual).status().unwrap().success());
    let observed = install_root_for_executable(&alias.join("versions").join("slot-123").join("pometodo-desktop.exe"));
    std::fs::remove_dir(&alias).unwrap();
    assert_eq!(observed, None);
    assert!(slot.join("pometodo-desktop.exe").is_file());
}

#[cfg(windows)]
#[test]
fn versioned_install_root_accepts_windows_case_insensitive_paths() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let slot = root.join("versions").join("slot-123");
    std::fs::create_dir_all(&slot).unwrap();
    std::fs::write(slot.join("pometodo-desktop.exe"), b"app").unwrap();
    std::fs::write(root.join("pometodo-desktop.exe"), b"launcher").unwrap();
    std::fs::write(root.join("uninstall.exe"), b"uninstaller").unwrap();
    std::fs::write(root.join("current-version.txt"), b"slot-123").unwrap();
    let exe = root.join("VERSIONS").join("slot-123").join("POMETODO-DESKTOP.EXE");
    assert_eq!(install_root_for_executable(&exe), Some(root.to_path_buf()));
    let different_slot_case = root.join("versions").join("SLOT-123").join("pometodo-desktop.exe");
    assert_eq!(std::fs::canonicalize(&different_slot_case).unwrap(), std::fs::canonicalize(slot.join("pometodo-desktop.exe")).unwrap());
    assert_eq!(install_root_for_executable(&different_slot_case), Some(root.to_path_buf()));
}

#[test]
fn legacy_install_under_a_versions_named_directory_is_not_mistaken_for_a_slot() {
    let temp = tempfile::tempdir().unwrap();
    let legacy = temp.path().join("versions").join("my-app");
    std::fs::create_dir_all(&legacy).unwrap();
    let exe = legacy.join("pometodo-desktop.exe");
    std::fs::write(&exe, b"app").unwrap();
    std::fs::write(legacy.join("uninstall.exe"), b"uninstaller").unwrap();
    // A directory named `versions` alone is ambiguous. Only a matching
    // uninstall registration can establish that this is a legacy install.
    assert_eq!(install_root_for_executable_with_registration(&exe, None), None);
    let registration = (legacy.clone(), legacy.join("uninstall.exe"));
    assert_eq!(install_root_for_executable_with_registration(&exe, Some(&registration)), Some(legacy.clone()));
    let wrong = (legacy.clone(), temp.path().join("uninstall.exe"));
    assert_eq!(install_root_for_executable_with_registration(&exe, Some(&wrong)), None);
    std::fs::write(temp.path().join("current-version.txt"), b"broken").unwrap();
    assert_eq!(install_root_for_executable_with_registration(&exe, Some(&registration)), None);
    std::fs::remove_file(temp.path().join("current-version.txt")).unwrap();
    std::fs::write(temp.path().join("pometodo-desktop.exe"), b"parent launcher").unwrap();
    assert_eq!(install_root_for_executable_with_registration(&exe, Some(&registration)), None);
}

}
