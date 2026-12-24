//! 语义模型三件套的**首启后台下载**（「接管搜索框」唯一缺的生产能力）。
//!
//! 为什么要有这一份：`tauri.conf.json` 里 `bundle.active: false`、没有 resources，
//! 三件套（`model.onnx`／`tokenizer.json`／`onnxruntime.dll`）今天全靠人工拷进数据目录。
//! 真实用户装完包之后 [`crate::semantic::resolve_home`] 返回 `None`，
//! `pometodo_semantic_search` 直接报「本机还没有就绪的语义模型」，整套能力等于不存在。
//!
//! 口径（照 `updates.rs` 那套已经验收过的下载范式，不另起一套）：
//! - **一份清单 + 三个文件**，逐个校验、逐个原子落盘；不打包 zip、不新增任何 crate 依赖。
//! - 清单与文件都走官方渠道自己的 `DOWNLOAD_PATH` 前缀（official／byok 渠道隔离，与安装包同一思路），
//!   并且只允许 `https://community-no-update.invalid{DOWNLOAD_PATH}semantic/{MODEL_ID}/` 那一段路径。
//! - 每个文件先写 `目标名.part`，边下边算 sha256；超出清单声明的大小**立刻中止并删掉临时文件**；
//!   校验通过才 `rename` 原子替换；已存在且 sha 匹配的文件跳过不重下。
//! - 同一进程只允许一份下载在跑（[`claim_run`]），并发调用直接拿「正在准备中」的同一份结果。
//! - 全程离线友好：任何失败（断网、超时、校验不过、磁盘写不进）都只记下原因，
//!   不把错误抛给搜索那条链——搜索在没有模型时本来就是按关键字走，这一点不能因为下载失败而变。
//!
//! 三个文件的**下载顺序是固定的：dll 在最前**。因为 `complete_home` 只看 `model.onnx` +
//! `tokenizer.json`，dll 先落盘才能保证「目录看起来齐了」的那一刻 dll 已经在位，
//! 于是 [`crate::semantic::ensure_ort`] 永远不会在拿不到 dll 的情况下消耗掉那次一次性 commit
//! （细节见那条评论，2026-09-26 补这块时确认的坑）。

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::distribution::DOWNLOAD_PATH;
use crate::semantic::{model_dir, resolve_home, DYLIB_FILE, MODEL_ID, ONNX_FILE, TOKENIZER_FILE};

/// 清单本身的上限（与安装平台的 `MAX_MANIFEST_BYTES` 同一量级：三份 sha 十六进制串也用不了多少）。
const MAX_MANIFEST_BYTES: usize = 64 * 1024;
/// 单文件大小上限。开发侧 2026-09-26 实测三处数据目录里的这份文件字节完全一致：
/// `model.onnx` 24,010,842／`tokenizer.json` 439,125／`onnxruntime.dll` 12,418,080（合计约 35 MiB），
/// 上限各留约一倍余量。清单再「合法」也不许越界下载——这是防「服务器被换了个大文件」的最后一道。
const MAX_MODEL_BYTES: u64 = 32 * 1024 * 1024;
const MAX_TOKENIZER_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DYLIB_BYTES: u64 = 24 * 1024 * 1024;
/// 清单一次请求的总超时；单个文件最长 5 分钟（35 兆合计，慢网下宁可慢，也不要半途而废）。
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(20);
const FILE_TIMEOUT: Duration = Duration::from_secs(300);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const READ_CHUNK: usize = 64 * 1024;
/// 必需文件集合：一个不多一个不少，恰好三个。
const REQUIRED_FILES: [&str; 3] = [DYLIB_FILE, ONNX_FILE, TOKENIZER_FILE];

/// 三个文件与清单共用的那一段路径前缀：**要改只改这一处**。
/// 沿用安装平台的渠道隔离（official 与 byok 各走自己的 `DOWNLOAD_PATH`），
/// 再挂一层以模型 id 命名的目录：换模型口径＝换一份新清单，旧客户端不会被喂到新文件。
fn asset_prefix() -> String {
    format!("{DOWNLOAD_PATH}semantic/{MODEL_ID}/")
}

