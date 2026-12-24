use pometodo_core::{
    attachments::AttachmentMeta,
    local::LocalStorage,
    models::{TodoDraft, TodoStatus, TodoStep, TodoTask},
    store::TodoRepository,
};
use serde::Serialize;
use pometodo_core::workflow::{WorkflowDefinition, WorkflowStage};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};

pub struct StorageState {
    pub inner: Mutex<Result<LocalStorage, String>>,
}

impl StorageState {
    pub fn open(data_dir: PathBuf) -> Self {
        Self {
            inner: Mutex::new(LocalStorage::open(&data_dir)),
        }
    }
}

pub(crate) async fn with_repo<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&mut TodoRepository) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    with_storage(app, move |storage| operation(&mut storage.repo)).await
}

pub(crate) async fn with_storage<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&mut LocalStorage) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<StorageState>();
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "数据操作中断，请重启软件".to_string())?;
        operation(guard.as_mut().map_err(|error| error.clone())?)
    })
    .await
    .map_err(|_| "本地数据操作未完成".to_string())?
}

pub(crate) fn validate_attachments(state: &LocalStorage, draft: &TodoDraft) -> Result<(), String> {
    if draft.attachment_paths.is_empty() {
        return Ok(());
    }
    let store = state.attachment_store()?;
    for id in &draft.attachment_paths {
        store.path_for(id)?;
    }
    Ok(())
}

fn append_managed_attachments(
    storage: &mut LocalStorage,
    id: &str,
    paths: &[String],
) -> Result<TodoTask, String> {
    if !paths.is_empty() {
        let store = storage.attachment_store()?;
        for path in paths {
            store.path_for(path)?;
        }
    }
    storage.repo.append_attachments(id, paths)
}

fn check_task_version(
    storage: &LocalStorage,
    id: &str,
    expected_updated_at: Option<&str>,
) -> Result<(), String> {
    if let Some(expected) = expected_updated_at {
        let current = storage.repo.list_all()?.into_iter()
            .find(|task| task.id == id)
            .ok_or_else(|| "这条待办不存在或已删除".to_string())?;
        if expected != current.updated_at {
            return Err("任务已更新，请关闭后重试".into());
        }
    }
    Ok(())
}

fn update_managed_task(
    storage: &mut LocalStorage,
    id: &str,
    draft: TodoDraft,
    expected_updated_at: Option<&str>,
) -> Result<TodoTask, String> {
    check_task_version(storage, id, expected_updated_at)?;
    validate_attachments(storage, &draft)?;
    storage.repo.update(id, draft)
}

fn set_managed_task_status(
    storage: &mut LocalStorage,
    id: &str,
    status: TodoStatus,
    expected_updated_at: Option<&str>,
) -> Result<TodoTask, String> {
    check_task_version(storage, id, expected_updated_at)?;
    storage.repo.set_status(id, status)
}

pub(crate) async fn with_mutation<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: impl FnOnce(&mut LocalStorage) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let result = with_storage(app.clone(), operation).await?;
    let _ = app.emit("pometodo-data-changed", ());
    if let Err(error) = crate::floating::refresh(&app) {
        let _ = app.emit("pometodo-system-error", error);
    }
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    service_mode: &'static str,
    semantic_search_available: bool,
    data_directory: String,
    theme: String,
    panel_palette: String,
    floating_ball_palette: String,
    /// 面板底色不透明度（50–100）。启动就带给前端写进 CSS 变量，避免首帧先深后浅闪一下。
    panel_opacity: u8,
    /// 面板层级（normal／top）与「贴在桌面上」，和透明度一样要在首帧就落到窗口上。
    window_level: String,
    pinned_to_desktop: bool,
    version: String,
    quick_due_options: Vec<pometodo_core::settings::QuickDueSetting>,
    todo_tab_order: Vec<String>,
    todo_tab_labels: std::collections::BTreeMap<String, String>,
    todo_tab_hidden: Vec<String>,
    /// 分类的展示配置。启动时会读一次，设置页的「分类管理」用它的。
    categories: Vec<pometodo_core::settings::CategorySetting>,
    customers: Vec<pometodo_core::settings::CustomerSetting>,
    close_action: String,
    floating_ball_enabled: bool,
    /// 「接管搜索框」的归属判定要用它（只有小沫才有这个能力）。宿主只透传值，判定留在前端一处。
    floating_ball_skin: String,
    customer_label: String,
    todo_sort_order: String,
}

