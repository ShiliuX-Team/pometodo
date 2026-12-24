//! WebView2 运行环境兜底。
//!
//! 程序正常时由 WebView2 加载器按系统记录（注册表）查找运行环境。在企业策略
//! 不写入记录、运行环境装在另一个 Windows 账户下或记录失效的机器上，加载器
//! 会报告"找不到"，即使运行环境已经装好。
//!
//! 这里在 Tauri 初始化之前再找一次：先看随安装包一起装到程序旁边的固定版运行
//! 环境，再扫描系统安装目录，把找到的路径交给加载器。仍然找不到时才用中文说明
//! 并引导下载，避免用户只看到框架自带的英文提示。

use std::path::{Path, PathBuf};

const LAUNCHER: &str = "msedgewebview2.exe";

/// 运行环境随微软更新器安装的位置；64 位系统上第一个是常见位置。
const MACHINE_BASES: [&str; 2] = [
    r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application",
    r"C:\Program Files\Microsoft\EdgeWebView\Application",
];

/// 微软官方的 x64 运行环境安装包，点击即开始下载。
const DOWNLOAD_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124701";

/// 必须在 Tauri 创建运行时之前调用。
#[cfg(windows)]
pub fn ensure_available() {
    if wry::webview_version().is_ok() {
        return;
    }

    // 自带的这份排在前面：它随安装包一起落地，不依赖注册表、联网和管理员权限。
    if let Some((runtime, versioned)) = bundled_runtime_details() {
        // Versioned installs reuse already-prepared runtimes; never apply a
        // recursive ACL change to their potentially replaced path at startup.
        if !versioned { let _ = grant_app_container_access(&runtime); }
        if use_runtime(&runtime) {
            return;
        }
    }

    if let Some(runtime) = locate_installed_runtime() {
        if use_runtime(&runtime) {
            return;
        }
    }

    std::env::remove_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
    guide_to_download();
}

fn use_runtime(runtime: &Path) -> bool {
    std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", runtime);
    wry::webview_version().is_ok()
}

/// 程序自己旁边那份固定版运行环境。加载器不会自动发现它，微软要求在创建环境时
/// 显式给出路径，所以必须我们自己指过去。不写死目录名，只认程序目录下带加载器的
/// 那个子目录，免得和构建脚本各记一处名字。
fn bundled_runtime_details() -> Option<(PathBuf, bool)> {
    let exe = std::env::current_exe().ok()?;
    let registration = if crate::install_layout::is_versioned_executable(&exe) { crate::install_layout::legacy_install_registration(&exe) } else { None };
    bundled_runtime_for_executable_with_registration(&exe, registration.as_ref())
}

#[cfg(test)]
fn bundled_runtime_for_executable(exe: &Path) -> Option<PathBuf> {
    let registration = if crate::install_layout::is_versioned_executable(exe) { crate::install_layout::legacy_install_registration(exe) } else { None };
    bundled_runtime_for_executable_with_registration(exe, registration.as_ref()).map(|(path, _)| path)
}

fn bundled_runtime_for_executable_with_registration(exe: &Path, registration: Option<&(PathBuf, PathBuf)>) -> Option<(PathBuf, bool)> {
    let exe_dir = exe.parent()?;
    if !crate::install_layout::is_versioned_executable(exe) {
        return bundled_runtime_in(exe_dir).map(|path| (path, false));
    }
    // Validate the marker and every installation ancestor before accepting
    // either a slot-local or shared runtime for a versioned installation.
    let root = crate::install_layout::install_root_for_executable_with_registration(exe, registration)?;
    if root == exe_dir { return bundled_runtime_in(exe_dir).map(|path| (path, false)); }
    let local = exe_dir.join("webview2-fixed-runtime");
    if crate::install_layout::ordinary_install_path(&local, true)
        && crate::install_layout::ordinary_install_path(&local.join(LAUNCHER), false) {
        return Some((local, true));
    }
    let runtime = root.join("webview2-fixed-runtime");
    if crate::install_layout::ordinary_install_path(&runtime, true)
        && crate::install_layout::ordinary_install_path(&runtime.join(LAUNCHER), false) {
        Some((runtime, true))
    } else {
        None
    }
}

fn bundled_runtime_in(exe_dir: &Path) -> Option<PathBuf> {
    for entry in std::fs::read_dir(exe_dir).ok()?.flatten() {
        let dir = entry.path();
        if dir.join(LAUNCHER).is_file() {
            return Some(dir);
        }
    }
    None
}