/// 清单的固定地址。
pub fn manifest_url() -> String {
    format!("https://community-no-update.invalid{}manifest.json", asset_prefix())
}

fn byte_cap(name: &str) -> Option<u64> {
    match name {
        ONNX_FILE => Some(MAX_MODEL_BYTES),
        TOKENIZER_FILE => Some(MAX_TOKENIZER_BYTES),
        DYLIB_FILE => Some(MAX_DYLIB_BYTES),
        _ => None,
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    name: String,
    url: String,
    sha256: String,
    byte_length: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    ok: bool,
    product: String,
    model: String,
    files: Vec<FileEntry>,
}

/// 校验通过的下载计划：恰好三条，顺序固定（dll 在最前，见模块头）。
type Plan = Vec<FileEntry>;

/// 给状态命令与准备命令共用的返回形状。
/// `prepare_state`：`none`（这台机器还没试过）／`preparing`／`ready`／`failed`。
/// 只**新增**字段，`modelReady` 等原有字段的名称与含义由 `pometodo_semantic_status` 保持不动。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareReport {
    pub prepare_state: &'static str,
    pub prepare_reason: Option<String>,
    pub model_ready: bool,
}

/// 同一进程只允许一份下载在跑。
static RUNNING: AtomicBool = AtomicBool::new(false);
/// 一个进程只自动试一次：断网开机不该因为切换页面就反复撞 35 兆。
static ATTEMPTED: AtomicBool = AtomicBool::new(false);
/// 最近一次失败原因（成功之后清空），只给界面当解释用。
static LAST_FAILURE: Mutex<Option<String>> = Mutex::new(None);

struct RunGuard;
impl Drop for RunGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

fn claim_run() -> Option<RunGuard> {
    RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .ok()
        .map(|_| RunGuard)
}

fn claim_first_attempt() -> bool {
    !ATTEMPTED.swap(true, Ordering::AcqRel)
}

fn set_last_failure(reason: Option<String>) {
    if let Ok(mut guard) = LAST_FAILURE.lock() {
        *guard = reason;
    }
}

/// 当前这台机器的准备状态。**不碰网络、不写盘**，所以状态命令可以随便调。
pub fn report(app_data: Option<&Path>) -> PrepareReport {
    let model_ready = resolve_home(app_data).is_some();
    let preparing = RUNNING.load(Ordering::Acquire);
    let failure = LAST_FAILURE.lock().map(|guard| guard.clone()).unwrap_or_default();
    let prepare_state = if preparing {
        "preparing"
    } else if model_ready {
        "ready"
    } else if failure.is_some() {
        "failed"
    } else {
        "none"
    };
    PrepareReport {
        prepare_state,
        // 已经就绪或正在准备时不把旧失败原因再摆出来，否则界面会一直显示一句过期话。
        prepare_reason: if preparing || model_ready { None } else { failure },
        model_ready,
    }
}