#[tauri::command]
pub fn pometodo_main_visible(app: tauri::AppHandle) -> Result<bool, String> {
    Ok(app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    }))
}

/// 关于页那枚 GitHub 图标要打开的仓库地址。前端只负责"按下了那颗钮"，地址只有这一份。
pub const PUBLIC_SOURCE_REPO_URL: &str = "https://github.com/ShiliuX-Team/pometodo";

/// 不收任何参数：一旦把 URL 做成入参，就等于给"任意网址交给系统外壳"开了一条口子。
#[tauri::command]
pub fn pometodo_open_public_repo() -> Result<(), String> {
    let spawned = {
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("rundll32")
                .args(["url.dll,FileProtocolHandler", PUBLIC_SOURCE_REPO_URL])
                .spawn()
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(PUBLIC_SOURCE_REPO_URL)
                .spawn()
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(PUBLIC_SOURCE_REPO_URL)
                .spawn()
        }
    };
    spawned
        .map(|_| ())
        .map_err(|e| format!("未能打开浏览器：{e}"))
}

#[tauri::command]
pub async fn pometodo_app_info(app: tauri::AppHandle) -> Result<AppInfo, String> {
    let version = app.package_info().version.to_string();
    with_storage(app, move |storage| app_info_from_storage(storage, version)).await
}

fn app_info_from_storage(storage: &mut LocalStorage, version: String) -> Result<AppInfo, String> {
    let settings = storage.repo.settings()?;
    Ok(AppInfo {
        service_mode: crate::distribution::SERVICE_MODE,
        semantic_search_available: crate::semantic_unavailable::AVAILABLE,
        data_directory: storage.locations.data_directory.display().to_string(),
        theme: settings.theme,
        panel_palette: settings.panel_palette,
        floating_ball_palette: settings.floating_ball_palette,
        panel_opacity: settings.panel_opacity,
        window_level: settings.window_level.clone(),
        pinned_to_desktop: settings.pinned_to_desktop,
        quick_due_options: settings.quick_due_options,
        todo_tab_order: settings.todo_tab_order,
        todo_tab_labels: settings.todo_tab_labels,
        todo_tab_hidden: settings.todo_tab_hidden,
        categories: storage.repo.categories()?,
        close_action: settings.close_action,
        floating_ball_enabled: settings.floating_ball_enabled,
        floating_ball_skin: settings.floating_ball_skin,
        customer_label: settings.customer_label,
        todo_sort_order: settings.todo_sort_order,
        customers: storage.repo.customers()?,
        version,
    })
}

#[tauri::command]
pub async fn pometodo_set_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    with_mutation(app, move |storage| storage.repo.set_theme(&theme)).await
}

#[tauri::command]
pub async fn pometodo_list_tasks(app: tauri::AppHandle) -> Result<Vec<TodoTask>, String> {
    with_repo(app, |repo| repo.list()).await
}

#[tauri::command]
pub async fn pometodo_list_archived(app: tauri::AppHandle) -> Result<Vec<TodoTask>, String> {
    with_repo(app, |repo| repo.list_archived()).await
}

#[tauri::command]
pub async fn pometodo_archive_task(app: tauri::AppHandle, id: String) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.archive(&id)).await
}

#[tauri::command]
pub async fn pometodo_restore_task(app: tauri::AppHandle, id: String) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.restore(&id)).await
}