/// 未打包的 Win32 程序在 Windows 10 上使用 120 及以上的固定版时，渲染进程跑在
/// AppContainer 里，缺这两条授权就起不来；Windows 11 不需要，多授予也无害。
/// 安装目录属当前用户，所以不需要管理员权限。
/// 见 microsoft-edge/webview2/concepts/distribution。
#[cfg(windows)]
fn grant_app_container_access(dir: &Path) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;

    // 微软给出的两条固定授权，分别对应"所有应用程序包"和"所有受限应用程序包"。
    for sid in ["*S-1-15-2-2", "*S-1-15-2-1"] {
        let status = std::process::Command::new("icacls")
            .arg(dir)
            .arg("/grant")
            .arg(format!("{sid}:(OI)(CI)(RX)"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW，不闪控制台窗口
            .status()?;
        if !status.success() {
            return Err(std::io::Error::other(format!("icacls {status}")));
        }
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn ensure_available() {}

fn search_bases() -> Vec<PathBuf> {
    let mut bases: Vec<PathBuf> = MACHINE_BASES.iter().map(PathBuf::from).collect();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        bases.push(PathBuf::from(local).join(r"Microsoft\EdgeWebView\Application"));
    }
    bases
}

fn locate_installed_runtime() -> Option<PathBuf> {
    search_bases()
        .iter()
        .find_map(|base| newest_runtime_in(base))
}

/// 在给定目录下挑出带加载器的最高版本运行环境。按数字比较版本，避免把
/// "153" 排在 "99" 之前的字符串排序错误。
fn newest_runtime_in(base: &Path) -> Option<PathBuf> {
    let mut newest: Option<(Vec<u64>, PathBuf)> = None;
    for entry in std::fs::read_dir(base).ok()?.flatten() {
        let path = entry.path();
        if !path.join(LAUNCHER).is_file() {
            continue;
        }
        let Some(version) = version_parts(&path) else {
            continue;
        };
        if newest.as_ref().map_or(true, |(known, _)| version > *known) {
            newest = Some((version, path));
        }
    }
    newest.map(|(_, path)| path)
}

fn version_parts(path: &Path) -> Option<Vec<u64>> {
    let name = path.file_name()?.to_str()?;
    let parts = name
        .split('.')
        .map(|part| part.parse::<u64>().ok())
        .collect::<Option<Vec<u64>>>()?;
    (!parts.is_empty()).then_some(parts)
}

/// 运行环境确实不存在时的唯一出口：中文说明后退出，不再进入框架的英文提示。
#[cfg(windows)]
fn guide_to_download() -> ! {
    use windows::core::w;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, SW_SHOWNORMAL,
    };

    // 开机自启时用户没有主动打开程序，不弹窗打扰。
    if std::env::args().any(|arg| arg == "--autostart") {
        std::process::exit(0);
    }

    let url: Vec<u16> = DOWNLOAD_URL
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        MessageBoxW(
            None,
            w!("PomeTodo 需要微软的 WebView2 运行环境才能显示界面，这台电脑上暂时找不到它。\n\n点击“确定”会打开微软官方下载页面；下载并安装后，重新打开 PomeTodo 即可使用。"),
            w!("PomeTodo 需要安装运行环境"),
            MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
        );
        let _ = ShellExecuteW(
            None,
            w!("open"),
            windows::core::PCWSTR(url.as_ptr()),
            windows::core::PCWSTR::null(),
            windows::core::PCWSTR::null(),
            SW_SHOWNORMAL,
        );
    }
    std::process::exit(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime_dir(base: &Path, version: &str, with_launcher: bool) -> PathBuf {
        let path = base.join(version);
        std::fs::create_dir_all(&path).unwrap();
        if with_launcher {
            std::fs::write(path.join(LAUNCHER), b"").unwrap();
        }
        path
    }

    #[test]
    fn picks_the_newest_version_that_has_a_launcher() {
        let temp = tempfile::tempdir().unwrap();
        runtime_dir(temp.path(), "99.0.1.1", true);
        runtime_dir(temp.path(), "153.0.4234.32", true);
        let newest = runtime_dir(temp.path(), "154.0.0.1", false);

        assert_eq!(
            newest_runtime_in(temp.path()),
            Some(temp.path().join("153.0.4234.32"))
        );
        assert_ne!(newest_runtime_in(temp.path()), Some(newest));
    }

    #[test]
    fn ignores_directories_without_launcher_or_version() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join("SetupMetrics")).unwrap();

        assert_eq!(newest_runtime_in(temp.path()), None);
    }

    #[test]
    fn missing_base_directory_is_not_an_error() {
        let temp = tempfile::tempdir().unwrap();
        let absent = temp.path().join("absent");

        assert_eq!(newest_runtime_in(&absent), None);
    }

    #[test]
    fn finds_the_runtime_bundled_next_to_the_executable() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join("licenses")).unwrap();
        let bundled = temp.path().join("webview2-fixed-runtime");
        std::fs::create_dir_all(&bundled).unwrap();
        std::fs::write(bundled.join(LAUNCHER), b"").unwrap();

        assert_eq!(bundled_runtime_in(temp.path()), Some(bundled));
    }

    #[test]
    fn versioned_executable_can_reuse_its_validated_installation_runtime() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let slot = root.join("versions").join("slot-123");
        std::fs::create_dir_all(&slot).unwrap();
        let exe = slot.join("pometodo-desktop.exe");
        std::fs::write(&exe, b"synthetic application").unwrap();
        std::fs::write(root.join("pometodo-desktop.exe"), b"synthetic launcher").unwrap();
        std::fs::write(root.join("uninstall.exe"), b"synthetic uninstaller").unwrap();
        std::fs::write(root.join("current-version.txt"), b"slot-123").unwrap();
        let runtime = root.join("webview2-fixed-runtime");
        std::fs::create_dir_all(&runtime).unwrap();
        std::fs::write(runtime.join(LAUNCHER), b"synthetic runtime").unwrap();
        assert_eq!(bundled_runtime_for_executable(&exe), Some(runtime));
        std::fs::write(root.join("current-version.txt"), b"slot-other").unwrap();
        assert_eq!(bundled_runtime_for_executable(&exe), None);
    }

    #[test]
    fn legacy_install_under_versions_keeps_its_local_runtime() {
        let temp = tempfile::tempdir().unwrap();
        let legacy = temp.path().join("versions").join("my-app");
        std::fs::create_dir_all(&legacy).unwrap();
        let exe = legacy.join("pometodo-desktop.exe");
        std::fs::write(&exe, b"app").unwrap();
        std::fs::write(legacy.join("uninstall.exe"), b"uninstaller").unwrap();
        let runtime = legacy.join("webview2-fixed-runtime");
        std::fs::create_dir_all(&runtime).unwrap();
        std::fs::write(runtime.join(LAUNCHER), b"runtime").unwrap();
        let registration = (legacy.clone(), legacy.join("uninstall.exe"));
        assert_eq!(bundled_runtime_for_executable_with_registration(&exe, Some(&registration)), Some((runtime, false)));
    }

    #[cfg(windows)]
    #[test]
    fn versioned_shared_runtime_does_not_follow_a_directory_junction() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let slot = root.join("versions").join("slot-123");
        std::fs::create_dir_all(&slot).unwrap();
        let exe = slot.join("pometodo-desktop.exe");
        std::fs::write(&exe, b"synthetic application").unwrap();
        std::fs::write(root.join("pometodo-desktop.exe"), b"synthetic launcher").unwrap();
        std::fs::write(root.join("uninstall.exe"), b"synthetic uninstaller").unwrap();
        std::fs::write(root.join("current-version.txt"), b"slot-123").unwrap();
        let outside = root.join("outside-runtime");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join(LAUNCHER), b"synthetic runtime").unwrap();
        let junction = root.join("webview2-fixed-runtime");
        let status = std::process::Command::new("cmd.exe").args(["/C", "mklink", "/J"])
            .arg(&junction).arg(&outside).status().unwrap();
        assert!(status.success());
        assert_eq!(bundled_runtime_for_executable(&exe), None);
        std::fs::remove_dir(&junction).unwrap();
        assert!(outside.join(LAUNCHER).is_file());
    }

    #[cfg(windows)]
    #[test]
    fn invalid_version_marker_cannot_load_a_runtime_from_a_slot_junction() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let slot = root.join("versions").join("slot-123");
        std::fs::create_dir_all(&slot).unwrap();
        let exe = slot.join("pometodo-desktop.exe");
        std::fs::write(&exe, b"app").unwrap();
        std::fs::write(root.join("pometodo-desktop.exe"), b"launcher").unwrap();
        std::fs::write(root.join("uninstall.exe"), b"uninstaller").unwrap();
        std::fs::write(root.join("current-version.txt"), b"slot-other").unwrap();
        let outside = root.join("outside-runtime");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join(LAUNCHER), b"runtime").unwrap();
        let junction = slot.join("linked-runtime");
        assert!(std::process::Command::new("cmd.exe").args(["/C", "mklink", "/J"]).arg(&junction).arg(&outside).status().unwrap().success());
        let observed = bundled_runtime_for_executable(&exe);
        std::fs::remove_dir(&junction).unwrap();
        assert_eq!(observed, None);
        assert!(outside.join(LAUNCHER).is_file());
    }

    #[test]
    fn bundled_lookup_skips_folders_without_a_launcher() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join("licenses")).unwrap();
        std::fs::create_dir_all(temp.path().join("153.0.4234.32")).unwrap();

        assert_eq!(bundled_runtime_in(temp.path()), None);
    }

    /// 复现企业策略阻止注册表记录（或运行环境装在另一个账户下）时的现象：
    /// 加载器报告找不到运行环境，但文件其实已经装在磁盘上。
    #[test]
    fn recovers_when_lookup_fails_but_runtime_is_installed() {
        let Some(runtime) = locate_installed_runtime() else {
            eprintln!("本机未安装 WebView2 运行环境，恢复分支未被验证");
            return;
        };
        eprintln!("使用已安装的运行环境：{}", runtime.display());

        std::env::set_var(
            "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
            r"C:\__pometodo_missing__",
        );
        assert!(
            wry::webview_version().is_err(),
            "指向不存在的目录时应当查找失败"
        );

        std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &runtime);
        assert!(
            wry::webview_version().is_ok(),
            "指向已安装的运行环境后应当恢复正常"
        );

        std::env::remove_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
    }
}