fn client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .connect_timeout(CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("PomeTodo/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "无法建立模型下载连接".into())
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// 清单里每个文件必须来自这一处前缀：https + 官方站 + 443 + 无凭据/query/fragment +
/// 路径字符白名单，并且**文件名就是路径最后一段**。
/// 规则照抄 `updates.rs` 的 `allowed_download_url`，只有一处刻意的不同：
/// 这里不收 `.exe`——安装包那条 `.exe` 限制留在原处、一个字都没放宽（见 `updates/tests.rs`）。
fn allowed_asset_url(value: &str, name: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    let prefix = asset_prefix();
    url.scheme() == "https"
        && url.host_str() == Some("community-no-update.invalid")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path().starts_with(&prefix)
        && url.path().ends_with(&format!("/{name}"))
        && !url.path().contains("..")
        && url.path().bytes().all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
}

fn valid_entry(entry: &FileEntry) -> bool {
    let Some(cap) = byte_cap(&entry.name) else {
        return false; // 清单里出现了不认识的第三个名字：必需集之外的东西一律不收
    };
    entry.byte_length > 0
        && entry.byte_length <= cap
        && is_sha256(&entry.sha256)
        && allowed_asset_url(&entry.url, &entry.name)
}

fn parse_manifest(body: &str) -> Result<Plan, String> {
    if body.len() > MAX_MANIFEST_BYTES {
        return Err("模型清单过大".into());
    }
    let manifest: Manifest =
        serde_json::from_str(body.trim_start_matches('\u{feff}')).map_err(|_| "模型清单无效")?;
    // 恰好三件套：少一个装不起来，多一个就是有人在往这台机器的模型目录里塞别的东西。
    if !manifest.ok
        || manifest.product != "pometodo"
        || manifest.model != MODEL_ID
        || manifest.files.len() != REQUIRED_FILES.len()
    {
        return Err("模型清单校验失败".into());
    }
    // 按固定角色取条目，取出来的顺序就是下载顺序（`REQUIRED_FILES`：dll 在最前）。
    let mut picked = Plan::with_capacity(REQUIRED_FILES.len());
    for name in REQUIRED_FILES {
        let mut matches = manifest.files.iter().filter(|entry| entry.name == name);
        let entry = matches
            .next()
            .ok_or_else(|| format!("模型清单缺少 {name}"))?;
        if matches.next().is_some() {
            return Err(format!("模型清单里的 {name} 不止一条"));
        }
        if !valid_entry(entry) {
            return Err(format!("{name} 的清单条目不合格"));
        }
        picked.push(entry.clone());
    }
    Ok(picked)
}

/// 已经在那儿的文件是否就是清单要的那一份（大小＋sha256 两道都对上才算）。
/// 读不动／超大小一律当「不算数」，交给下面重下一次，而不是就地认账。
fn already_there(path: &Path, entry: &FileEntry) -> bool {
    let Ok(mut file) = OpenOptions::new().read(true).open(path) else {
        return false;
    };
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buffer = vec![0u8; READ_CHUNK];
    loop {
        let count = match file.read(&mut buffer) {
            Ok(count) => count,
            Err(_) => return false,
        };
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > entry.byte_length {
            return false;
        }
        hasher.update(&buffer[..count]);
    }
    total == entry.byte_length
        && format!("{:x}", hasher.finalize()).eq_ignore_ascii_case(&entry.sha256)
}

fn download_entry(http: &reqwest::blocking::Client, entry: &FileEntry, dir: &Path) -> Result<bool, String> {
    let target = dir.join(&entry.name);
    if already_there(&target, entry) {
        return Ok(false); // 跳过不重下（断点续跑的粗版：重启后只补还缺的那几件）
    }
    let part = dir.join(format!("{}.part", entry.name));
    // 上一轮崩在这里留下的半成品不作数：删掉重下，绝不拿半份文件去 rename。
    let _ = fs::remove_file(&part);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&part)
        .map_err(|_| format!("{} 放不下", entry.name))?;
    let result = stream_into(http, entry, &mut file);
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(&part);
        return Err(error);
    }
    // 原子替换：只有校验通过的 `.part` 才会占用正式名字。
    fs::rename(&part, &target).map_err(|_| format!("{} 落盘失败", entry.name))?;
    Ok(true)
}

fn stream_into(
    http: &reqwest::blocking::Client,
    entry: &FileEntry,
    file: &mut fs::File,
) -> Result<(), String> {
    let mut response = http
        .get(&entry.url)
        .send()
        .map_err(|_| format!("{} 下不下来 检查网络", entry.name))?;
    if !response.status().is_success() {
        return Err(format!("模型服务暂时取不到 {} 文件", entry.name));
    }
    if response
        .content_length()
        .is_some_and(|size| size != entry.byte_length)
    {
        return Err(format!("{} 大小与清单不符", entry.name));
    }
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buffer = vec![0u8; READ_CHUNK];
    loop {
        let count = response
            .read(&mut buffer)
            .map_err(|_| format!("{} 下到一半断了", entry.name))?;
        if count == 0 {
            break;
        }
        total += count as u64;
        // 超限立刻中止（上层删档）：服务器改口多发一个字节也不许写进用户磁盘。
        if total > entry.byte_length {
            return Err(format!("{} 比清单声明的还大", entry.name));
        }
        file.write_all(&buffer[..count])
            .map_err(|_| format!("{} 写不进去 磁盘可能满了", entry.name))?;
        hasher.update(&buffer[..count]);
    }
    file.sync_all()
        .map_err(|_| format!("{} 没存住", entry.name))?;
    let digest = format!("{:x}", hasher.finalize());
    if total != entry.byte_length || !digest.eq_ignore_ascii_case(&entry.sha256) {
        return Err(format!("{} 校验没过", entry.name));
    }
    Ok(())
}

