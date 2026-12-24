//! Bounded, local-only technical evidence. No task text, paths, account data or free-form errors.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const MAX_RECORDS: usize = 64;
const MAX_BYTES: usize = 64 * 1024;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiagnosticSurface {
    Main,
    Workspace,
    Floating,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ClientDiagnosticReason {
    Startup,
    SampleReady,
    FontLoadingError,
    ViewportChange,
    ManualExport,
    FloatingSyncError,
    StateChange,
}

fn required_option<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(deserializer)
}
fn present_option<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

macro_rules! diagnostic_enum {
    ($name:ident { $($variant:ident),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
        #[serde(rename_all = "kebab-case")]
        pub(crate) enum $name { $($variant),+ }
    };
}
diagnostic_enum!(Operation {
    TaskSave,
    OfficialLogin,
    OfficialExtract,
    ByokExtract,
    Sync,
    UpdateCheck,
    UpdateDownload,
    UpdateInstall,
    FeedbackSend
});
diagnostic_enum!(Stage {
    Prepare,
    Request,
    Parse,
    Persist,
    Push,
    Pull,
    Apply,
    Launch
});
diagnostic_enum!(ErrorCode {
    Storage,
    InvalidInput,
    Configuration,
    Credentials,
    SessionInvalid,
    PermissionDenied,
    EntitlementRequired,
    Timeout,
    Network,
    Redirect,
    RateLimited,
    Balance,
    Unavailable,
    Rejected,
    ResponseTooLarge,
    InvalidResponse,
    ResponseTruncated,
    RequestInProgress,
    RequestConflict,
    AttachmentQuota,
    ChecksumMismatch,
    SizeMismatch,
    LaunchFailed,
    Internal,
    Unknown
});
diagnostic_enum!(Outcome { Failed, Succeeded });
diagnostic_enum!(UpdateLaunchFailureClass {
    PermissionDenied,
    SharingViolation,
    InvalidExecutable,
    ElevationRequired,
    NotFound,
    PathTooLong,
    Other,
    Unknown
});

/// Local-only native facts. No path, command line or free-form io::Error text.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UpdateLaunchContext {
    #[serde(deserialize_with = "required_option")]
    pub os_error_code: Option<u32>,
    pub failure_class: UpdateLaunchFailureClass,
    pub app_only: bool,
    pub existing_install: bool,
}
diagnostic_enum!(DisplayMode { Quick, Workbench });
diagnostic_enum!(Docked { None, Left, Right });
diagnostic_enum!(FloatingSkin { Classic, Xiaomo });
diagnostic_enum!(OpenOn { Hover, Click });
diagnostic_enum!(ArrangeSource { Official, Byok });
diagnostic_enum!(WindowLevel { Normal, Top });

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UiState {
    #[serde(deserialize_with = "required_option")]
    display_mode: Option<DisplayMode>,
    #[serde(deserialize_with = "required_option")]
    docked: Option<Docked>,
    #[serde(deserialize_with = "required_option")]
    peek_out: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    dragging: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    expanded: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RuntimeSettings {
    #[serde(deserialize_with = "required_option")]
    floating_ball_enabled: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    floating_ball_skin: Option<FloatingSkin>,
    #[serde(deserialize_with = "required_option")]
    floating_ball_edge_hide: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    floating_ball_talk: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    floating_ball_open_on: Option<OpenOn>,
    #[serde(deserialize_with = "required_option")]
    sync_enabled: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    smart_arrange_enabled: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    smart_arrange_source: Option<ArrangeSource>,
    #[serde(deserialize_with = "required_option")]
    window_level: Option<WindowLevel>,
    #[serde(deserialize_with = "required_option")]
    pinned_to_desktop: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MainSnapshot {
    #[serde(deserialize_with = "required_option")]
    visible: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    minimized: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    focused: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    maximized: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FloatingVisibility {
    #[serde(deserialize_with = "required_option")]
    visible: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RuntimeSnapshot {
    #[serde(deserialize_with = "required_option")]
    settings: Option<RuntimeSettings>,
    #[serde(deserialize_with = "required_option")]
    main: Option<MainSnapshot>,
    #[serde(deserialize_with = "required_option")]
    floating: Option<FloatingVisibility>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Coverage {
    captured_at_ms: u64,
    started_at_ms: u64,
    uptime_ms: u64,
    #[serde(deserialize_with = "required_option")]
    truncated: Option<bool>,
    #[serde(deserialize_with = "required_option")]
    build_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum FontFamily {
    Misans,
    MicrosoftYahei,
    System,
    Other,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum FontFaceStatus {
    Loading,
    Loaded,
    Unavailable,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum SampleTarget {
    TaskTitle,
    FloatingLabel,
    Root,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClientMetrics {
    sample_target: SampleTarget,
    dpr: Option<f64>,
    viewport_width: Option<f64>,
    viewport_height: Option<f64>,
    viewport_scale: Option<f64>,
    font_family: FontFamily,
    font_size: Option<f64>,
    font_weight: Option<f64>,
    line_height: Option<f64>,
    effective_opacity: Option<f64>,
    #[serde(default)]
    configured_panel_opacity: Option<f64>,
    list_mask_applied: bool,
    font_face_set_status: FontFaceStatus,
    font_face_check: Option<bool>,
    #[serde(
        default,
        deserialize_with = "present_option",
        skip_serializing_if = "Option::is_none"
    )]
    ui_state: Option<UiState>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClientDiagnosticInput {
    reason: ClientDiagnosticReason,
    surface: DiagnosticSurface,
    metrics: ClientMetrics,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FloatDiagnosticReason {
    Startup,
    Export,
    StyleCorrected,
    StyleFailed,
    GeometryFailed,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FloatingDiagnosticSnapshot {
    pub actual_ignore: Option<bool>,
    pub cached_ignore: bool,
    pub center_x: f64,
    pub center_y: f64,
    pub scale: f64,
    pub origin_x: f64,
    pub origin_y: f64,
    pub width: f64,
    pub height: f64,
    pub pointer_active: bool,
    pub expanded: bool,
    pub style_repairs: u64,
    pub style_failures: u64,
    pub last_style_error: Option<u32>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Platform {
    Windows,
    Macos,
    Linux,
    Other,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Architecture {
    #[serde(rename = "x86_64", alias = "x86-64")]
    X86_64,
    Aarch64,
    X86,
    Other,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Environment {
    app_version: String,
    os: Platform,
    #[serde(default)]
    os_version: Option<String>,
    arch: Architecture,
    webview_version: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Detail {
    Environment {
        environment: Environment,
    },
    Client {
        input: ClientDiagnosticInput,
    },
    Floating {
        reason: FloatDiagnosticReason,
        snapshot: FloatingDiagnosticSnapshot,
    },
    Runtime {
        snapshot: RuntimeSnapshot,
    },
    Operation {
        operation: Operation,
        stage: Stage,
        outcome: Outcome,
        #[serde(deserialize_with = "required_option")]
        error_code: Option<ErrorCode>,
        #[serde(deserialize_with = "required_option")]
        request_id: Option<String>,
        #[serde(deserialize_with = "required_option")]
        duration_ms: Option<u64>,
        #[serde(
            default,
            deserialize_with = "present_option",
            skip_serializing_if = "Option::is_none"
        )]
        update_launch: Option<UpdateLaunchContext>,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    recorded_at_ms: u64,
    detail: Detail,
    #[serde(skip)]
    owner: Option<String>,
}

#[derive(Clone, Default, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Report {
    schema_version: u8,
    records: Vec<Record>,
    #[serde(
        default,
        deserialize_with = "present_option",
        skip_serializing_if = "Option::is_none"
    )]
    coverage: Option<Coverage>,
}

struct Store {
    file: Option<PathBuf>,
    loaded: bool,
    flush_scheduled: bool,
    report: Report,
    started_at_ms: u64,
    began: Instant,
    legacy_coverage_unknown: bool,
    failed: BTreeMap<(Operation, Stage, Option<String>), u64>,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            file: None,
            loaded: false,
            flush_scheduled: false,
            report: Report::default(),
            started_at_ms: now_ms(),
            began: Instant::now(),
            legacy_coverage_unknown: false,
            failed: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Default)]
pub struct DiagnosticsState(Arc<Mutex<Store>>, Arc<[AtomicU64; 5]>);

fn version_is_safe(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
}

#[cfg(target_os = "windows")]
fn os_version() -> Option<String> {
    // Microsoft ABI: https://learn.microsoft.com/windows/win32/devnotes/rtlgetversion
    // https://learn.microsoft.com/windows/win32/api/winnt/ns-winnt-osversioninfow
    #[repr(C)]
    struct OsVersionInfo {
        size: u32,
        major: u32,
        minor: u32,
        build: u32,
        platform_id: u32,
        // Required ABI storage only. Its descriptive text is never read or serialized.
        csd_version: [u16; 128],
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(version: *mut OsVersionInfo) -> i32;
    }
    let mut version = OsVersionInfo {
        size: std::mem::size_of::<OsVersionInfo>() as u32,
        major: 0,
        minor: 0,
        build: 0,
        platform_id: 0,
        csd_version: [0; 128],
    };
    // SAFETY: repr(C) matches RTL_OSVERSIONINFOW, size is set, and the buffer lives for the call.
    if unsafe { RtlGetVersion(&mut version) } != 0 {
        return None;
    }
    let numeric = format!("{}.{}.{}", version.major, version.minor, version.build);
    os_version_is_safe(&numeric).then_some(numeric)
}

#[cfg(not(target_os = "windows"))]
fn os_version() -> Option<String> {
    None
}

fn os_version_is_safe(value: &str) -> bool {
    version_is_safe(value)
        && value.split('.').count() == 3
        && value.split('.').all(|part| part.parse::<u32>().is_ok())
}

fn within(value: Option<f64>, low: f64, high: f64) -> bool {
    value.is_none_or(|value| value.is_finite() && value >= low && value <= high)
}

impl Detail {
    fn valid(&self) -> bool {
        match self {
            Self::Environment { environment } => {
                version_is_safe(&environment.app_version)
                    && environment
                        .os_version
                        .as_deref()
                        .is_none_or(os_version_is_safe)
                    && environment
                        .webview_version
                        .as_deref()
                        .is_none_or(version_is_safe)
            }
            Self::Client { input } => {
                let m = &input.metrics;
                within(m.dpr, 0.1, 16.0)
                    && within(m.viewport_width, 0.0, 100000.0)
                    && within(m.viewport_height, 0.0, 100000.0)
                    && within(m.viewport_scale, 0.1, 16.0)
                    && within(m.font_size, 0.0, 1000.0)
                    && within(m.font_weight, 0.0, 1000.0)
                    && within(m.line_height, 0.0, 10000.0)
                    && within(m.effective_opacity, 0.0, 1.0)
                    && within(m.configured_panel_opacity, 0.0, 1.0)
            }
            Self::Floating { snapshot: s, .. } => {
                [s.center_x, s.center_y, s.origin_x, s.origin_y]
                    .iter()
                    .all(|value| value.is_finite() && value.abs() <= 250000.0)
                    && within(Some(s.scale), 0.1, 16.0)
                    && within(Some(s.width), 0.0, 100000.0)
                    && within(Some(s.height), 0.0, 100000.0)
                    && s.style_repairs <= MAX_SAFE_INTEGER
                    && s.style_failures <= MAX_SAFE_INTEGER
            }
            Self::Runtime { .. } => true,
            Self::Operation {
                operation,
                stage,
                outcome,
                error_code,
                request_id,
                duration_ms,
                update_launch,
                ..
            } => {
                ((*outcome == Outcome::Failed) == error_code.is_some())
                    && request_id.as_ref().is_none_or(|id| {
                        uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == *id)
                    })
                    && duration_ms.is_none_or(|ms| ms <= 86_400_000)
                    && (update_launch.is_none()
                        || (*operation == Operation::UpdateInstall
                            && *stage == Stage::Launch
                            && *outcome == Outcome::Failed
                            && *error_code == Some(ErrorCode::LaunchFailed)))
            }
        }
    }

    fn rate_key(&self) -> String {
        match self {
            Self::Environment { .. } => "environment".into(),
            Self::Client { input } => format!("client:{:?}:{:?}", input.surface, input.reason),
            Self::Floating { reason, .. } => format!("float:{reason:?}"),
            Self::Runtime { .. } => "runtime".into(),
            Self::Operation {
                operation,
                stage,
                outcome,
                error_code,
                update_launch: Some(context),
                ..
            } => {
                format!("operation:{operation:?}:{stage:?}:{outcome:?}:{error_code:?}:{context:?}")
            }
            Self::Operation {
                operation,
                stage,
                outcome,
                error_code,
                ..
            } => format!("operation:{operation:?}:{stage:?}:{outcome:?}:{error_code:?}"),
        }
    }
}

fn append(report: &mut Report, record: Record) -> bool {
    if record.recorded_at_ms > MAX_SAFE_INTEGER || !record.detail.valid() {
        return false;
    }
    let key = record.detail.rate_key();
    if matches!(&record.detail, Detail::Client { input } if matches!(input.reason, ClientDiagnosticReason::StateChange))
    {
        // Current UI state is a snapshot, not an action trail. Replacing it is not truncation.
        let replaced = report
            .records
            .iter()
            .any(|entry| entry.detail.rate_key() == key);
        report
            .records
            .retain(|entry| entry.detail.rate_key() != key);
        report.schema_version = 1;
        report.records.push(record);
        if !replaced && report.records.len() > MAX_RECORDS {
            report.records.remove(0);
            report.mark_truncated();
        }
        return true;
    }
    let follows_recovery = if let Detail::Operation {
        operation, stage, ..
    } = &record.detail
    {
        report.records.iter().rev().find(|entry| entry.owner == record.owner && matches!(&entry.detail,
            Detail::Operation { operation: previous_operation, stage: previous_stage, .. } if previous_operation == operation && previous_stage == stage))
            .is_some_and(|entry| matches!(entry.detail, Detail::Operation { outcome: Outcome::Succeeded, .. }))
    } else {
        false
    };
    let always_capture = matches!(
        record.detail,
        Detail::Environment { .. }
            | Detail::Runtime { .. }
            | Detail::Operation {
                outcome: Outcome::Succeeded,
                ..
            }
            | Detail::Client {
                input: ClientDiagnosticInput {
                    reason: ClientDiagnosticReason::Startup | ClientDiagnosticReason::ManualExport,
                    ..
                }
            }
            | Detail::Floating {
                reason: FloatDiagnosticReason::Export,
                ..
            }
    );
    if !always_capture
        && !follows_recovery
        && report
            .records
            .iter()
            .rev()
            .find(|entry| entry.detail.rate_key() == key)
            .is_some_and(|entry| {
                entry.owner == record.owner
                    && record.recorded_at_ms.saturating_sub(entry.recorded_at_ms) < 30000
            })
    {
        return false;
    }
    report.schema_version = 1;
    report.records.push(record);
    if report.records.len() > MAX_RECORDS {
        report.records.drain(..report.records.len() - MAX_RECORDS);
        report.mark_truncated();
    }
    true
}

fn encode(report: &mut Report) -> Result<Vec<u8>, String> {
    loop {
        let data = serde_json::to_vec_pretty(&report).map_err(|_| "诊断信息序列化失败")?;
        if data.len() <= MAX_BYTES {
            return Ok(data);
        }
        if report.records.is_empty() {
            return Err("诊断信息超过大小上限".into());
        }
        report.records.remove(0);
        report.mark_truncated();
    }
}

fn read_report(path: &Path) -> Report {
    let read = || -> Option<Report> {
        let file = std::fs::File::open(path).ok()?;
        if file.metadata().ok()?.len() > MAX_BYTES as u64 {
            return None;
        }
        let mut bytes = Vec::new();
        file.take((MAX_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.len() > MAX_BYTES {
            return None;
        }
        let report: Report = serde_json::from_slice(&bytes).ok()?;
        if report.schema_version != 1
            || report.records.len() > MAX_RECORDS
            || report
                .records
                .iter()
                .any(|record| record.recorded_at_ms > MAX_SAFE_INTEGER || !record.detail.valid())
            || report.coverage.as_ref().is_some_and(|c| !c.valid())
        {
            return None;
        }
        Some(report)
    };
    read().unwrap_or_else(|| Report {
        schema_version: 1,
        records: vec![],
        coverage: None,
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(MAX_SAFE_INTEGER as u128) as u64
}

fn build_id(value: Option<&str>) -> Option<String> {
    value
        .filter(|id| {
            (7..=64).contains(&id.len())
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
        .map(str::to_owned)
}
impl Coverage {
    fn valid(&self) -> bool {
        self.captured_at_ms <= MAX_SAFE_INTEGER
            && self.started_at_ms <= MAX_SAFE_INTEGER
            && self.uptime_ms <= MAX_SAFE_INTEGER
            && self
                .build_id
                .as_deref()
                .is_none_or(|id| build_id(Some(id)).is_some())
    }
}
impl Report {
    fn mark_truncated(&mut self) {
        self.coverage
            .get_or_insert(Coverage {
                captured_at_ms: 0,
                started_at_ms: 0,
                uptime_ms: 0,
                truncated: None,
                build_id: None,
            })
            .truncated = Some(true);
    }
    fn for_account(&self, account: Option<&str>) -> Self {
        let mut report = self.clone();
        for record in &mut report.records {
            if account.is_none() || record.owner.as_deref() != account {
                if let Detail::Operation { request_id, .. } = &mut record.detail {
                    *request_id = None;
                }
            }
        }
        report
    }

    /// The deployed feedback API intentionally keeps its existing strict schema.
    /// New native launch details remain in local persistence/export only.
    fn for_feedback(&self, account: &str) -> Self {
        let mut report = self.for_account(Some(account));
        for record in &mut report.records {
            if let Detail::Operation { update_launch, .. } = &mut record.detail {
                *update_launch = None;
            }
        }
        report
    }
}

/// Read only fixed settings and window facts; never the settings UI snapshot, keys or task data.
pub(crate) fn runtime_snapshot(app: &tauri::AppHandle) -> RuntimeSnapshot {
    let settings = app
        .try_state::<crate::commands::StorageState>()
        .and_then(|state| {
            let guard = state.inner.try_lock().ok()?;
            let storage = guard.as_ref().ok()?;
            let settings = storage.repo.settings().ok()?;
            let arrange = storage.repo.smart_arrange_preferences().ok();
            Some(RuntimeSettings {
                floating_ball_enabled: Some(settings.floating_ball_enabled),
                floating_ball_skin: match settings.floating_ball_skin.as_str() {
                    "classic" => Some(FloatingSkin::Classic),
                    "xiaomo" => Some(FloatingSkin::Xiaomo),
                    _ => None,
                },
                floating_ball_edge_hide: Some(settings.floating_ball_edge_hide),
                floating_ball_talk: Some(settings.floating_ball_talk),
                floating_ball_open_on: match settings.floating_ball_open_on.as_str() {
                    "hover" => Some(OpenOn::Hover),
                    "click" => Some(OpenOn::Click),
                    _ => None,
                },
                sync_enabled: Some(settings.sync_enabled),
                smart_arrange_enabled: arrange.as_ref().map(|p| p.enabled),
                smart_arrange_source: arrange.as_ref().map(|p| match p.source {
                    pometodo_core::smart_arrange::SmartArrangeSource::Official => {
                        ArrangeSource::Official
                    }
                    pometodo_core::smart_arrange::SmartArrangeSource::Byok => ArrangeSource::Byok,
                }),
                window_level: match settings.window_level.as_str() {
                    "normal" => Some(WindowLevel::Normal),
                    "top" => Some(WindowLevel::Top),
                    _ => None,
                },
                pinned_to_desktop: Some(settings.pinned_to_desktop),
            })
        });
    RuntimeSnapshot {
        settings,
        main: app.get_webview_window("main").map(|w| MainSnapshot {
            visible: w.is_visible().ok(),
            minimized: w.is_minimized().ok(),
            focused: w.is_focused().ok(),
            maximized: w.is_maximized().ok(),
        }),
        floating: app
            .get_webview_window("floating")
            .map(|w| FloatingVisibility {
                visible: w.is_visible().ok(),
            }),
    }
}

fn environment() -> Environment {
    Environment {
        app_version: env!("CARGO_PKG_VERSION").into(),
        os: match std::env::consts::OS {
            "windows" => Platform::Windows,
            "macos" => Platform::Macos,
            "linux" => Platform::Linux,
            _ => Platform::Other,
        },
        os_version: os_version(),
        arch: match std::env::consts::ARCH {
            "x86_64" => Architecture::X86_64,
            "aarch64" => Architecture::Aarch64,
            "x86" => Architecture::X86,
            _ => Architecture::Other,
        },
        webview_version: tauri::webview_version()
            .ok()
            .filter(|value| version_is_safe(value)),
    }
}

impl Store {
    fn load(&mut self) {
        if self.loaded {
            return;
        }
        self.loaded = true;
        if let Some(file) = &self.file {
            if file.exists() {
                self.report = read_report(file);
                self.legacy_coverage_unknown = self.report.coverage.is_none();
            }
        }
    }
    fn refresh_coverage(&mut self) {
        let truncated = self
            .report
            .coverage
            .as_ref()
            .map(|c| c.truncated)
            .unwrap_or(if self.legacy_coverage_unknown {
                None
            } else {
                Some(false)
            });
        self.report.coverage = Some(Coverage {
            captured_at_ms: now_ms(),
            started_at_ms: self.started_at_ms,
            uptime_ms: self
                .began
                .elapsed()
                .as_millis()
                .min(MAX_SAFE_INTEGER as u128) as u64,
            truncated,
            build_id: build_id(option_env!("POMETODO_BUILD_ID")),
        });
    }
    fn write(&mut self) -> Result<(), String> {
        self.refresh_coverage();
        let data = encode(&mut self.report)?;
        if let Some(file) = &self.file {
            let directory = file.parent().ok_or("诊断目录不可用")?;
            std::fs::create_dir_all(directory).map_err(|_| "诊断目录不可用")?;
            std::fs::write(file, data).map_err(|_| "诊断记录保存失败")?;
        }
        Ok(())
    }
}

impl DiagnosticsState {
    #[cfg(test)]
    pub(crate) fn test_report(&self, account: Option<&str>) -> serde_json::Value {
        serde_json::to_value(self.0.lock().unwrap().report.for_account(account)).unwrap()
    }
    fn record(&self, detail: Detail) {
        self.record_owned(detail, None);
    }
    fn record_owned(&self, detail: Detail, owner: Option<String>) {
        let schedule = {
            let Ok(mut store) = self.0.lock() else {
                return;
            };
            store.load();
            if let Detail::Operation {
                operation,
                stage,
                outcome,
                error_code,
                ..
            } = &detail
            {
                let key = (*operation, *stage, owner.clone());
                if *outcome == Outcome::Succeeded {
                    if store.failed.remove(&key).is_none() {
                        return;
                    }
                } else if error_code.is_some() {
                    if !store.failed.contains_key(&key) && store.failed.len() >= MAX_RECORDS {
                        if let Some(oldest) = store
                            .failed
                            .iter()
                            .min_by_key(|(_, at)| *at)
                            .map(|(key, _)| key.clone())
                        {
                            store.failed.remove(&oldest);
                        }
                    }
                    store.failed.insert(key, now_ms());
                }
            }
            if !append(
                &mut store.report,
                Record {
                    recorded_at_ms: now_ms(),
                    detail,
                    owner,
                },
            ) {
                return;
            }
            if store.flush_scheduled {
                false
            } else {
                store.flush_scheduled = true;
                true
            }
        };
        if schedule {
            let state = self.clone();
            tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(Duration::from_secs(2));
                if let Ok(mut store) = state.0.lock() {
                    let _ = store.write();
                    store.flush_scheduled = false;
                }
            });
        }
    }

    fn export_bytes(&self) -> Result<Vec<u8>, String> {
        let mut store = self.0.lock().map_err(|_| "诊断状态不可用")?;
        store.load();
        store.refresh_coverage();
        encode(&mut store.report.for_account(None))
    }

    pub(crate) fn operation(
        &self,
        operation: Operation,
        stage: Stage,
        error: Option<ErrorCode>,
        request_id: Option<&str>,
        owner: Option<&str>,
        began: Instant,
    ) {
        let request_id = request_id
            .filter(|_| owner.is_some())
            .and_then(|id| uuid::Uuid::parse_str(id).ok())
            .map(|id| id.to_string());
        self.record_owned(
            Detail::Operation {
                operation,
                stage,
                outcome: if error.is_some() {
                    Outcome::Failed
                } else {
                    Outcome::Succeeded
                },
                error_code: error,
                request_id,
                duration_ms: Some(began.elapsed().as_millis().min(86_400_000) as u64),
                update_launch: None,
            },
            owner.map(str::to_owned),
        );
    }
    pub(crate) fn flush_best_effort(&self) {
        if let Ok(mut store) = self.0.lock() {
            let _ = store.write();
        }
    }

    pub(crate) fn update_launch_failure(&self, context: UpdateLaunchContext, began: Instant) {
        self.record_owned(
            Detail::Operation {
                operation: Operation::UpdateInstall,
                stage: Stage::Launch,
                outcome: Outcome::Failed,
                error_code: Some(ErrorCode::LaunchFailed),
                request_id: None,
                duration_ms: Some(began.elapsed().as_millis().min(86_400_000) as u64),
                update_launch: Some(context),
            },
            None,
        );
        // A failed launch may be followed immediately by the user exiting.
        self.flush_best_effort();
    }

    /// 主动发送时从同一白名单仓库取快照，不接受外部 JSON 或文件路径。
    #[cfg(feature = "official-services")]
    pub(crate) fn feedback_snapshot(
        &self,
        native: Option<FloatingDiagnosticSnapshot>,
        runtime: RuntimeSnapshot,
        account: &str,
    ) -> Result<serde_json::Value, String> {
        let mut store = self.0.lock().map_err(|_| "诊断状态不可用")?;
        store.load();
        append(
            &mut store.report,
            Record {
                recorded_at_ms: now_ms(),
                detail: Detail::Environment {
                    environment: environment(),
                },
                owner: None,
            },
        );
        if let Some(snapshot) = native {
            append(
                &mut store.report,
                Record {
                    recorded_at_ms: now_ms(),
                    detail: Detail::Floating {
                        reason: FloatDiagnosticReason::Export,
                        snapshot,
                    },
                    owner: None,
                },
            );
        }
        append(
            &mut store.report,
            Record {
                recorded_at_ms: now_ms(),
                detail: Detail::Runtime { snapshot: runtime },
                owner: None,
            },
        );
        store.refresh_coverage();
        let bytes = encode(&mut store.report.for_feedback(account))?;
        serde_json::from_slice(&bytes).map_err(|_| "诊断快照读取失败".into())
    }
}

/// Called once after managing DiagnosticsState. File access and WebView version lookup stay off startup's UI thread.
pub fn install(app: &tauri::AppHandle) {
    let state = app.state::<DiagnosticsState>().inner().clone();
    let file = app
        .path()
        .app_local_data_dir()
        .ok()
        .map(|directory| directory.join("diagnostics").join("technical-v1.json"));
    if let Ok(mut store) = state.0.lock() {
        store.file = file;
    }
    tauri::async_runtime::spawn_blocking(move || {
        state.record(Detail::Environment {
            environment: environment(),
        })
    });
}

/// No free-form text. Repeated native failures are rate-limited in memory, not written every poll.
pub fn record_float(
    app: &tauri::AppHandle,
    reason: FloatDiagnosticReason,
    snapshot: FloatingDiagnosticSnapshot,
) {
    let Some(state) = app.try_state::<DiagnosticsState>() else {
        return;
    };
    let state = state.inner().clone();
    let gate_index = match reason {
        FloatDiagnosticReason::Startup => 0,
        FloatDiagnosticReason::Export => 1,
        FloatDiagnosticReason::StyleCorrected => 2,
        FloatDiagnosticReason::StyleFailed => 3,
        FloatDiagnosticReason::GeometryFailed => 4,
    };
    let now = now_ms();
    // Hit testing polls every 50 ms. Reject repeated events before allocating a background job or touching disk.
    if state.1[gate_index]
        .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |last| {
            (last == 0 || now.saturating_sub(last) >= 30000).then_some(now)
        })
        .is_err()
    {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || {
        state.record(Detail::Floating { reason, snapshot })
    });
}

#[tauri::command]
pub async fn pometodo_diagnostics_record_client(
    app: tauri::AppHandle,
    input: ClientDiagnosticInput,
) -> Result<(), String> {
    let native = matches!(input.reason, ClientDiagnosticReason::FloatingSyncError)
        .then(|| crate::floating::diagnostic_snapshot(&app))
        .flatten();
    let detail = Detail::Client { input };
    if !detail.valid() {
        return Err("诊断字段无效".into());
    }
    let state = app.state::<DiagnosticsState>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.record(detail);
        if let Some(snapshot) = native {
            state.record(Detail::Floating {
                reason: FloatDiagnosticReason::GeometryFailed,
                snapshot,
            });
        }
    })
    .await
    .map_err(|_| "诊断记录未完成")?;
    Ok(())
}

#[derive(Serialize)]
pub struct ExportResult {
    message: String,
}

#[tauri::command]
pub async fn pometodo_diagnostics_export(
    app: tauri::AppHandle,
) -> Result<Option<ExportResult>, String> {
    let native = crate::floating::diagnostic_snapshot(&app);
    let state = app.state::<DiagnosticsState>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(snapshot) = native {
            state.record(Detail::Floating {
                reason: FloatDiagnosticReason::Export,
                snapshot,
            });
        }
    })
    .await
    .map_err(|_| "诊断快照未完成")?;
    let app_copy = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app_copy
            .dialog()
            .file()
            .set_title("导出本地诊断")
            .add_filter("诊断信息", &["json"])
            .set_file_name(format!(
                "PomeTodo-诊断-{}.json",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .blocking_save_file()
    })
    .await
    .map_err(|_| "诊断保存位置选择未完成")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    let destination = selected.into_path().map_err(|_| "请选择本机文件位置")?;
    let state = app.state::<DiagnosticsState>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = state.export_bytes()?;
        std::fs::write(destination, bytes).map_err(|_| "诊断文件保存失败")?;
        Ok(Some(ExportResult {
            message: "诊断文件已保存，可自行查看或分享。".into(),
        }))
    })
    .await
    .map_err(|_| "诊断导出未完成")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_update_launch_context_survives_local_roundtrip_without_paths() {
        let value = serde_json::json!({"schemaVersion":1,"records":[{
            "recordedAtMs":1200,"detail":{"kind":"operation","operation":"update-install",
            "stage":"launch","outcome":"failed","errorCode":"launch-failed",
            "requestId":null,"durationMs":12,"updateLaunch":{"osErrorCode":5,
            "failureClass":"permission-denied","appOnly":true,"existingInstall":true}}
        }]});
        let parsed = serde_json::from_value::<Report>(value.clone());
        assert!(
            parsed.is_ok(),
            "safe native launch context must survive local diagnostics: {:?}",
            parsed.err()
        );
        let report = parsed.unwrap();
        assert!(report.records.iter().all(|r| r.detail.valid()));
        let encoded = serde_json::to_value(report).unwrap();
        assert_eq!(
            encoded["records"][0]["detail"]["updateLaunch"],
            value["records"][0]["detail"]["updateLaunch"]
        );
    }
    #[test]
    fn native_update_launch_is_flushed_locally_but_feedback_keeps_the_old_contract() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("technical.json");
        let state = DiagnosticsState::default();
        state.0.lock().unwrap().file = Some(file.clone());
        state.update_launch_failure(
            UpdateLaunchContext {
                os_error_code: Some(32),
                failure_class: UpdateLaunchFailureClass::SharingViolation,
                app_only: true,
                existing_install: true,
            },
            Instant::now(),
        );
        let saved: serde_json::Value =
            serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        assert_eq!(
            saved["records"][0]["detail"]["updateLaunch"]["osErrorCode"],
            32
        );
        let mut report = state
            .0
            .lock()
            .unwrap()
            .report
            .for_feedback("fictional-account");
        let feedback: serde_json::Value =
            serde_json::from_slice(&encode(&mut report).unwrap()).unwrap();
        let detail = feedback["records"][0]["detail"].as_object().unwrap();
        assert_eq!(detail.len(), 7);
        assert!(!detail.contains_key("updateLaunch"));
        assert_eq!(detail["errorCode"], "launch-failed");
        assert_eq!(detail["operation"], "update-install");
        assert!(state.test_report(None)["records"][0]["detail"]
            .get("updateLaunch")
            .is_some());
    }
    #[test]
    fn native_update_launch_accepts_old_reports_and_rejects_unbounded_or_misplaced_context() {
        let old = serde_json::json!({"schemaVersion":1,"records":[{
            "recordedAtMs":1200,"detail":{"kind":"operation","operation":"update-install",
            "stage":"launch","outcome":"failed","errorCode":"launch-failed",
            "requestId":null,"durationMs":12}
        }]});
        let parsed: Report = serde_json::from_value(old.clone()).unwrap();
        assert!(parsed.records[0].detail.valid());
        assert_eq!(serde_json::to_value(parsed).unwrap(), old);
        let mut extended = old;
        extended["records"][0]["detail"]["updateLaunch"] = serde_json::json!({
            "osErrorCode":5,"failureClass":"permission-denied","appOnly":false,"existingInstall":false});
        let mut misplaced = extended.clone();
        misplaced["records"][0]["detail"]["stage"] = "parse".into();
        let report: Report = serde_json::from_value(misplaced).unwrap();
        assert!(!report.records[0].detail.valid());
        for (field, bad) in [
            ("osErrorCode", serde_json::json!(-1)),
            ("osErrorCode", serde_json::json!(4294967296u64)),
            ("osErrorCode", serde_json::json!(5.5)),
            ("failureClass", serde_json::json!("C:/private")),
            ("appOnly", serde_json::json!("private")),
            ("path", serde_json::json!("C:/private")),
        ] {
            let mut invalid = extended.clone();
            invalid["records"][0]["detail"]["updateLaunch"][field] = bad;
            assert!(
                serde_json::from_value::<Report>(invalid).is_err(),
                "unexpected field accepted: {field}"
            );
        }
    }
    #[test]
    fn different_native_update_launch_codes_are_not_deduplicated_as_the_same_failure() {
        let state = DiagnosticsState::default();
        for code in [5, 32, 5] {
            state.update_launch_failure(
                UpdateLaunchContext {
                    os_error_code: Some(code),
                    failure_class: if code == 5 {
                        UpdateLaunchFailureClass::PermissionDenied
                    } else {
                        UpdateLaunchFailureClass::SharingViolation
                    },
                    app_only: false,
                    existing_install: true,
                },
                Instant::now(),
            );
        }
        let report = state.test_report(None);
        let codes: Vec<_> = report["records"]
            .as_array()
            .unwrap()
            .iter()
            .map(|record| {
                record["detail"]["updateLaunch"]["osErrorCode"]
                    .as_u64()
                    .unwrap()
            })
            .collect();
        assert_eq!(codes, vec![5, 32]);
    }
    #[test]
    fn operation_request_ids_are_canonical_and_require_a_known_owner() {
        let expected = "12345678-1234-4234-8234-123456789abc";
        for id in [
            "12345678123442348234123456789abc",
            "urn:uuid:12345678-1234-4234-8234-123456789abc",
        ] {
            let state = DiagnosticsState::default();
            state.operation(
                Operation::OfficialExtract,
                Stage::Request,
                Some(ErrorCode::Network),
                Some(id),
                Some("a"),
                Instant::now(),
            );
            let report = state.test_report(Some("a"));
            assert_eq!(report["records"][0]["detail"]["requestId"], expected);
            let mut detail = state.0.lock().unwrap().report.records[0].detail.clone();
            if let Detail::Operation { request_id, .. } = &mut detail {
                *request_id = Some(id.into());
            }
            assert!(
                !detail.valid(),
                "noncanonical persisted IDs must not reach the API"
            );
        }
        let state = DiagnosticsState::default();
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            Some(ErrorCode::Network),
            Some(expected),
            None,
            Instant::now(),
        );
        assert!(state.test_report(None)["records"][0]["detail"]["requestId"].is_null());
    }
    #[test]
    fn interleaved_account_failures_each_keep_their_own_recovery_and_are_bounded() {
        let state = DiagnosticsState::default();
        for owner in ["a", "b"] {
            state.operation(
                Operation::OfficialExtract,
                Stage::Request,
                Some(ErrorCode::Timeout),
                None,
                Some(owner),
                Instant::now(),
            );
        }
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            None,
            None,
            Some("a"),
            Instant::now(),
        );
        assert_eq!(
            state.test_report(Some("a"))["records"]
                .as_array()
                .unwrap()
                .len(),
            3
        );
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            None,
            None,
            Some("b"),
            Instant::now(),
        );
        assert_eq!(
            state.test_report(Some("b"))["records"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        for i in 0..100 {
            state.operation(
                Operation::OfficialExtract,
                Stage::Request,
                Some(ErrorCode::Network),
                None,
                Some(&format!("synthetic-{i}")),
                Instant::now(),
            );
        }
        assert!(state.0.lock().unwrap().failed.len() <= MAX_RECORDS);
    }
    #[test]
    fn latest_state_replaces_prior_surface_state_without_truncation() {
        let input = |docked: &str| {
            serde_json::from_value::<ClientDiagnosticInput>(serde_json::json!({"reason":"state-change","surface":"floating","metrics":{"sampleTarget":"root","dpr":1,"viewportWidth":900,"viewportHeight":700,"viewportScale":1,"fontFamily":"system","fontSize":15,"fontWeight":400,"lineHeight":20,"effectiveOpacity":1,"listMaskApplied":false,"fontFaceSetStatus":"loaded","fontFaceCheck":null,"uiState":{"displayMode":null,"docked":docked,"peekOut":false,"dragging":false,"expanded":false}}})).unwrap()
        };
        let mut report = Report::default();
        assert!(append(
            &mut report,
            Record {
                recorded_at_ms: 1000,
                detail: Detail::Client {
                    input: input("left")
                },
                owner: None
            }
        ));
        assert!(append(
            &mut report,
            Record {
                recorded_at_ms: 1001,
                detail: Detail::Client {
                    input: input("none")
                },
                owner: None
            }
        ));
        assert_eq!(report.records.len(), 1);
        assert_eq!(
            serde_json::to_value(&report).unwrap()["records"][0]["detail"]["input"]["metrics"]
                ["uiState"]["docked"],
            "none"
        );
        assert!(report
            .coverage
            .as_ref()
            .is_none_or(|c| c.truncated != Some(true)));
        let mut full = Report::default();
        for i in 0..64 {
            append(&mut full, record(i * 30000));
        }
        assert!(append(
            &mut full,
            Record {
                recorded_at_ms: 2_000_000,
                detail: Detail::Client {
                    input: input("none")
                },
                owner: None
            }
        ));
        assert_eq!(
            full.records.len(),
            64,
            "first current-state snapshot still obeys the shared cap"
        );
    }
    #[test]
    fn operation_recovery_is_immediate_and_account_isolated() {
        let state = DiagnosticsState::default();
        let id = "12345678-1234-4234-8234-123456789abc";
        let report = || state.0.lock().unwrap().report.clone();
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            None,
            Some(id),
            Some("a"),
            Instant::now(),
        );
        assert_eq!(report().records.len(), 0, "ordinary success is not a log");
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            Some(ErrorCode::Timeout),
            Some(id),
            Some("a"),
            Instant::now(),
        );
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            Some(ErrorCode::Timeout),
            Some(id),
            Some("a"),
            Instant::now(),
        );
        assert_eq!(report().records.len(), 1, "repeated failure is bounded");
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            None,
            None,
            Some("b"),
            Instant::now(),
        );
        assert_eq!(
            report().records.len(),
            1,
            "another account cannot recover the failure"
        );
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            None,
            Some(id),
            Some("a"),
            Instant::now(),
        );
        assert_eq!(report().records.len(), 2);
        state.operation(
            Operation::OfficialExtract,
            Stage::Request,
            Some(ErrorCode::Timeout),
            Some(id),
            Some("a"),
            Instant::now(),
        );
        assert_eq!(
            report().records.len(),
            3,
            "a new failure after recovery must not be hidden"
        );
        assert_eq!(
            serde_json::to_value(report().for_account(Some("a"))).unwrap()["records"][0]["detail"]
                ["requestId"],
            id
        );
        for account in [None, Some("b")] {
            let text = serde_json::to_string(&report().for_account(account)).unwrap();
            assert!(!text.contains(id));
            assert!(!text.contains("owner"));
        }
        let restored: Report =
            serde_json::from_value(serde_json::to_value(report()).unwrap()).unwrap();
        assert!(
            !serde_json::to_string(&restored.for_account(Some("a")))
                .unwrap()
                .contains(id),
            "disk has no trusted owner"
        );
    }
    #[test]
    fn coverage_retains_legacy_uncertainty_and_marks_real_trimming() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("legacy.json");
        std::fs::write(&file, br#"{"schemaVersion":1,"records":[]}"#).unwrap();
        let state = DiagnosticsState::default();
        state.0.lock().unwrap().file = Some(file);
        let value: serde_json::Value =
            serde_json::from_slice(&state.export_bytes().unwrap()).unwrap();
        assert!(value["coverage"]["truncated"].is_null());
        for i in 0..70 {
            let mut store = state.0.lock().unwrap();
            append(&mut store.report, record(i * 30000));
        }
        let value: serde_json::Value =
            serde_json::from_slice(&state.export_bytes().unwrap()).unwrap();
        assert_eq!(value["coverage"]["truncated"], true);
        assert_eq!(value["records"].as_array().unwrap().len(), 64);
        assert!(build_id(Some("00112233445566778899aabbccddeeff")).is_some());
        for bad in ["C:/private", "001122AABB", "secret=foo", "a"] {
            assert!(build_id(Some(bad)).is_none());
        }
    }
    #[test]
    fn incremental_report_contract_accepts_bounded_results_runtime_and_ui_state() {
        let value = serde_json::json!({"schemaVersion":1,"coverage":{
            "capturedAtMs":2000,"startedAtMs":1000,"uptimeMs":1000,"truncated":null,"buildId":null
        },"records":[
            {"recordedAtMs":1200,"detail":{"kind":"operation","operation":"official-extract","stage":"request","outcome":"failed","errorCode":"timeout","requestId":"12345678-1234-4234-8234-123456789abc","durationMs":5000}},
            {"recordedAtMs":1300,"detail":{"kind":"runtime","snapshot":{"settings":{"floatingBallEnabled":true,"floatingBallSkin":"xiaomo","floatingBallEdgeHide":false,"floatingBallTalk":true,"floatingBallOpenOn":"click","syncEnabled":false,"smartArrangeEnabled":true,"smartArrangeSource":"official","windowLevel":"normal","pinnedToDesktop":false},"main":{"visible":false,"minimized":false,"focused":false,"maximized":false},"floating":{"visible":true}}}},
            {"recordedAtMs":1400,"detail":{"kind":"client","input":{"reason":"state-change","surface":"floating","metrics":{"sampleTarget":"root","dpr":1,"viewportWidth":900,"viewportHeight":700,"viewportScale":1,"fontFamily":"system","fontSize":15,"fontWeight":400,"lineHeight":20,"effectiveOpacity":1,"listMaskApplied":false,"fontFaceSetStatus":"loaded","fontFaceCheck":null,"uiState":{"displayMode":null,"docked":"none","peekOut":false,"dragging":false,"expanded":false}}}}}
        ]});
        let parsed = serde_json::from_value::<Report>(value.clone());
        assert!(
            parsed.is_ok(),
            "frozen incremental contract must deserialize: {:?}",
            parsed.err()
        );
        let report = parsed.unwrap();
        assert!(report.records.iter().all(|r| r.detail.valid()));
        let mut private = value.clone();
        private["records"][1]["detail"]["snapshot"]["settings"]["directory"] =
            serde_json::json!("private");
        assert!(serde_json::from_value::<Report>(private).is_err());
        let mut raw = value;
        raw["records"][0]["detail"]["errorCode"] =
            serde_json::json!("raw server error with content");
        assert!(serde_json::from_value::<Report>(raw).is_err());
    }
    #[test]
    fn architecture_uses_the_feedback_contract_spelling() {
        let names = [
            (Architecture::X86_64, "x86_64"),
            (Architecture::Aarch64, "aarch64"),
            (Architecture::X86, "x86"),
            (Architecture::Other, "other"),
        ];
        for (arch, expected) in names {
            let value = serde_json::to_value(Environment {
                app_version: "0.2.8".into(),
                os: Platform::Windows,
                os_version: Some("10.0.26200".into()),
                arch,
                webview_version: Some("141.0.3537.71".into()),
            })
            .unwrap();
            assert_eq!(value["arch"], expected);
        }
    }

    #[test]
    fn legacy_architecture_records_are_preserved_and_exported_canonically() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("technical-v1.json");
        let original = serde_json::json!({ "schemaVersion": 1, "records": [{
            "recordedAtMs": 1000, "detail": { "kind": "environment", "environment": {
                "appVersion": "0.2.8", "os": "windows", "osVersion": "10.0.26200",
                "arch": "x86-64", "webviewVersion": "141.0.3537.71"
            } }
        }] });
        std::fs::write(&file, serde_json::to_vec(&original).unwrap()).unwrap();
        let mut report = read_report(&file);
        assert_eq!(report.records.len(), 1);
        let serialized: serde_json::Value =
            serde_json::from_slice(&encode(&mut report).unwrap()).unwrap();
        assert_eq!(
            serialized["records"][0]["detail"]["environment"]["arch"],
            "x86_64"
        );
        let canonical: Report = serde_json::from_value(serialized).unwrap();
        assert_eq!(canonical.records.len(), 1);
    }

    fn record(time: u64) -> Record {
        Record {
            recorded_at_ms: time,
            owner: None,
            detail: Detail::Floating {
                reason: FloatDiagnosticReason::StyleCorrected,
                snapshot: FloatingDiagnosticSnapshot {
                    actual_ignore: Some(false),
                    cached_ignore: false,
                    center_x: 100.0,
                    center_y: 100.0,
                    scale: 1.75,
                    origin_x: 0.0,
                    origin_y: 0.0,
                    width: 3840.0,
                    height: 2160.0,
                    pointer_active: false,
                    expanded: false,
                    style_repairs: 0,
                    style_failures: 0,
                    last_style_error: None,
                },
            },
        }
    }
    #[cfg(target_os = "windows")]
    #[test]
    fn windows_build_is_only_three_numeric_version_components() {
        let version = os_version().expect("RtlGetVersion should be available on supported Windows");
        assert!(os_version_is_safe(&version));
        assert!(!os_version_is_safe("10.0.26200 private text"));
        assert!(!os_version_is_safe("10..26200"));
        assert!(!os_version_is_safe("10.0.26200.1"));
        eprintln!("numeric Windows version: {version}");
    }
    #[test]
    fn records_are_bounded_and_identical_reason_is_rate_limited() {
        let mut report = Report::default();
        assert!(append(&mut report, record(1000)));
        assert!(!append(&mut report, record(1001)));
        for index in 1..100 {
            assert!(append(&mut report, record(1000 + index * 30000)));
        }
        assert_eq!(report.records.len(), MAX_RECORDS);
        assert!(encode(&mut report).unwrap().len() <= MAX_BYTES);
    }
    #[test]
    fn persisted_unknown_fields_and_oversized_files_are_not_exported() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("diagnostics.json");
        let mut report = Report {
            schema_version: 1,
            records: vec![record(1000)],
            coverage: None,
        };
        std::fs::write(&file, encode(&mut report).unwrap()).unwrap();
        assert_eq!(read_report(&file).records.len(), 1);
        let mut changed = serde_json::to_value(&report).unwrap();
        changed["records"][0]["privateText"] = serde_json::json!("must never escape");
        std::fs::write(&file, serde_json::to_vec(&changed).unwrap()).unwrap();
        assert!(read_report(&file).records.is_empty());
        std::fs::write(&file, vec![b' '; MAX_BYTES + 1]).unwrap();
        assert!(read_report(&file).records.is_empty());
    }
    #[test]
    fn arbitrary_client_strings_and_invalid_geometry_are_rejected() {
        let mut value = serde_json::json!({"reason":"startup","surface":"main","metrics":{
            "sampleTarget":"task-title",
            "dpr":1.75,"viewportWidth":460,"viewportHeight":800,"viewportScale":1,
            "fontFamily":"misans","fontSize":15,"fontWeight":550,"lineHeight":21,
            "effectiveOpacity":1,"listMaskApplied":true,"fontFaceSetStatus":"loaded","fontFaceCheck":true
        }});
        let input: ClientDiagnosticInput = serde_json::from_value(value.clone()).unwrap();
        assert!(Detail::Client { input }.valid());
        let mut outside = value.clone();
        outside["metrics"]["effectiveOpacity"] = serde_json::json!(1.01);
        let input: ClientDiagnosticInput = serde_json::from_value(outside).unwrap();
        assert!(!Detail::Client { input }.valid());
        value["metrics"]["fontFamily"] = serde_json::json!("customer private string");
        assert!(serde_json::from_value::<ClientDiagnosticInput>(value).is_err());
        let mut invalid = record(1000);
        if let Detail::Floating { snapshot, .. } = &mut invalid.detail {
            snapshot.center_x = f64::INFINITY;
        }
        assert!(!append(&mut Report::default(), invalid));
        assert!(!version_is_safe("C:\\Users\\someone\\private"));
        assert!(!version_is_safe("account=secret"));
        assert!(version_is_safe("154.0.4258.62"));
    }
    #[test]
    fn export_initializes_existing_records_before_appending_current_snapshot() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("technical-v1.json");
        let mut original = Report {
            schema_version: 1,
            records: vec![record(1000)],
            coverage: None,
        };
        std::fs::write(&file, encode(&mut original).unwrap()).unwrap();
        let state = DiagnosticsState::default();
        state.0.lock().unwrap().file = Some(file);
        {
            let mut store = state.0.lock().unwrap();
            store.load();
            assert!(append(&mut store.report, record(31000)));
        }
        let json = state.export_bytes().unwrap();
        let report: Report = serde_json::from_slice(&json).unwrap();
        assert_eq!(report.records.len(), 2);
        let text = String::from_utf8(json).unwrap();
        assert!(!text.contains("technical-v1.json"));
        assert!(!text.contains(&directory.path().display().to_string()));
    }
}