#[tauri::command]
pub async fn pometodo_create_task(
    app: tauri::AppHandle,
    draft: TodoDraft,
) -> Result<TodoTask, String> {
    let diagnostics = app
        .state::<crate::diagnostics::DiagnosticsState>()
        .inner()
        .clone();
    let began = std::time::Instant::now();
    let result = with_mutation(app, move |storage| {
        validate_attachments(storage, &draft)?;
        storage.repo.create(draft)
    })
    .await;
    diagnose_task_save(&diagnostics, began, result)
}

#[tauri::command]
pub async fn pometodo_append_attachments(
    app: tauri::AppHandle,
    id: String,
    paths: Vec<String>,
) -> Result<TodoTask, String> {
    // 附件校验与清单追加共用存储锁；不把卡片的旧正文快照写回任务。
    with_mutation(app, move |storage| append_managed_attachments(storage, &id, &paths)).await
}

#[tauri::command]
pub async fn pometodo_update_task(
    app: tauri::AppHandle,
    id: String,
    draft: TodoDraft,
    expected_updated_at: Option<String>,
) -> Result<TodoTask, String> {
    let diagnostics = app
        .state::<crate::diagnostics::DiagnosticsState>()
        .inner()
        .clone();
    let began = std::time::Instant::now();
    let result = with_mutation(app, move |storage| {
        update_managed_task(storage, &id, draft, expected_updated_at.as_deref())
    })
    .await;
    diagnose_task_save(&diagnostics, began, result)
}

fn diagnose_task_save<T>(
    state: &crate::diagnostics::DiagnosticsState,
    began: std::time::Instant,
    result: Result<T, String>,
) -> Result<T, String> {
    // Storage's public error is intentionally text-only: preserve it, never inspect/copy it.
    state.operation(
        crate::diagnostics::Operation::TaskSave,
        crate::diagnostics::Stage::Persist,
        result
            .as_ref()
            .err()
            .map(|_| crate::diagnostics::ErrorCode::Unknown),
        None,
        None,
        began,
    );
    result
}

#[tauri::command]
pub async fn pometodo_set_status(
    app: tauri::AppHandle,
    id: String,
    status: TodoStatus,
    expected_updated_at: Option<String>,
) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| {
        set_managed_task_status(storage, &id, status, expected_updated_at.as_deref())
    }).await
}

#[tauri::command]
pub async fn pometodo_get_workflow(app: tauri::AppHandle) -> Result<WorkflowDefinition, String> {
    with_repo(app, |repo| repo.workflow()).await
}

#[tauri::command]
pub async fn pometodo_set_workflow(app: tauri::AppHandle, stages: Vec<WorkflowStage>, expected_revision: i64) -> Result<WorkflowDefinition, String> {
    with_mutation(app, move |storage| storage.repo.set_workflow(stages, expected_revision)).await
}

#[tauri::command]
pub async fn pometodo_advance_task(app: tauri::AppHandle, id: String, expected_updated_at: Option<String>) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.advance_task(&id, expected_updated_at.as_deref())).await
}

#[tauri::command]
pub async fn pometodo_undo_task(app: tauri::AppHandle, id: String, expected_updated_at: Option<String>) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.undo_task(&id, expected_updated_at.as_deref())).await
}

#[tauri::command]
pub async fn pometodo_move_task_stage(app: tauri::AppHandle, id: String, stage_id: String, expected_updated_at: Option<String>) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.move_task_stage(&id, &stage_id, expected_updated_at.as_deref())).await
}

#[tauri::command]
pub async fn pometodo_set_urgent(
    app: tauri::AppHandle,
    id: String,
    urgent: bool,
) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.set_urgent(&id, urgent)).await
}