/// 按计划把三件套落到 `dir`（返回真的下载了几件）。不做任何状态记账，便于单测直接驱动。
fn run_plan(
    http: &reqwest::blocking::Client,
    plan: &[FileEntry],
    dir: &Path,
) -> Result<usize, String> {
    let mut downloaded = 0usize;
    for entry in plan {
        if download_entry(http, entry, dir)? {
            downloaded += 1;
        }
    }
    Ok(downloaded)
}

/// 取清单并校验：清单用短超时（20 秒）那一条连接，断网的机器不该为一份 JSON 等五分钟。
fn fetch_manifest(http: &reqwest::blocking::Client) -> Result<Plan, String> {
    let response = http
        .get(manifest_url())
        .send()
        .map_err(|_| "拿不到模型清单 检查网络".to_string())?;
    if !response.status().is_success() {
        return Err("模型清单服务暂不可用".into());
    }
    // 上限之外多读一个字节就够判定「过长」，不把无界响应灌进内存。
    let bytes = response
        .take(MAX_MANIFEST_BYTES as u64 + 1)
        .bytes()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "模型清单读不完".to_string())?;
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err("模型清单过大".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "模型清单编码无效".to_string())?;
    parse_manifest(&text)
}

/// 完整一次准备：取清单 → 逐个校验下载 → 记状态。**任何失败都不往外抛 panic，只回原因**。
fn prepare_with(
    app_data: &Path,
    manifest_http: &reqwest::blocking::Client,
    file_http: &reqwest::blocking::Client,
) -> PrepareReport {
    // 闸门要一直握着：`if claim_run().is_none()` 那种写法会把临时守卫立刻丢掉，
    // 于是整段下载期间别人还能再进来一份。
    let Some(_guard) = claim_run() else {
        // 已经有另一条调用在下了：不重复下，直接回同一份「正在准备中」。
        return report(Some(app_data));
    };
    let dir = model_dir(app_data);
    let outcome = (|| -> Result<usize, String> {
        // 先把目录建出来：磁盘写不进的机器要在敲服务器门之前就知道。
        fs::create_dir_all(&dir).map_err(|_| "模型目录创建失败 磁盘可能写不进".to_string())?;
        let plan = fetch_manifest(manifest_http)?;
        run_plan(file_http, &plan, &dir)
    })();
    match outcome {
        Ok(_) => set_last_failure(None),
        Err(reason) => set_last_failure(Some(reason)),
    }
    report(Some(app_data))
}

/// 生产入口：建自己的连接，跑一次准备。调用方必须在 `spawn_blocking` 里（见命令）。
pub fn prepare(app_data: &Path) -> PrepareReport {
    // Community must not contact the private distribution channel even in a lab build.
    if crate::runtime_profile::COMMUNITY_PREVIEW {
        return report(Some(app_data));
    }
    let manifest_http = match client(MANIFEST_TIMEOUT) {
        Ok(http) => http,
        Err(reason) => {
            set_last_failure(Some(reason));
            return report(Some(app_data));
        }
    };
    let file_http = match client(FILE_TIMEOUT) {
        Ok(http) => http,
        Err(reason) => {
            set_last_failure(Some(reason));
            return report(Some(app_data));
        }
    };
    prepare_with(app_data, &manifest_http, &file_http)
}

/// 「开始准备（下载）」：只在真正下载结束后 resolve，界面在途期间显示准备中。
/// 是否该调这条命令由前端那唯一的归属判定决定（`searchGuessAllowed` 那条线），这里不再判一次。
#[tauri::command]
pub async fn pometodo_semantic_prepare(
    app: tauri::AppHandle,
) -> Result<PrepareReport, String> {
    crate::commands::with_storage(app, move |storage| {
        let directory = storage.profile_directory.clone();
        if !claim_first_attempt() {
            return Ok(report(Some(directory.as_path())));
        }
        Ok(prepare(&directory))
    })
    .await
}

#[cfg(test)]
mod tests;