#[tauri::command]
pub async fn pometodo_set_steps(
    app: tauri::AppHandle,
    id: String,
    steps: Vec<TodoStep>,
    completed_step_id: Option<String>,
    expected_updated_at: Option<String>,
) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| {
        storage.repo.set_steps(
            &id,
            steps,
            completed_step_id.as_deref(),
            expected_updated_at.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn pometodo_set_waiting(
    app: tauri::AppHandle,
    id: String,
    waiting: bool,
) -> Result<TodoTask, String> {
    with_mutation(app, move |storage| storage.repo.set_waiting(&id, waiting)).await
}

#[tauri::command]
pub async fn pometodo_delete_task(app: tauri::AppHandle, id: String) -> Result<(), String> {
    with_mutation(app, move |storage| storage.repo.delete(&id)).await
}

#[tauri::command]
pub async fn pometodo_attachment_data_url(
    app: tauri::AppHandle,
    path: String,
) -> Result<String, String> {
    with_storage(app, move |storage| {
        use base64::Engine;
        let bytes = storage.attachment_store()?.read_png(&path)?;
        Ok(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
}

/// 交给系统程序打开的附件：只允许 PomeTodo 托管目录里的文件。
/// 图片仍校验 PNG 签名；其它格式（PDF、表格、压缩包等）按原样核对可读即可。
fn attachment_for_viewer(storage: &LocalStorage, id: &str) -> Result<PathBuf, String> {
    let store = storage.attachment_store()?;
    let path = store.path_for(id)?;
    let is_png = path.extension().and_then(|value| value.to_str()).is_some_and(|ext|ext.eq_ignore_ascii_case("png"));
    if is_png {
        store.read_png(id)?;
    } else {
        store.read_bytes(id)?;
    }
    Ok(path)
}

/// 导入任意格式的附件：前端把文件读成 base64 传进来，这里原样落盘并保留扩展名。
/// 图片仍走既有的"转 PNG"通道（要生成缩略图、要送 AI 识别），非图片走这条。
#[tauri::command]
pub async fn pometodo_import_attachment_file(
    app: tauri::AppHandle,
    name: String,
    data: String,
) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|_| "附件内容无效".to_string())?;
    with_mutation(app, move |storage| {
        storage
            .attachment_store()?
            .save_file_with_meta(&bytes, &name)
    })
    .await
}

/// 附件编号 → 原名／大小的对照表，供界面显示"用户认得出的文件名"。
#[tauri::command]
pub async fn pometodo_attachment_meta(
    app: tauri::AppHandle,
) -> Result<std::collections::BTreeMap<String, AttachmentMeta>, String> {
    with_storage(app, move |storage| {
        storage.attachment_store()?.metadata()
    })
    .await
}

fn reveal_attachment_only(path: &std::path::Path) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        extension.as_str(),
        "exe"
            | "com"
            | "scr"
            | "pif"
            | "cpl"
            | "msi"
            | "msp"
            | "mst"
            | "bat"
            | "cmd"
            | "ps1"
            | "psm1"
            | "psd1"
            | "vbs"
            | "vbe"
            | "js"
            | "jse"
            | "wsf"
            | "wsh"
            | "hta"
            | "sct"
            | "lnk"
            | "url"
            | "scf"
            | "reg"
            | "inf"
            | "chm"
            | "jar"
            | "jnlp"
            | "py"
            | "pyw"
            | "rb"
            | "pl"
            | "sh"
            | "bash"
            | "command"
            | "desktop"
            | "application"
            | "appref-ms"
            | "appx"
            | "appxbundle"
            | "msix"
            | "msixbundle"
            | "gadget"
    )
}

#[tauri::command]
pub async fn pometodo_open_attachment(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let image = with_storage(app, move |storage| attachment_for_viewer(storage, &path)).await?;
    if reveal_attachment_only(&image) {
        #[cfg(windows)]
        return tauri::async_runtime::spawn_blocking(move || reveal_windows_attachment(&image))
            .await
            .map_err(|_| "定位附件未完成".to_string())?;
        #[cfg(target_os = "macos")]
        return tauri::async_runtime::spawn_blocking(move || {
            let status = std::process::Command::new("/usr/bin/open")
                .arg("-R")
                .arg(&image)
                .status()
                .map_err(|_| "无法定位附件".to_string())?;
            if status.success() {
                Ok(())
            } else {
                Err("系统未能定位附件".into())
            }
        })
        .await
        .map_err(|_| "定位附件未完成".to_string())?;
        #[cfg(not(any(windows, target_os = "macos")))]
        return Err("此类附件不能在软件内直接运行，请从保存位置查看".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::{
            core::{w, PCWSTR},
            Win32::{
                Foundation::HWND,
                UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
            },
        };
        let wide: Vec<u16> = image.as_os_str().encode_wide().chain(Some(0)).collect();
        // 运行型附件已在上方分流为定位；这里只打开经核实的普通文档。
        let result = unsafe {
            ShellExecuteW(
                HWND::default(),
                w!("open"),
                PCWSTR(wide.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize <= 32 {
            return Err("系统里没有能打开这个附件的程序，请在 Windows 设置里检查默认应用".into());
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || open_mac_attachment(&image))
            .await
            .map_err(|_| "系统打开附件失败".to_string())?
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = image;
        Err("当前平台暂不支持用系统程序打开附件".into())
    }
}

#[cfg(windows)]
fn reveal_windows_attachment(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::Com::{
                CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName},
        },
    };
    // Microsoft SHOpenFolderAndSelectItems: cidl=0 选中该项，打开父目录。
    // 使用 Shell API 而非拼接 explorer/cmd 命令，路径不会被解释为命令参数。
    let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if initialized.is_err() && initialized != RPC_E_CHANGED_MODE {
        return Err("无法初始化附件定位服务".into());
    }
    let result = (|| {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut item = std::ptr::null_mut();
        unsafe { SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut item, 0, None) }
            .map_err(|_| "无法解析附件位置".to_string())?;
        let result = unsafe { SHOpenFolderAndSelectItems(item, None, 0) };
        unsafe { CoTaskMemFree(Some(item.cast())) };
        result.map_err(|_| "系统未能定位附件".to_string())
    })();
    if initialized.is_ok() {
        unsafe { CoUninitialize() };
    }
    result
}

#[cfg(target_os = "macos")]
fn open_mac_attachment(image: &std::path::Path) -> Result<(), String> {
    // The caller resolves and validates the managed attachment before handing it
    // to Launch Services. A separate path argument never enters a command shell.
    let status = std::process::Command::new("/usr/bin/open")
        .arg(image)
        .status()
        .map_err(|_| "无法启动系统打开程序".to_string())?;
    if !status.success() {
        return Err("系统未能打开附件，请检查该文件类型的默认打开程序".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn versioned_update_draft(attachment: String) -> TodoDraft {
        serde_json::from_value(serde_json::json!({
            "customerName":"虚构来源", "title":"原任务", "note":"保留原文",
            "receivedAt":"2026-10-21T01:00:00Z", "dueAt":"2026-10-22T08:00:00Z",
            "reminderAt":"2026-10-21T09:00:00Z", "attachmentPaths":[attachment],
            "steps":[{"id":"step-one", "text":"原步骤", "completed":false}]
        })).unwrap()
    }

    #[test]
    fn versioned_update_matches_current_task_and_keeps_legacy_unversioned_save() {
        let directory = tempfile::tempdir().unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        let attachment = storage.attachment_store().unwrap()
            .save_file_with_meta(b"synthetic attachment", "虚构.pdf").unwrap();
        let draft = versioned_update_draft(attachment);
        let task = storage.repo.create(draft.clone()).unwrap();
        let mut next = draft.clone();
        next.due_at = Some("2026-10-23T08:00:00Z".into());
        let saved = update_managed_task(storage, &task.id, next, Some(&task.updated_at)).unwrap();
        assert_eq!(saved.due_at.as_deref(), Some("2026-10-23T08:00:00Z"));
        assert_eq!(saved.title, task.title);
        assert_eq!(saved.note, task.note);
        assert_eq!(saved.steps, task.steps);
        assert_eq!(saved.attachment_paths, task.attachment_paths);
        let mut legacy = draft;
        legacy.title = "旧编辑入口仍可保存".into();
        assert_eq!(update_managed_task(storage, &task.id, legacy, None).unwrap().title,
            "旧编辑入口仍可保存");
    }

    #[test]
    fn versioned_update_rejects_stale_draft_without_touching_content_steps_or_attachments() {
        let directory = tempfile::tempdir().unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        let attachment = storage.attachment_store().unwrap()
            .save_file_with_meta(b"synthetic attachment", "虚构.pdf").unwrap();
        let draft = versioned_update_draft(attachment);
        let task = storage.repo.create(draft.clone()).unwrap();
        let mut stale = draft;
        stale.title = "不应写回的旧标题".into();
        stale.note = "不应覆盖原文".into();
        stale.steps = Some(vec![]);
        stale.attachment_paths = vec!["not-a-managed-file.pdf".into()];
        assert_eq!(update_managed_task(storage, &task.id, stale, Some("outdated-version")),
            Err("任务已更新，请关闭后重试".into()));
        assert_eq!(storage.repo.list_all().unwrap(), vec![task]);
    }

    #[test]
    fn versioned_status_rejects_stale_undo_and_accepts_matching_version() {
        let directory = tempfile::tempdir().unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        let attachment = storage.attachment_store().unwrap()
            .save_file_with_meta(b"synthetic attachment", "虚构.pdf").unwrap();
        let task = storage.repo.create(versioned_update_draft(attachment)).unwrap();
        let completed = storage.repo.set_status(&task.id, TodoStatus::Completed).unwrap();
        assert_eq!(set_managed_task_status(storage, &task.id, TodoStatus::Pending, Some("outdated-version")),
            Err("任务已更新，请关闭后重试".into()));
        assert_eq!(storage.repo.list_all().unwrap(), vec![completed.clone()]);
        let restored = set_managed_task_status(storage, &task.id, TodoStatus::Pending, Some(&completed.updated_at)).unwrap();
        assert_eq!(restored.status, TodoStatus::Pending);
        assert_eq!(restored.title, completed.title);
        assert_eq!(restored.note, completed.note);
        assert_eq!(restored.steps, completed.steps);
        assert_eq!(restored.attachment_paths, completed.attachment_paths);
        assert_eq!(set_managed_task_status(storage, &task.id, TodoStatus::InProgress, None).unwrap().status,
            TodoStatus::InProgress);
    }

    #[test]
    fn app_info_preserves_persisted_hidden_tabs_for_the_frontend() {
        let directory = tempfile::tempdir().unwrap();
        {
            let mut storage = LocalStorage::open(directory.path()).unwrap();
            storage
                .repo
                .update_settings(serde_json::json!({
                    "todoTabHidden": ["pending", "archived"],
                    "todoTabOrder": ["pending", "in_progress", "today", "completed"],
                    "todoTabLabels": { "pending": "稍后处理" }
                }))
                .unwrap();
        }

        // A fresh storage instance exercises the same saved settings used on app restart.
        let mut storage = LocalStorage::open(directory.path()).unwrap();
        let info = serde_json::to_value(
            app_info_from_storage(&mut storage, "synthetic-test".into()).unwrap(),
        )
        .unwrap();
        assert_eq!(
            info["todoTabHidden"],
            serde_json::json!(["pending", "archived"])
        );
        assert_eq!(
            info["todoTabOrder"],
            serde_json::json!(["pending", "in_progress", "today", "completed"])
        );
        assert_eq!(info["todoTabLabels"]["pending"], "稍后处理");

        storage
            .repo
            .update_settings(serde_json::json!({ "todoTabHidden": [] }))
            .unwrap();
        let info = serde_json::to_value(
            app_info_from_storage(&mut storage, "synthetic-test".into()).unwrap(),
        )
        .unwrap();
        assert_eq!(info["todoTabHidden"], serde_json::json!([]));
    }

    #[test]
    fn task_save_diagnostics_do_not_change_or_copy_business_errors() {
        let state = crate::diagnostics::DiagnosticsState::default();
        let failure: Result<(), String> = Err("synthetic business error C:/private content".into());
        let result = diagnose_task_save(&state, std::time::Instant::now(), failure.clone());
        assert_eq!(result, failure);
        assert_eq!(
            diagnose_task_save(&state, std::time::Instant::now(), Ok(7)),
            Ok(7)
        );
        let report = state.test_report(None);
        assert_eq!(report["records"].as_array().unwrap().len(), 2);
        assert_eq!(report["records"][0]["detail"]["operation"], "task-save");
        assert_eq!(report["records"][0]["detail"]["errorCode"], "unknown");
        assert!(!report.to_string().contains("private"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "opens a retained synthetic PNG in the Mac default viewer; developer-only UI probe"]
    fn mac_system_viewer_opens_a_verified_synthetic_png() {
        let root = tempfile::Builder::new()
            .prefix("pometodo-mac-viewer-probe-")
            .tempdir()
            .unwrap()
            .keep();
        let storage = LocalStorage::open(&root).unwrap();
        let image = image::RgbaImage::from_pixel(120, 80, image::Rgba([39, 96, 216, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_png(bytes.get_ref())
            .unwrap();
        let verified = attachment_for_viewer(&storage, &id).unwrap();
        println!("SYNTHETIC_VIEWER_PATH={}", verified.display());
        assert_eq!(open_mac_attachment(&verified), Ok(()));
    }

    #[test]
    fn image_viewer_accepts_only_existing_managed_pngs() {
        let directory = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(directory.path()).unwrap();
        let store = storage.attachment_store().unwrap();
        let id = store.save_png(b"\x89PNG\r\n\x1a\nimage-test").unwrap();
        assert!(attachment_for_viewer(&storage, &id).is_ok());
        for invalid in [
            "../private.png",
            "C:\\private.png",
            "cmd.exe",
            "missing.png",
        ] {
            assert!(attachment_for_viewer(&storage, invalid).is_err());
        }
        std::fs::write(store.path_for(&id).unwrap(), b"not an image").unwrap();
        assert!(attachment_for_viewer(&storage, &id).is_err());
    }

    #[test]
    fn system_viewer_accepts_managed_non_image_attachments() {
        let directory = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(directory.path()).unwrap();
        let store = storage.attachment_store().unwrap();
        let id = store
            .save_file_with_meta(b"Synthetic viewer document", "测试 附件.txt")
            .unwrap();
        assert_eq!(
            attachment_for_viewer(&storage, &id).unwrap(),
            store.path_for(&id).unwrap()
        );
    }

    #[test]
    fn executable_attachments_are_revealed_instead_of_run() {
        for extension in [
            "exe", "COM", "cmd", "bat", "ps1", "lnk", "url", "hta", "msi", "js", "scr", "command",
            "desktop",
        ] {
            let path = PathBuf::from(format!("synthetic.{extension}"));
            assert!(reveal_attachment_only(&path), "{extension}");
        }
        for extension in ["pdf", "docx", "xlsx", "png", "jpg", "txt", "cdr", "zip"] {
            assert!(
                !reveal_attachment_only(&PathBuf::from(format!("synthetic.{extension}"))),
                "{extension}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "explicit native Shell folder-selection probe; opens Explorer with a synthetic file"]
    fn windows_shell_reveals_a_synthetic_script_without_running_it() {
        let directory = tempfile::tempdir().unwrap();
        let script = directory.path().join("synthetic-only.cmd");
        let marker = directory.path().join("must-not-exist.txt");
        std::fs::write(
            &script,
            format!("@echo off\r\necho unexpected>\"{}\"\r\n", marker.display()),
        )
        .unwrap();
        assert!(reveal_attachment_only(&script));
        reveal_windows_attachment(&script).unwrap();
        assert!(!marker.exists());
    }

    #[cfg(unix)]
    #[test]
    fn system_viewer_rejects_a_managed_name_linked_outside_the_store() {
        let directory = tempfile::tempdir().unwrap();
        let storage = LocalStorage::open(directory.path()).unwrap();
        let store = storage.attachment_store().unwrap();
        let id = store
            .save_png(b"\x89PNG\r\n\x1a\nsynthetic-link-test")
            .unwrap();
        let managed = store.path_for(&id).unwrap();
        let outside = directory.path().join("outside.png");
        std::fs::write(&outside, b"\x89PNG\r\n\x1a\nsynthetic-link-test").unwrap();
        std::fs::remove_file(&managed).unwrap();
        std::os::unix::fs::symlink(&outside, &managed).unwrap();
        assert!(attachment_for_viewer(&storage, &id).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_system_viewer_reports_a_missing_file() {
        let directory = tempfile::tempdir().unwrap();
        assert_eq!(
            open_mac_attachment(&directory.path().join("missing-synthetic.png")),
            Err("系统未能打开附件，请检查该文件类型的默认打开程序".into())
        );
    }

    #[test]
    fn attachment_append_validates_every_managed_id_before_mutating_task() {
        let directory = tempfile::tempdir().unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        let draft: TodoDraft = serde_json::from_value(serde_json::json!({
            "customerName":"虚构来源", "title":"卡片附件测试", "note":"保留正文",
            "receivedAt":"2026-10-17T01:00:00Z", "attachmentPaths":[]
        })).unwrap();
        let task = storage.repo.create(draft).unwrap();
        let id = storage.attachment_store().unwrap().save_file_with_meta(b"synthetic attachment", "虚构.pdf").unwrap();
        for invalid in ["../outside.pdf", "not-a-managed-file.pdf"] {
            assert!(append_managed_attachments(storage, &task.id, &[id.clone(), invalid.into()]).is_err());
            assert_eq!(storage.repo.list().unwrap()[0], task);
        }
        let saved = append_managed_attachments(storage, &task.id, &[id.clone(), id.clone()]).unwrap();
        assert_eq!(saved.attachment_paths, vec![id]);
        assert_eq!(saved.title, task.title);
        assert_eq!(saved.note, task.note);
    }

    #[test]
    fn empty_attachment_append_does_not_require_attachment_directory() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("attachments"), b"blocked directory").unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        let draft: TodoDraft = serde_json::from_value(serde_json::json!({
            "customerName":"虚构来源", "title":"空追加测试", "note":"",
            "receivedAt":"2026-10-17T01:00:00Z", "attachmentPaths":[]
        })).unwrap();
        let task = storage.repo.create(draft).unwrap();
        assert!(storage.attachments.is_err());
        assert_eq!(append_managed_attachments(storage, &task.id, &[]).unwrap(), task);
        assert!(append_managed_attachments(storage, "missing", &[]).is_err());
    }

    #[test]
    fn text_only_tasks_do_not_require_a_working_attachment_directory() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(directory.path().join("attachments"), b"blocked directory").unwrap();
        let state = StorageState::open(directory.path().to_path_buf());
        let mut guard = state.inner.lock().unwrap();
        let storage = guard.as_mut().unwrap();
        assert!(storage.attachments.is_err());
        let mut draft = TodoDraft {
            repeat: None,
            steps: None,
            completed_step_id: None,
            customer_name: "测试客户".into(),
            category: String::new(),
            title: "纯文字保存".into(),
            note: String::new(),
            received_at: "2026-09-06T00:00:00Z".into(),
            start_at: None,
            due_at: None,
            reminder_at: None,
            attachment_paths: vec![],
        };
        assert!(validate_attachments(storage, &draft).is_ok());
        let saved = storage.repo.create(draft.clone()).unwrap();
        assert_eq!(storage.repo.list().unwrap()[0].id, saved.id);
        draft
            .attachment_paths
            .push("not-an-existing-image.png".into());
        assert!(validate_attachments(storage, &draft).is_err());
    }
}
