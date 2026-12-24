use crate::{
    ai_extract::{self, ExtractionContext, ExtractionWarning, InputKind, ParsedExtraction},
    ai_http::AiHttp,
    commands::StorageState,
    diagnostics::{DiagnosticsState, ErrorCode, Operation, Stage},
};
use base64::Engine;
use image::ImageEncoder;
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};
use std::time::Instant;
use tauri::Manager;

const MAX_CLIPBOARD_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_CLIPBOARD_IMAGE_PIXELS: u64 = 32_000_000;
const MAX_CLIPBOARD_ATTACHMENT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionDraft {
    attachment_paths: Vec<String>,
    /// 无任务但识别到明确对象时保留的联系人。
    customer_name: Option<String>,
    /// 提炼出的要点摘要（无明确待办任务时由 AI 整理填充）。
    note: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum RecognitionResult {
    Ai {
        draft: AiDraft,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
    Local {
        draft: RecognitionDraft,
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        failure: Option<bool>,
    },
    Empty {
        message: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDraft {
    customer_name: Option<String>,
    title: String,
    note: Option<String>,
    received_at: Option<String>,
    due_at: Option<String>,
    attachment_paths: Vec<String>,
}

fn finish_recognition(
    local: RecognitionDraft,
    extracted: Result<Option<ParsedExtraction>, String>,
    message: Option<String>,
) -> RecognitionResult {
    match extracted {
        Ok(Some(parsed)) => {
            let title = parsed.title.as_deref().map(str::trim).unwrap_or_default();
            // 无明确待办任务：不生成待办，只把 AI 提炼的要点摘要放进备注，保留截图。
            if title.is_empty() {
                let summary_message = "已读取内容，暂未识别出可整理的待办内容；关键信息已填入备注";
                return RecognitionResult::Local {
                    draft: RecognitionDraft {
                        attachment_paths: local.attachment_paths,
                        customer_name: parsed.customer_name,
                        note: parsed.note,
                    },
                    message: message
                        .map(|notice| format!("{notice}；{summary_message}"))
                        .unwrap_or_else(|| summary_message.into()),
                    failure: None,
                };
            }
            let mut warnings = Vec::new();
            if parsed
                .warnings
                .contains(&ExtractionWarning::InvalidReceivedDate)
            {
                warnings.push("接收日期需核对");
            }
            if parsed.warnings.contains(&ExtractionWarning::InvalidDueDate) {
                warnings.push("完成日期需核对");
            }
            let warning_message = (!warnings.is_empty()).then(|| warnings.join("；"));
            let message = match (message, warning_message) {
                (Some(notice), Some(warnings)) => Some(format!("{notice}；{warnings}")),
                (Some(notice), None) => Some(notice),
                (None, warnings) => warnings,
            };
            RecognitionResult::Ai {
                draft: AiDraft {
                    customer_name: parsed.customer_name,
                    title: title.to_string(),
                    note: parsed.note,
                    received_at: parsed.received_at,
                    due_at: parsed.due_at,
                    attachment_paths: local.attachment_paths,
                },
                message,
            }
        }
        Ok(None) => RecognitionResult::Local {
            draft: local,
            message: message.unwrap_or_else(|| "未读出文字，请手动填写".into()),
            failure: None,
        },
        Err(error) => {
            let failure = (error != "没有识别到待办任务").then_some(true);
            let message = if error == "没有识别到待办任务" && !local.attachment_paths.is_empty()
            {
                let base = format!(
                    "已保留 {} 个附件，暂未识别出可整理的待办内容",
                    local.attachment_paths.len()
                );
                message
                    .map(|notice| format!("{base}；{notice}"))
                    .unwrap_or(base)
            } else {
                match message {
                    Some(notice) => format!("{}；{notice}", error),
                    None => error.to_string(),
                }
            };
            RecognitionResult::Local {
                draft: local,
                message,
                failure,
            }
        }
    }
}

fn ai_diagnostic_code(error: &crate::ai_http::AiHttpError) -> ErrorCode {
    use crate::ai_http::AiHttpError as E;
    match error {
        E::UnknownProvider | E::InvalidRequest => ErrorCode::Configuration,
        E::Credentials => ErrorCode::Credentials,
        E::Timeout => ErrorCode::Timeout,
        E::Network => ErrorCode::Network,
        E::Redirect => ErrorCode::Redirect,
        E::RateLimited => ErrorCode::RateLimited,
        E::Balance => ErrorCode::Balance,
        E::Unavailable => ErrorCode::Unavailable,
        E::Rejected => ErrorCode::Rejected,
        E::TooLarge => ErrorCode::ResponseTooLarge,
        E::InvalidResponse => ErrorCode::InvalidResponse,
        E::Truncated => ErrorCode::ResponseTruncated,
    }
}
fn parse_diagnostic_code(error: &ai_extract::ExtractionError) -> Option<ErrorCode> {
    use ai_extract::ExtractionError as E;
    match error {
        E::NoTask => None,
        E::EmptyInput | E::InputTooLong => Some(ErrorCode::InvalidInput),
        E::ResponseTooLong => Some(ErrorCode::ResponseTooLarge),
        E::InvalidJson | E::InvalidShape => Some(ErrorCode::InvalidResponse),
    }
}
fn extract_with_user_key(
    provider: &str,
    key: &str,
    text: &str,
    context: &ExtractionContext,
    vision: Option<&[String]>,
    diagnostics: &DiagnosticsState,
) -> Result<Option<ParsedExtraction>, String> {
    let began = Instant::now();
    let messages = if vision.is_some() {
        ai_extract::build_vision_messages(text, context)
    } else {
        ai_extract::build_messages(text, context)
    };
    diagnostics.operation(
        Operation::ByokExtract,
        Stage::Prepare,
        messages.as_ref().err().and_then(parse_diagnostic_code),
        None,
        None,
        began,
    );
    let messages = messages.map_err(|error| error.to_string())?;
    let began = Instant::now();
    let content = if let Some(images) = vision {
        static HTTP_VISION: OnceLock<Result<AiHttp, crate::ai_http::AiHttpError>> = OnceLock::new();
        HTTP_VISION
            .get_or_init(AiHttp::new)
            .as_ref()
            .map_err(|error| *error)
            .and_then(|http| http.complete_vision(provider, key, &messages, images))
    } else {
        static HTTP: OnceLock<Result<AiHttp, crate::ai_http::AiHttpError>> = OnceLock::new();
        HTTP.get_or_init(AiHttp::new)
            .as_ref()
            .map_err(|error| *error)
            .and_then(|http| http.complete(provider, key, &messages))
    };
    diagnostics.operation(
        Operation::ByokExtract,
        Stage::Request,
        content.as_ref().err().map(ai_diagnostic_code),
        None,
        None,
        began,
    );
    let content = content.map_err(|error| error.to_string())?;
    let began = Instant::now();
    let parsed = ai_extract::parse_response(&content, context);
    diagnostics.operation(
        Operation::ByokExtract,
        Stage::Parse,
        parsed.as_ref().err().and_then(parse_diagnostic_code),
        None,
        None,
        began,
    );
    parsed.map(Some).map_err(|error| error.to_string())
}

fn extract_text(
    text: &str,
    context: &ExtractionContext,
    complete: impl FnOnce(&ai_extract::PromptMessages) -> Result<String, String>,
) -> Result<Option<ParsedExtraction>, String> {
    let messages = ai_extract::build_messages(text, context).map_err(|error| error.to_string())?;
    let content = complete(&messages)?;
    ai_extract::parse_response(&content, context)
        .map(Some)
        .map_err(|error| error.to_string())
}

static RECOGNIZING: AtomicBool = AtomicBool::new(false);
struct RecognitionPermit;
impl RecognitionPermit {
    fn acquire() -> Result<Self, String> {
        RECOGNIZING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "正在识别，请等待当前识别完成".into())
    }
}
impl Drop for RecognitionPermit {
    fn drop(&mut self) {
        RECOGNIZING.store(false, Ordering::Release);
    }
}

/// 解码普通图片文件，以及 Windows 剪贴板里的无 BMP 文件头 DIB 数据。
///
/// CF_DIB/CF_DIBV5 的内存块从 BITMAPINFOHEADER/BITMAPV5HEADER 开始，
/// 并不是带 `BM` 文件头的完整 BMP，所以不能只调用 `load_from_memory`。
fn decode_image_bytes(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    if let Ok(decoded) = image::load_from_memory(bytes) {
        return Ok(decoded);
    }
    let decoder =
        image::codecs::bmp::BmpDecoder::new_without_file_header(std::io::Cursor::new(bytes))
            .map_err(|_| "图片文件解码失败".to_string())?;
    image::DynamicImage::from_decoder(decoder).map_err(|_| "图片文件解码失败".to_string())
}

fn is_decodable_clipboard_image(bytes: &[u8]) -> bool {
    if bytes.is_empty() || bytes.len() as u64 > MAX_CLIPBOARD_IMAGE_BYTES {
        return false;
    }
    let Ok(decoded) = decode_image_bytes(bytes) else {
        return false;
    };
    let pixels = u64::from(decoded.width()) * u64::from(decoded.height());
    decoded.width() > 0 && decoded.height() > 0 && pixels <= MAX_CLIPBOARD_IMAGE_PIXELS
}

/// Windows fallback: some screenshot tools (e.g. WeChat) place an `image/png`
/// format on the clipboard that arboard cannot read through its DIB path.
#[cfg(target_os = "windows")]
struct ClipboardImagePayload {
    bytes: Vec<u8>,
    name: String,
}

#[cfg(target_os = "windows")]
fn image_extension_from_bytes(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("jpg")
    } else if bytes.starts_with(b"BM") {
        Some("bmp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*") {
        Some("tiff")
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        Some("ico")
    } else if bytes.windows(4).take(32).any(|chunk| chunk == b"<svg") {
        Some("svg")
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && matches!(
            &bytes[8..12],
            b"avif" | b"avis" | b"heic" | b"heix" | b"hevc" | b"mif1"
        )
    {
        Some("avif")
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn image_extension_from_format_name(name: &str) -> Option<&'static str> {
    let name = name.to_ascii_lowercase();
    if name.contains("png") {
        Some("png")
    } else if name.contains("jpeg") || name.contains("jpg") {
        Some("jpg")
    } else if name.contains("bmp") || name.contains("bitmap") {
        Some("bmp")
    } else if name.contains("gif") {
        Some("gif")
    } else if name.contains("webp") {
        Some("webp")
    } else if name.contains("tiff") || name.contains("tif") {
        Some("tiff")
    } else if name.contains("ico") || name.contains("icon") {
        Some("ico")
    } else if name.contains("avif") {
        Some("avif")
    } else if name.contains("heic") || name.contains("heif") {
        Some("heic")
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn read_clipboard_image_payloads(
    include_custom_formats: bool,
) -> Result<Vec<ClipboardImagePayload>, String> {
    use clipboard_win::{
        formats::{self, CF_BITMAP, CF_DIB, CF_DIBV5},
        raw::{format_name_big, get_bitmap, get_vec, is_format_avail, EnumFormats},
        Clipboard,
    };

    let _clipboard =
        Clipboard::new_attempts(10).map_err(|error| format!("打开剪贴板失败：{error}"))?;
    let mut payloads = Vec::new();
    let mut add = |bytes: Vec<u8>, name: String| {
        if !bytes.is_empty() && bytes.len() as u64 <= MAX_CLIPBOARD_ATTACHMENT_BYTES {
            payloads.push(ClipboardImagePayload { bytes, name });
        }
    };

    // PixPin 等工具的标准图片表示：CF_DIB / CF_DIBV5。
    for (format, name) in [(CF_DIBV5, "剪贴板图片.dibv5"), (CF_DIB, "剪贴板图片.dib")] {
        if !is_format_avail(format) {
            continue;
        }
        let mut bytes = Vec::new();
        if get_vec(format, &mut bytes).is_ok() {
            add(bytes, name.into());
        }
    }

    // CF_BITMAP 是 HBITMAP，不是可直接解码的字节流；先转成 BMP。
    if is_format_avail(CF_BITMAP) {
        let mut bytes = Vec::new();
        if get_bitmap(&mut bytes).is_ok() {
            add(bytes, "剪贴板图片.bmp".into());
        }
    }

    if include_custom_formats {
        // 自定义格式名不可预知：按格式名或文件签名判断是否像图片，
        // 既支持 PNG/image/png，也能把暂时不支持解码的 AVIF/TIFF 等原样留作附件。
        for format in EnumFormats::new() {
            if matches!(format, CF_BITMAP | CF_DIB | CF_DIBV5 | formats::CF_HDROP) {
                continue;
            }
            let name = format_name_big(format).unwrap_or_else(|| format!("剪贴板格式-{format}"));
            let mut bytes = Vec::new();
            if get_vec(format, &mut bytes).is_err()
                || bytes.is_empty()
                || bytes.len() as u64 > MAX_CLIPBOARD_ATTACHMENT_BYTES
            {
                continue;
            }
            // 不能只凭前几个字节判断：Windows 文件复制的 Shell IDList、FileContents
            // 等非图片格式也可能碰巧以 ICO/其它图片魔数开头。未知格式只有在真正能解码
            // 成图片时才当作图片；PixPin 的标准 DIB 已在上面单独处理。
            let extension = image_extension_from_format_name(&name).or_else(|| {
                is_decodable_clipboard_image(&bytes).then(|| image_extension_from_bytes(&bytes))?
            });
            if let Some(extension) = extension {
                add(bytes, format!("剪贴板图片.{extension}"));
            }
        }
    }
    Ok(payloads)
}

#[cfg(target_os = "windows")]
/// 剪贴板「复制图片内容」：先探测标准位图格式，再枚举所有自定义格式，
/// 只要拿到能解码的图片字节就返回；不依赖用户使用哪一个截图工具或格式名。
fn read_clipboard_image_data(include_custom_formats: bool) -> Result<Option<Vec<u8>>, String> {
    for payload in read_clipboard_image_payloads(include_custom_formats)? {
        if is_decodable_clipboard_image(&payload.bytes) {
            return Ok(Some(payload.bytes));
        }
    }
    Ok(None)
}

#[cfg(target_os = "windows")]
fn save_clipboard_image_payload(
    payload: ClipboardImagePayload,
    app: &tauri::AppHandle,
) -> Result<String, String> {
    save_attachment_bytes(&payload.bytes, &payload.name, app).map(|(id, _)| id)
}

#[cfg(target_os = "windows")]
fn recover_clipboard_image_error(
    error: arboard::Error,
    fallback: impl FnOnce() -> Result<Option<Vec<u8>>, String>,
) -> Result<Option<Vec<u8>>, String> {
    match fallback()? {
        Some(bytes) => Ok(Some(bytes)),
        // arboard 只负责一条读取路径；失败不应阻断后面的 DIB、CF_BITMAP、
        // 自定义图片格式和文件列表兜底。真正没有任何可保存内容时再由上层提示。
        None if matches!(error, arboard::Error::ContentNotAvailable) => Ok(None),
        None => Ok(None),
    }
}

/// 剪贴板中「复制文件」场景：读取文件列表里的所有文件，图片优先转 PNG，
/// 其它格式原样保存；单个文件失败不影响同批其它文件。
fn read_clipboard_files(
    clipboard: &mut arboard::Clipboard,
) -> Result<Vec<std::path::PathBuf>, String> {
    let files = match clipboard.get().file_list() {
        Ok(files) => files,
        Err(arboard::Error::ContentNotAvailable) => return Ok(Vec::new()),
        Err(_) => return Err("读取剪贴板文件列表失败，请重新复制后重试".into()),
    };
    Ok(files)
}

fn save_clipboard_file(path: &Path, app: &tauri::AppHandle) -> Result<(String, bool), String> {
    let Ok(metadata) = std::fs::metadata(path) else {
        return Err("文件不存在或已被移动".into());
    };
    if !metadata.is_file() {
        return Err("剪贴板中的项目不是文件".into());
    }
    if metadata.len() == 0 {
        return Err("文件内容为空".into());
    }
    if metadata.len() > MAX_CLIPBOARD_ATTACHMENT_BYTES {
        return Err("文件超过 64 MB，暂不能作为附件保存".into());
    }
    let file = std::fs::File::open(path).map_err(|_| "文件正在被占用，暂时无法读取".to_string())?;
    let mut bytes = Vec::new();
    if file
        .take(MAX_CLIPBOARD_ATTACHMENT_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() as u64 > MAX_CLIPBOARD_ATTACHMENT_BYTES
    {
        return Err("文件读取失败或超过 64 MB".into());
    }
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("剪贴板文件");
    save_attachment_bytes(&bytes, name, app)
}

fn save_attachment_bytes(
    bytes: &[u8],
    original_name: &str,
    app: &tauri::AppHandle,
) -> Result<(String, bool), String> {
    if let Ok(png) = image_bytes_to_png(bytes) {
        let state = app.state::<StorageState>();
        let guard = state
            .inner
            .lock()
            .map_err(|_| "截图存储不可用".to_string())?;
        let id = guard
            .as_ref()
            .map_err(Clone::clone)?
            .attachment_store()?
            .save_png_named(&png, Some(original_name))?;
        return Ok((id, true));
    }
    let state = app.state::<StorageState>();
    let guard = state
        .inner
        .lock()
        .map_err(|_| "附件存储不可用".to_string())?;
    let id = guard
        .as_ref()
        .map_err(Clone::clone)?
        .attachment_store()?
        .save_file_with_meta(bytes, original_name)?;
    Ok((id, false))
}

fn clipboard_text_file(path: &Path) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if !matches!(
        extension.as_str(),
        "txt"
            | "md"
            | "markdown"
            | "csv"
            | "json"
            | "log"
            | "xml"
            | "html"
            | "htm"
            | "yaml"
            | "yml"
            | "ini"
            | "toml"
            | "js"
            | "ts"
            | "jsx"
            | "tsx"
            | "py"
            | "css"
            | "rtf"
    ) {
        return None;
    }
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > 4 * 1024 * 1024 {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    (!text.trim().is_empty()).then_some(text)
}

fn save_clipboard_text_attachment(text: &str, app: &tauri::AppHandle) -> Result<String, String> {
    let bytes = text.as_bytes();
    if bytes.is_empty() {
        return Err("剪贴板文字为空".into());
    }
    if bytes.len() as u64 > MAX_CLIPBOARD_ATTACHMENT_BYTES {
        return Err("剪贴板文字超过 64 MB，暂不能作为附件保存".into());
    }
    let state = app.state::<StorageState>();
    let guard = state
        .inner
        .lock()
        .map_err(|_| "附件存储不可用".to_string())?;
    guard
        .as_ref()
        .map_err(Clone::clone)?
        .attachment_store()?
        .save_file_with_meta(bytes, "剪贴板文本.txt")
}

fn discard_selected_image_companion_text(
    text: &mut String,
    selection_image_primary: bool,
    recognition_attachment: Option<&str>,
) {
    if selection_image_primary && recognition_attachment.is_some() && !text.trim().is_empty() {
        // 多数聊天应用复制单张图片时，会同时把发送者、时间和内部文件名
        // 放进纯文本剪贴板格式。这是图片元数据，不是用户选中的正文或独立附件。
        text.clear();
    }
}

fn should_save_clipboard_text_attachment(
    include_text_attachment: bool,
    original_text_present: bool,
    text: &str,
) -> bool {
    include_text_attachment && original_text_present && !text.trim().is_empty()
}

fn capture_clipboard(
    app: &tauri::AppHandle,
    include_text_attachment: bool,
    selection_image_primary: bool,
) -> Result<ClipboardInput, String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|_| "剪贴板暂时不可用，请重新复制后重试".to_string())?;
    let mut warnings = Vec::new();
    let mut text = match clipboard.get_text() {
        Ok(text) => text,
        Err(arboard::Error::ContentNotAvailable) => String::new(),
        Err(_) => {
            warnings.push("剪贴板文字读取失败".to_string());
            String::new()
        }
    };
    let original_text_present = !text.trim().is_empty();
    let mut attachment_paths = Vec::new();
    let mut recognition_attachment = None;

    let files = match read_clipboard_files(&mut clipboard) {
        Ok(files) => files,
        Err(error) => {
            warnings.push(error);
            Vec::new()
        }
    };

    // 有文件列表时以文件列表为准；有纯文字时不要扫描 Windows 的私有格式，
    // 否则 Shell 的图标/拖放元数据可能被误认成一张 .ico。没有文字和文件时
    // 才启用 PixPin 所需的 CF_DIB/CF_DIBV5 兜底。选中内容同时带文字和图片时只看
    // 标准图片格式，并在确实取得图片时以图片作为识别主内容，避免把私有格式误当图片。
    if files.is_empty() {
        let include_custom_formats = !selection_image_primary || text.trim().is_empty();
        match save_image(
            &mut clipboard,
            app,
            selection_image_primary || text.trim().is_empty(),
            include_custom_formats,
        ) {
            Ok(Some(path)) => {
                if path.to_ascii_lowercase().ends_with(".png") {
                    recognition_attachment = Some(path.clone());
                }
                attachment_paths.push(path);
            }
            Ok(None) => {}
            Err(error) => warnings.push(error),
        }
    }
    let mut file_text = Vec::new();
    for path in files {
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("剪贴板文件")
            .to_string();
        if !original_text_present {
            if let Some(content) = clipboard_text_file(&path) {
                file_text.push(format!("{name}:\n{content}"));
            }
        }
        match save_clipboard_file(&path, app) {
            Ok((id, is_image)) => {
                if is_image && recognition_attachment.is_none() {
                    recognition_attachment = Some(id.clone());
                }
                attachment_paths.push(id);
            }
            Err(error) => warnings.push(format!("{name}：{error}")),
        }
    }

    if text.trim().is_empty() && !file_text.is_empty() {
        text = file_text.join("\n\n");
    }
    discard_selected_image_companion_text(
        &mut text,
        selection_image_primary,
        recognition_attachment.as_deref(),
    );
    if should_save_clipboard_text_attachment(include_text_attachment, original_text_present, &text)
    {
        match save_clipboard_text_attachment(&text, app) {
            Ok(id) => attachment_paths.push(id),
            Err(error) => warnings.push(format!("剪贴板文字：{error}")),
        }
    }
    let notice = (!warnings.is_empty()).then(|| {
        if attachment_paths.is_empty() {
            format!("剪贴板内容未能完整保存：{}", warnings.join("；"))
        } else {
            format!(
                "已保留 {} 个附件；部分内容未能保存：{}",
                attachment_paths.len(),
                warnings.join("；")
            )
        }
    });
    Ok(ClipboardInput {
        text,
        attachment_paths,
        recognition_attachment,
        notice,
    })
}

/// 任意图片字节 → PNG 字节（识别与缩略图只认 PNG 这一种落盘格式）。
/// 拆出来是因为浮球拖放那条路**已经锁着资料库**，不能在锁里再走一遍带 AppHandle 的落盘。
/// 支持哪些格式由 `image` 依赖开的解码特性决定，与 `floating.rs::DROP_IMAGE_EXTENSIONS` 同一张表。
pub(crate) fn image_bytes_to_png(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let decoded = decode_image_bytes(bytes)?;
    let pixels = u64::from(decoded.width()) * u64::from(decoded.height());
    if decoded.width() == 0 || decoded.height() == 0 || pixels > MAX_CLIPBOARD_IMAGE_PIXELS {
        return Err("截图尺寸过大，请截取需要记录的部分".into());
    }
    let mut png = Vec::new();
    decoded
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .map_err(|_| "图片文件转码失败".to_string())?;
    Ok(png)
}

/// 任意图片字节转 PNG 并存入附件（识别/附件的统一落盘格式）。
fn image_bytes_to_png_attachment(bytes: &[u8], app: &tauri::AppHandle) -> Result<String, String> {
    let png = image_bytes_to_png(bytes)?;
    let state = app.state::<StorageState>();
    let guard = state
        .inner
        .lock()
        .map_err(|_| "截图存储不可用".to_string())?;
    guard
        .as_ref()
        .map_err(Clone::clone)?
        .attachment_store()?
        .save_png(&png)
}

fn save_image(
    clipboard: &mut arboard::Clipboard,
    app: &tauri::AppHandle,
    allow_native_fallback: bool,
    include_custom_formats: bool,
) -> Result<Option<String>, String> {
    let image = match clipboard.get_image() {
        Ok(image) => image,
        Err(error) => {
            #[cfg(target_os = "windows")]
            {
                if !allow_native_fallback {
                    return Ok(None);
                }
                match recover_clipboard_image_error(error, || {
                    read_clipboard_image_data(include_custom_formats)
                })? {
                    Some(bytes) => return image_bytes_to_png_attachment(&bytes, app).map(Some),
                    None => {
                        if let Some(payload) =
                            read_clipboard_image_payloads(include_custom_formats)?
                                .into_iter()
                                .next()
                        {
                            return save_clipboard_image_payload(payload, app).map(Some);
                        }
                        return Ok(None);
                    }
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                return match error {
                    arboard::Error::ContentNotAvailable => Ok(None),
                    _ => Err("暂时无法读取剪贴板图片，请重新复制后重试".into()),
                };
            }
        }
    };
    if image.width == 0
        || image.height == 0
        || image.width.saturating_mul(image.height) > 32_000_000
    {
        return Err("截图尺寸过大，请截取需要记录的部分".into());
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(
            &image.bytes,
            image.width as u32,
            image.height as u32,
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|_| "截图转换失败，请重新截图".to_string())?;
    let state = app.state::<StorageState>();
    let guard = state.inner.lock().map_err(|_| "截图存储不可用")?;
    guard
        .as_ref()
        .map_err(Clone::clone)?
        .attachment_store()?
        .save_png(&png)
        .map(Some)
}

#[tauri::command]
pub async fn pometodo_save_clipboard_attachment(
    app: tauri::AppHandle,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = capture_clipboard(&app, true, false)?;
        if input.attachment_paths.is_empty() {
            if let Some(notice) = input.notice {
                return Err(notice);
            }
        }
        Ok(input.attachment_paths)
    })
    .await
    .map_err(|_| "读取剪贴板未完成".to_string())?
}

/// 截图直传视觉识别：长边压缩到 2000 后重编码 PNG（小字识别更稳），压缩失败或过大返回 Err（上层跳过直传）。
fn prepare_vision_image(path: &Path) -> Result<Vec<String>, String> {
    let bytes = std::fs::read(path).map_err(|_| "无法读取截图")?;
    let decoded = image::load_from_memory(&bytes).map_err(|_| "图片解码失败")?;
    let narrowed = if decoded.width() > 2000 || decoded.height() > 2000 {
        decoded.thumbnail(2000, 2000)
    } else {
        decoded
    };

    let render = |img: &image::DynamicImage| -> Result<String, String> {
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .map_err(|_| "图片压缩失败")?;
        if png.len() > 5 * 1024 * 1024 {
            return Err("图片过大".into());
        }
        let encoded = base64::engine::general_purpose::STANDARD.encode(&png);
        if encoded.len() > 6 * 1024 * 1024 {
            return Err("图片过大".into());
        }
        Ok(encoded)
    };

    // 单图直传：完整原图（不裁剪）。界面干扰由提示词规则处理（左侧列表/搜索框一律忽略），
    // 完整图对各类截图（含无左栏的聊天区截图、网页、表格）都无损。省 token、更快。
    Ok(vec![render(&narrowed)?])
}

/// 识别输入长度上限：超出时按字符截断（避免整屏截图 OCR 文本超模型输入限制）。
fn truncate_document(text: &str) -> String {
    const MAX_CHARS: usize = 4000;
    let trimmed = text.trim();
    let mut count = 0usize;
    let mut end = None;
    for (index, ch) in trimmed.char_indices() {
        count += 1;
        if count == MAX_CHARS {
            end = Some(index + ch.len_utf8());
            break;
        }
    }
    match end {
        Some(end) => format!("{}…（内容过长已截断）", &trimmed[..end]),
        None => trimmed.to_string(),
    }
}

fn decode_attachment_png(encoded: &str) -> Result<Vec<u8>, String> {
    use image::ImageDecoder;
    const MAX_BYTES: usize = 32 * 1024 * 1024;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err("图片超过 32 MB".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "图片格式无效")?;
    if bytes.len() > MAX_BYTES {
        return Err("图片超过 32 MB".into());
    }
    let decoder = image::codecs::png::PngDecoder::new(std::io::Cursor::new(&bytes))
        .map_err(|_| "图片格式无效")?;
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 32_000_000 {
        return Err("截图尺寸过大".into());
    }
    image::DynamicImage::from_decoder(decoder).map_err(|_| "图片内容不完整或无法读取")?;
    Ok(bytes)
}

#[tauri::command]
pub async fn pometodo_import_attachment(
    app: tauri::AppHandle,
    png: String,
    name: Option<String>,
) -> Result<String, String> {
    // Receives only bytes selected/dropped by the user, never an arbitrary filesystem path.
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_attachment_png(&png)?;
        let state = app.state::<StorageState>();
        let guard = state.inner.lock().map_err(|_| "截图存储不可用")?;
        guard
            .as_ref()
            .map_err(Clone::clone)?
            .attachment_store()?
            .save_png_named(&bytes, name.as_deref())
    })
    .await
    .map_err(|_| "添加截图未完成".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn byok_diagnostic_classification_uses_types_not_display_text() {
        use crate::ai_http::AiHttpError;
        for (error, code) in [
            (AiHttpError::Timeout, ErrorCode::Timeout),
            (AiHttpError::Network, ErrorCode::Network),
            (AiHttpError::Credentials, ErrorCode::Credentials),
            (AiHttpError::TooLarge, ErrorCode::ResponseTooLarge),
            (AiHttpError::Truncated, ErrorCode::ResponseTruncated),
            (AiHttpError::RateLimited, ErrorCode::RateLimited),
        ] {
            assert_eq!(ai_diagnostic_code(&error), code);
        }
        assert_eq!(
            parse_diagnostic_code(&ai_extract::ExtractionError::NoTask),
            None
        );
        assert_eq!(
            parse_diagnostic_code(&ai_extract::ExtractionError::InvalidShape),
            Some(ErrorCode::InvalidResponse)
        );
    }
    use crate::ai_extract::{ExtractionWarning, ParsedExtraction};

    #[test]
    fn selection_preflight_failure_preserves_captured_image_as_new_todo_draft() {
        let result = local_selection_fallback(
            "官方服务暂不可用".into(),
            ClipboardInput {
                text: String::new(),
                attachment_paths: vec!["selected-image".into()],
                recognition_attachment: Some("selected-image".into()),
                notice: combine_selection_notice(
                    Some("已保留 1 个附件".into()),
                    Some("原剪贴板恢复失败，请检查当前剪贴板内容".into()),
                ),
            },
            true,
        );
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["draft"]["attachmentPaths"][0], "selected-image");
        let message = value["message"].as_str().unwrap();
        assert!(message.contains("官方服务暂不可用"));
        assert!(message.contains("已保留 1 个附件"));
        assert!(message.contains("原剪贴板恢复失败"));
        assert!(message.contains("待办草稿"));
        assert_eq!(
            value["failure"], true,
            "服务失败仍保留草稿，但不能冒充读取完成"
        );
    }

    #[test]
    fn selection_preflight_failure_preserves_selected_text_in_note() {
        let result = local_selection_fallback(
            "智能整理尚未开启".into(),
            ClipboardInput {
                text: "周五前核对报价".into(),
                attachment_paths: vec![],
                recognition_attachment: None,
                notice: Some("原剪贴板恢复失败，请检查当前剪贴板内容".into()),
            },
            true,
        );
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["draft"]["note"], "周五前核对报价");
        assert!(value["message"]
            .as_str()
            .unwrap()
            .contains("原剪贴板恢复失败"));
    }

    #[test]
    fn selected_image_draft_keeps_clipboard_restore_warning_after_preflight() {
        let notice = combine_selection_notice(
            Some("已保留 1 个附件".into()),
            Some("原剪贴板恢复失败，请检查当前剪贴板内容".into()),
        );
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || {
                Ok(ClipboardInput {
                    text: String::new(),
                    attachment_paths: vec!["selected-image".into()],
                    recognition_attachment: None,
                    notice,
                })
            },
            |_| panic!("没有识别图片时不应走 OCR"),
            |_| panic!("没有识别图片时不应走视觉模型"),
            |_, _, _, _, _| panic!("没有识别图片时不应调用模型"),
            now,
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert!(value["message"]
            .as_str()
            .unwrap()
            .contains("原剪贴板恢复失败"));
        assert_eq!(value["draft"]["attachmentPaths"][0], "selected-image");
    }

    #[test]
    fn successful_selection_ai_result_keeps_clipboard_restore_warning() {
        let notice =
            combine_selection_notice(None, Some("原剪贴板恢复失败，请检查当前剪贴板内容".into()));
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || {
                Ok(ClipboardInput {
                    text: String::new(),
                    attachment_paths: vec!["selected-image".into()],
                    recognition_attachment: Some("selected-image".into()),
                    notice,
                })
            },
            |_| panic!("官方图片识别不得降级到 OCR"),
            |_| Ok(vec!["synthetic-image-data".into()]),
            |_, _, _, _, image| {
                assert_eq!(image, Some(&["synthetic-image-data".to_string()][..]));
                Ok(Some(ParsedExtraction {
                    customer_name: None,
                    title: Some("检查截图".into()),
                    note: None,
                    received_at: None,
                    due_at: None,
                    warnings: vec![],
                }))
            },
            now,
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "ai");
        assert_eq!(value["draft"]["attachmentPaths"][0], "selected-image");
        assert!(value["message"]
            .as_str()
            .unwrap()
            .contains("原剪贴板恢复失败"));
    }

    #[test]
    fn imported_image_is_validated_before_storage() {
        let encode = |bytes| base64::engine::general_purpose::STANDARD.encode(bytes);
        let fixture = include_bytes!("../tests/fixtures/local-ocr.png");
        assert_eq!(
            decode_attachment_png(&encode(fixture.as_slice())).unwrap(),
            fixture
        );
        assert!(decode_attachment_png(&encode(b"not an image".as_slice())).is_err());
        assert!(decode_attachment_png(&encode(&fixture[..40])).is_err());
        assert!(decode_attachment_png("not base64!").is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn non_empty_arboard_image_error_still_uses_named_format_fallback() {
        let fixture = include_bytes!("../tests/fixtures/local-ocr.png").to_vec();
        let actual = recover_clipboard_image_error(
            arboard::Error::Unknown {
                description: "unsupported native image format".into(),
            },
            || Ok(Some(fixture.clone())),
        )
        .unwrap();
        assert_eq!(actual, Some(fixture));
    }

    #[test]
    fn windows_dib_without_file_header_is_normalized_to_png() {
        // CF_DIB/CF_DIBV5 不是带 "BM" 文件头的 BMP；这是一个 2×1、24 位 CF_DIB。
        // 许多截图工具只提供这种标准格式，不能只测 PNG/JPEG 这类编码图片。
        let dib = vec![
            40, 0, 0, 0, // biSize
            2, 0, 0, 0, // biWidth
            1, 0, 0, 0, // biHeight
            1, 0, // biPlanes
            24, 0, // biBitCount
            0, 0, 0, 0, // biCompression = BI_RGB
            8, 0, 0, 0, // biSizeImage (row aligned to 4 bytes)
            0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // resolution and palette
            0, 0, 255, // red pixel, BGR
            0, 255, 0, // green pixel, BGR
            0, 0, // row padding
        ];
        let png = image_bytes_to_png(&dib).expect("CF_DIB 应能转成 PNG");
        let decoded = image::load_from_memory(&png)
            .expect("输出应是有效 PNG")
            .to_rgb8();
        assert_eq!(decoded.dimensions(), (2, 1));
        assert_eq!(decoded.get_pixel(0, 0).0, [255, 0, 0]);
        assert_eq!(decoded.get_pixel(1, 0).0, [0, 255, 0]);
    }

    #[test]
    fn pixpin_bitfields_dib_without_file_header_is_normalized_to_png() {
        // PixPin 常见的 CF_DIB：40 字节 BITMAPINFOHEADER + BI_BITFIELDS 的三组掩码 + BGRA。
        let dib = vec![
            40, 0, 0, 0, // biSize
            2, 0, 0, 0, // biWidth
            1, 0, 0, 0, // biHeight
            1, 0, // biPlanes
            32, 0, // biBitCount
            3, 0, 0, 0, // biCompression = BI_BITFIELDS
            8, 0, 0, 0, // biSizeImage
            0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // header tail
            0, 0, 255, 0, // red pixel in BGRA
            0, 255, 0, 0, // green pixel in BGRA
        ];
        // BI_BITFIELDS masks immediately follow BITMAPINFOHEADER.
        let mut with_masks = dib[..40].to_vec();
        with_masks.extend_from_slice(&[
            0, 0, 255, 0, // red mask 0x00ff0000
            0, 255, 0, 0, // green mask 0x0000ff00
            255, 0, 0, 0, // blue mask 0x000000ff
        ]);
        with_masks.extend_from_slice(&dib[40..]);
        let png = image_bytes_to_png(&with_masks).expect("PixPin 的 BI_BITFIELDS 应能转成 PNG");
        let decoded = image::load_from_memory(&png)
            .expect("输出应是有效 PNG")
            .to_rgb8();
        assert_eq!(decoded.dimensions(), (2, 1));
        assert_eq!(decoded.get_pixel(0, 0).0, [255, 0, 0]);
        assert_eq!(decoded.get_pixel(1, 0).0, [0, 255, 0]);
    }

    fn local() -> RecognitionDraft {
        RecognitionDraft {
            attachment_paths: vec!["synthetic-image".into()],
            customer_name: None,
            note: None,
        }
    }

    fn input(text: &str, attachment: Option<&str>) -> ClipboardInput {
        ClipboardInput {
            text: text.into(),
            attachment_paths: attachment.into_iter().map(ToString::to_string).collect(),
            recognition_attachment: attachment.map(ToString::to_string),
            notice: None,
        }
    }

    #[test]
    fn copied_mac_content_is_confirmed_locally_without_running_ai() {
        let result = arrange_or_confirm_selection(
            input("synthetic selected text", Some("synthetic.png")),
            true,
            |_| panic!("unconfirmed copy must not choose a service or upload"),
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["draft"]["note"], "synthetic selected text");
        assert_eq!(value["draft"]["attachmentPaths"][0], "synthetic.png");
        assert!(value.get("failure").is_none(), "来源确认不属于服务失败");
    }

    #[test]
    fn confirmed_accessible_selection_enters_existing_arrangement() {
        let result = arrange_or_confirm_selection(
            input("synthetic selected text", None),
            false,
            |captured| {
                assert_eq!(captured.text, "synthetic selected text");
                Ok(RecognitionResult::Empty {
                    message: "synthetic model result".into(),
                })
            },
        )
        .unwrap();
        assert_eq!(serde_json::to_value(result).unwrap()["kind"], "empty");
    }

    #[test]
    fn selected_image_discards_application_clipboard_metadata_instead_of_attaching_it() {
        let mut text =
            "石榴\\n2026年09月28日 16:01\\n[图片] 微信图片_20260928160114_680.dat".to_string();
        discard_selected_image_companion_text(&mut text, true, Some("image.png"));
        assert!(text.is_empty());
        assert!(!should_save_clipboard_text_attachment(true, true, &text));

        let mut plain_text = "只复制了文字".to_string();
        discard_selected_image_companion_text(&mut plain_text, true, None);
        assert_eq!(plain_text, "只复制了文字");
        assert!(should_save_clipboard_text_attachment(
            true,
            true,
            &plain_text
        ));
    }

    #[test]
    fn failed_ai_keeps_screenshot_without_overwriting_any_manual_field() {
        let result = finish_recognition(local(), Err("请求超时".into()), Some("本地读取".into()));
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["failure"], true);
        for field in ["title", "receivedAt", "dueAt"] {
            assert!(
                value["draft"].get(field).is_none(),
                "must preserve manual {field}"
            );
        }
        assert!(
            value["draft"].get("note").map_or(true, |v| v.is_null()),
            "note 保持为空"
        );
        assert!(
            value["draft"]
                .get("customerName")
                .map_or(true, |v| v.is_null()),
            "customerName 保持为空"
        );
        assert_eq!(value["draft"]["attachmentPaths"][0], "synthetic-image");
        assert!(value["draft"].get("dueAt").is_none());
        assert!(value["message"].as_str().unwrap().contains("请求超时"));
    }

    #[test]
    fn failed_text_extraction_is_not_misreported_as_missing_clipboard_content() {
        let value = serde_json::to_value(finish_recognition(
            RecognitionDraft {
                attachment_paths: vec![],
                customer_name: None,
                note: None,
            },
            Err("智能整理服务暂不可用，可稍后重试或手动填写".into()),
            None,
        ))
        .unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["failure"], true);
        assert_eq!(value["draft"]["attachmentPaths"], serde_json::json!([]));
        assert!(value["message"].as_str().unwrap().contains("服务暂不可用"));
    }

    #[test]
    fn failed_text_arrangement_preserves_captured_text_as_a_failed_draft() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || Ok(input("synthetic captured selection", None)),
            |_| panic!("文字整理不应使用 OCR"),
            |_| panic!("文字整理不应处理图片"),
            |_, _, text, _, vision| {
                assert_eq!(text, "synthetic captured selection");
                assert!(vision.is_none());
                Err("智能整理服务暂不可用，可稍后重试或手动填写".into())
            },
            now,
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["failure"], true);
        assert_eq!(value["draft"]["note"], "synthetic captured selection");
    }

    #[test]
    fn recognized_content_without_a_todo_is_not_a_service_failure() {
        let value = serde_json::to_value(finish_recognition(
            local(),
            Err("没有识别到待办任务".into()),
            None,
        ))
        .unwrap();
        assert_eq!(value["kind"], "local");
        assert!(value.get("failure").is_none());
        assert_eq!(value["draft"]["attachmentPaths"][0], "synthetic-image");
    }

    #[test]
    fn successful_ai_clears_missing_deadline_and_explains_date_warnings() {
        let parsed = ParsedExtraction {
            customer_name: None,
            title: Some("核对初稿".into()),
            note: None,
            received_at: None,
            due_at: None,
            warnings: vec![ExtractionWarning::InvalidDueDate],
        };
        let value = serde_json::to_value(finish_recognition(
            local(),
            Ok(Some(parsed)),
            Some("本地读取".into()),
        ))
        .unwrap();
        assert_eq!(value["kind"], "ai");
        assert_eq!(value["draft"]["title"], "核对初稿");
        assert!(value["draft"].get("dueAt").unwrap().is_null());
        assert_eq!(value["draft"]["attachmentPaths"][0], "synthetic-image");
        assert!(value["message"].as_str().unwrap().contains("完成日期"));
    }

    #[test]
    fn official_vision_sends_original_image_and_never_falls_back_to_text() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let base = ParsedExtraction {
            title: Some("核对初稿".into()),
            customer_name: None,
            note: None,
            received_at: None,
            due_at: None,
            warnings: vec![],
        };
        // 直传成功：complete 收到图片 base64。
        let mut saw_vision = false;
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || Ok(input("", Some("img"))),
            |_| {
                let mut document = crate::local_extract::LocalDocument::default();
                document.text = "虚构客户：请核对初稿".into();
                Ok(document)
            },
            |id| {
                assert_eq!(id, "img");
                Ok(vec!["BASE64PNG".into()])
            },
            |_, _, _, _, vision| {
                assert_eq!(vision, Some(&["BASE64PNG".to_string()][..]));
                saw_vision = true;
                Ok(Some(base.clone()))
            },
            now,
        )
        .unwrap();
        assert!(saw_vision);
        assert_eq!(
            serde_json::to_value(result).unwrap()["draft"]["title"],
            "核对初稿"
        );
        // 直传失败（模型/网络错误或截图无法处理）：直接报错，不降级为整屏 OCR 文本。
        let mut calls = 0;
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || Ok(input("", Some("img"))),
            |_| panic!("official 直传路径不得使用本地 OCR"),
            |_| Ok(vec!["BASE64PNG".into()]),
            |_, _, _, _, vision| {
                calls += 1;
                assert!(vision.is_some(), "只允许带图调用");
                Err("直传失败".into())
            },
            now,
        );
        assert_eq!(calls, 1, "失败后不得再次用文本调用");
        let value = serde_json::to_value(result.unwrap()).unwrap();
        assert_eq!(value["kind"], "local");
        assert!(
            value["message"].as_str().unwrap().contains("直传失败"),
            "失败以明确提示呈现: {value}"
        );
    }

    #[test]
    fn official_vision_failure_via_processing_never_falls_back_to_text() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || Ok(input("", Some("img"))),
            |_| panic!("official 路径不得使用本地 OCR"),
            |_| Err("图片解码失败".into()),
            |_, _, _, _, _| panic!("截图处理失败不得继续调用模型"),
            now,
        );
        let value = serde_json::to_value(result.unwrap()).unwrap();
        assert_eq!(value["kind"], "local");
        assert!(
            value["message"].as_str().unwrap().contains("截图无法识别"),
            "失败以明确提示呈现: {value}"
        );
    }

    #[test]
    fn summary_only_keeps_screenshot_and_key_points_in_note_without_ai_success() {
        let parsed = ParsedExtraction {
            customer_name: None,
            title: None,
            note: Some("10 分钟后热饭，热好就关火".into()),
            received_at: None,
            due_at: None,
            warnings: vec![],
        };
        let value = serde_json::to_value(finish_recognition(
            local(),
            Ok(Some(parsed)),
            Some("本地读取".into()),
        ))
        .unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(value["draft"]["note"], "10 分钟后热饭，热好就关火");
        assert_eq!(value["draft"]["attachmentPaths"][0], "synthetic-image");
        assert!(value["message"].as_str().unwrap().contains("关键信息"));
    }

    #[test]
    fn local_reading_preserves_manual_dates_and_never_claims_ai_success() {
        let value = serde_json::to_value(finish_recognition(
            local(),
            Ok(None),
            Some("未配置 AI，已读取原文".into()),
        ))
        .unwrap();
        assert_eq!(value["kind"], "local");
        assert!(value["draft"].get("dueAt").is_none());
    }

    #[test]
    fn clipboard_without_recognizable_image_keeps_all_attachments() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Ok(("official".into(), String::new())),
            || {
                Ok(ClipboardInput {
                    text: String::new(),
                    attachment_paths: vec!["report.docx".into(), "shortcut.lnk".into()],
                    recognition_attachment: None,
                    notice: Some("已保留 2 个附件，暂未识别出可整理的待办内容".into()),
                })
            },
            |_| panic!("没有可识别图片时不得调用 OCR"),
            |_| panic!("没有可识别图片时不得调用视觉模型"),
            |_, _, _, _, _| panic!("没有可识别图片时不得调用模型"),
            now,
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "local");
        assert_eq!(
            value["draft"]["attachmentPaths"],
            serde_json::json!(["report.docx", "shortcut.lnk"])
        );
        assert!(value["message"].as_str().unwrap().contains("2 个附件"));
    }

    #[test]
    fn recognition_permit_rejects_overlap_and_releases_after_failure() {
        let first = RecognitionPermit::acquire().unwrap();
        assert!(RecognitionPermit::acquire().is_err());
        drop(first);
        assert!(RecognitionPermit::acquire().is_ok());
    }

    #[test]
    fn byok_vision_sends_image_first_and_never_ocrs() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let parsed = ParsedExtraction {
            customer_name: Some("虚构客户".into()),
            title: Some("核对初稿".into()),
            note: None,
            received_at: None,
            due_at: None,
            warnings: vec![],
        };
        let result = arrange_clipboard(
            || Ok(("qwen".into(), "byok-key".into())),
            || Ok(input("", Some("img"))),
            |_| panic!("视觉直传成功时不得使用本地 OCR"),
            |id| {
                assert_eq!(id, "img");
                Ok(vec!["BASE64PNG".into()])
            },
            |_, _, _, _, vision| {
                assert_eq!(vision, Some(&["BASE64PNG".to_string()][..]));
                Ok(Some(parsed.clone()))
            },
            now,
        )
        .unwrap();
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["kind"], "ai");
        assert_eq!(value["draft"]["title"], "核对初稿");
    }

    #[test]
    fn byok_vision_failure_falls_back_to_ocr_text_without_image() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let mut calls = 0;
        let result = arrange_clipboard(
            || Ok(("glm".into(), "byok-key".into())),
            || Ok(input("", Some("img"))),
            |_| {
                let mut document = crate::local_extract::LocalDocument::default();
                document.text = "虚构客户：请核对初稿".into();
                Ok(document)
            },
            |_| Err("模型无视觉权限".into()),
            |_, _, _, _, vision| {
                calls += 1;
                assert!(vision.is_none(), "降级路径不带图");
                Ok(Some(ParsedExtraction {
                    customer_name: None,
                    title: Some("核对初稿".into()),
                    note: None,
                    received_at: None,
                    due_at: None,
                    warnings: vec![],
                }))
            },
            now,
        )
        .unwrap();
        assert_eq!(calls, 1);
        assert_eq!(
            serde_json::to_value(result).unwrap()["draft"]["title"],
            "核对初稿"
        );
    }

    #[test]
    fn rejected_selection_never_reads_clipboard_ocr_or_model() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap();
        let result = arrange_clipboard(
            || Err("智能整理尚未开启".into()),
            || panic!("must not read clipboard"),
            |_| panic!("must not OCR"),
            |_| panic!("must not read vision"),
            |_, _, _, _, _| panic!("must not call model"),
            now,
        );
        assert!(matches!(result, Err(message) if message == "智能整理尚未开启"));
    }

    #[test]
    fn three_byok_providers_pipeline_http_parse_and_sqlite_reopen() {
        use pometodo_core::{
            local::LocalStorage,
            models::TodoDraft,
            smart_arrange::{SmartArrangePreferences, SmartArrangeSource},
        };
        for provider in ["deepseek", "qwen", "glm"] {
            for image_input in [false, true] {
                let dir = tempfile::tempdir().unwrap();
                let mut storage = LocalStorage::open(dir.path()).unwrap();
                storage
                    .repo
                    .update_settings(serde_json::json!({"aiProvider":provider}))
                    .unwrap();
                storage
                    .repo
                    .set_smart_arrange_preferences(SmartArrangePreferences {
                        enabled: true,
                        source: SmartArrangeSource::Byok,
                    })
                    .unwrap();
                crate::secrets::KeyStore::new(&storage.profile_directory.join("secrets"))
                    .save(provider, "synthetic-only-key")
                    .unwrap();
                let png = include_bytes!("../tests/fixtures/local-ocr.png");
                let attachment = storage.attachment_store().unwrap().save_png(png).unwrap();
                let content = serde_json::json!({"customerName":"虚构客户","title":"核对初稿","note":"测试说明","receivedAt":null,"dueAt":null}).to_string();
                let envelope = serde_json::json!({"choices":[{"message":{"role":"assistant","content":content},"finish_reason":"stop"}]}).to_string();
                let (url, server) = crate::ai_http::tests::server(
                    "200 OK",
                    "",
                    envelope,
                    std::time::Duration::ZERO,
                );
                let result = arrange_clipboard(
                    || crate::smart_arrange::selected_user_key(&storage),
                    || {
                        Ok(ClipboardInput {
                            text: if image_input {
                                String::new()
                            } else {
                                "虚构客户：请核对初稿".into()
                            },
                            attachment_paths: vec![attachment.clone()],
                            recognition_attachment: image_input.then(|| attachment.clone()),
                            notice: None,
                        })
                    },
                    |_| {
                        assert!(image_input);
                        let mut document = crate::local_extract::LocalDocument::default();
                        document.text = "虚构客户：请核对初稿".into();
                        Ok(document)
                    },
                    |_| {
                        // 视觉模型对中转/无视觉 key 可能失败：降级 OCR 文本路径（本用例专测降级）。
                        assert!(image_input);
                        Err("vision_not_available".into())
                    },
                    |selected, key, text, context, _vision| {
                        assert_eq!(selected, provider);
                        assert_eq!(
                            context.kind,
                            if image_input {
                                InputKind::Ocr
                            } else {
                                InputKind::Text
                            }
                        );
                        extract_text(text, context, |messages| {
                            AiHttp::complete_loopback(&url, selected, key, messages)
                                .map_err(|e| e.to_string())
                        })
                    },
                    chrono::DateTime::parse_from_rfc3339("2026-09-06T10:00:00+08:00").unwrap(),
                )
                .unwrap();
                let request = server.join().unwrap();
                assert!(request.contains("synthetic-only-key"));
                let RecognitionResult::Ai { draft, .. } = result else {
                    panic!("expected parsed AI result")
                };
                let saved = storage
                    .repo
                    .create(TodoDraft {
                        repeat: None,
                        steps: None,
                        completed_step_id: None,
                        customer_name: draft.customer_name.unwrap(),
                        category: String::new(),
                        title: draft.title,
                        note: draft.note.unwrap(),
                        received_at: "2026-09-06T10:00:00+08:00".into(),
                        start_at: None,
                        due_at: draft.due_at,
                        reminder_at: None,
                        attachment_paths: draft.attachment_paths,
                    })
                    .unwrap();
                drop(storage);
                let reopened = LocalStorage::open(dir.path()).unwrap();
                let tasks = reopened.repo.list().unwrap();
                assert_eq!(tasks[0].id, saved.id);
                assert_eq!(tasks[0].title, "核对初稿");
                assert_eq!(
                    std::fs::read(
                        reopened
                            .attachment_store()
                            .unwrap()
                            .path_for(&attachment)
                            .unwrap()
                    )
                    .unwrap(),
                    png
                );
            }
        }
    }
}

struct ClipboardInput {
    text: String,
    attachment_paths: Vec<String>,
    recognition_attachment: Option<String>,
    notice: Option<String>,
}

// 依赖边界用于隔离剪贴板/本地 OCR/HTTP；生产与离线联测执行同一个流程。
/// 聊天/截图识别编排：
/// 官方服务截图 → 原图视觉直传（模型自行区分界面区域，不做本地裁剪/规则）；
/// 直传失败 → 明确报错，不降级为「整屏 OCR 文本」——无图文本会把左栏界面文字当成聊天内容（串词根源）。
/// 自带 Key 截图 → OCR 文本路径（自带模型按文字接口处理）；文本剪贴板 → 直接识别。
fn arrange_clipboard(
    select: impl FnOnce() -> Result<(String, String), String>,
    read: impl FnOnce() -> Result<ClipboardInput, String>,
    ocr: impl FnMut(&str) -> Result<crate::local_extract::LocalDocument, String>,
    vision: impl FnMut(&str) -> Result<Vec<String>, String>,
    complete: impl FnMut(
        &str,
        &str,
        &str,
        &ExtractionContext,
        Option<&[String]>,
    ) -> Result<Option<ParsedExtraction>, String>,
    now: chrono::DateTime<chrono::FixedOffset>,
) -> Result<RecognitionResult, String> {
    let (provider, key) = select()?;
    let input = read()?;
    let kind = if input.text.trim().is_empty() {
        InputKind::Ocr
    } else {
        InputKind::Text
    };
    let context = ExtractionContext { now, kind };
    let attachment_paths = input.attachment_paths;
    let recognition_attachment = input.recognition_attachment;
    let notice = input.notice;
    let is_text_mode = !input.text.trim().is_empty();
    let mut ocr = ocr;
    let mut vision = vision;
    let mut complete = complete;

    let extracted: Result<Option<ParsedExtraction>, String> = if is_text_mode {
        complete(&provider, &key, &input.text, &context, None)
    } else {
        match recognition_attachment.as_deref() {
            None => {
                let message = match notice {
                    Some(message) => message,
                    None if attachment_paths.is_empty() => "剪贴板中没有可整理或保存的内容".into(),
                    None => format!(
                        "已保留 {} 个附件，暂未识别出可整理的待办内容",
                        attachment_paths.len()
                    ),
                };
                return Ok(RecognitionResult::Local {
                    draft: RecognitionDraft {
                        attachment_paths,
                        customer_name: None,
                        note: None,
                    },
                    message,
                    failure: None,
                });
            }
            Some(id) => {
                if provider == "official" {
                    // 只走原图直传。失败即报错重试，不换无图文本路径（串词隐患）。
                    match vision(id) {
                        Ok(images) => complete(&provider, &key, "", &context, Some(&images)),
                        Err(error) => Err(format!("截图无法识别：{error}，请重试或换更清晰的截图")),
                    }
                } else {
                    // 自带 Key：视觉直传优先（AI 直接识图）；任何失败回退 OCR 文本（兼容无视觉模型/中转 key）。
                    let vision_result = vision(id)
                        .and_then(|images| complete(&provider, &key, "", &context, Some(&images)));
                    match vision_result {
                        Ok(value) => Ok(value),
                        Err(_) => match ocr(id) {
                            Ok(document) => {
                                let text = truncate_document(&document.text);
                                complete(&provider, &key, &text, &context, None)
                            }
                            Err(error) => Err(error),
                        },
                    }
                }
            }
        }
    };
    // 提取失败也保留已经捕获的文字，选区原剪贴板恢复后仍能手动确认并保存。
    let note = (is_text_mode && extracted.is_err()).then_some(input.text);
    Ok(finish_recognition(
        RecognitionDraft {
            attachment_paths,
            customer_name: None,
            note,
        },
        extracted,
        notice,
    ))
}

/// 共享识别编排：选择来源、读取输入、OCR/视觉压缩、调用模型与兜底降级。
/// 识别追踪日志（仅元信息：模式/附件id/结果类型；不含正文与密钥）。
fn trace_recognition(
    app: &tauri::AppHandle,
    mode: &str,
    id: Option<&str>,
    result: &Result<RecognitionResult, String>,
) {
    let kind = match result {
        Ok(value) => serde_json::to_value(value)
            .map(|v| v["kind"].as_str().map_or("ai?".into(), |k| k.to_string()))
            .unwrap_or_else(|_| "?".into()),
        Err(_) => "error".into(),
    };
    let root = {
        let state = app.state::<StorageState>();
        let guard = state.inner.lock().ok();
        guard
            .and_then(|guard| {
                guard
                    .as_ref()
                    .ok()
                    .map(|storage| storage.profile_directory.clone())
            })
            .map(|path| path.clone())
    };
    let Some(root) = root else { return };
    let _ = std::fs::create_dir_all(root.join("logs"));
    let line = format!(
        "[{}] mode={} id={} result={}
",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        mode,
        id.unwrap_or("-"),
        kind
    );
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("logs").join("recognize.log"))
        .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()));
}

fn run_recognition(
    app: &tauri::AppHandle,
    read: impl FnOnce() -> Result<ClipboardInput, String>,
) -> Result<RecognitionResult, String> {
    let (preferences, root) = {
        let state = app.state::<StorageState>();
        let guard = state.inner.lock().map_err(|_| "无法读取智能整理设置")?;
        let storage = guard.as_ref().map_err(Clone::clone)?;
        (
            crate::distribution::effective_preferences(storage.repo.smart_arrange_preferences()?),
            storage.profile_directory.clone(),
        )
    };
    arrange_clipboard(
        || {
            crate::smart_arrange::require_enabled(&preferences)?;
            if preferences.source == pometodo_core::smart_arrange::SmartArrangeSource::Official {
                let (available, message) = crate::service_extension::available(&root)?;
                if !available {
                    return Err(message);
                }
                return Ok(("official".into(), String::new()));
            }
            let state = app.state::<StorageState>();
            let guard = state.inner.lock().map_err(|_| "无法读取智能整理设置")?;
            crate::smart_arrange::selected_user_key(guard.as_ref().map_err(Clone::clone)?)
        },
        read,
        |id| {
            let state = app.state::<StorageState>();
            let path = {
                let guard = state.inner.lock().map_err(|_| "截图存储不可用")?;
                guard
                    .as_ref()
                    .map_err(Clone::clone)?
                    .attachment_store()?
                    .path_for(id)?
            };
            crate::ocr::recognize_document(&path)
        },
        |id| {
            let state = app.state::<StorageState>();
            let path = {
                let guard = state.inner.lock().map_err(|_| "截图存储不可用")?;
                guard
                    .as_ref()
                    .map_err(Clone::clone)?
                    .attachment_store()?
                    .path_for(id)?
            };
            prepare_vision_image(&path)
        },
        |provider, key, text, context, vision| {
            let result = if provider == "official" {
                crate::service_extension::extract(
                    &root,
                    text,
                    context,
                    vision,
                    app.state::<DiagnosticsState>().inner().clone(),
                )
            } else {
                extract_with_user_key(
                    provider,
                    key,
                    text,
                    context,
                    vision,
                    &app.state::<DiagnosticsState>(),
                )
            };
            // 图片整理失败时给出更具体的引导；网络等其他失败保持原提示。
            result.map_err(|error| {
                if context.kind == InputKind::Ocr && error.contains("未能整理出待办") {
                    "未能从截图整理出待办，可换更清晰的截图或手动填写".into()
                } else {
                    error
                }
            })
        },
        chrono::Local::now().fixed_offset(),
    )
}

/// 已捕获的划词快照，不再次模拟复制；与快捷键共用识别许可与来源设置。
pub(crate) async fn recognize_capture_text(app: tauri::AppHandle, text: String) -> Result<Vec<serde_json::Value>, String> {
    let permit = RecognitionPermit::acquire()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let (preferences, root, credentials) = {
            let state = app.state::<StorageState>();
            let guard = state.inner.lock().map_err(|_| "无法读取智能整理设置")?;
            let storage = guard.as_ref().map_err(Clone::clone)?;
            let p = crate::distribution::effective_preferences(storage.repo.smart_arrange_preferences()?);
            crate::smart_arrange::require_enabled(&p)?;
            let credentials = if p.source == pometodo_core::smart_arrange::SmartArrangeSource::Official { None } else { Some(crate::smart_arrange::selected_user_key(storage)?) };
            (p, storage.profile_directory.clone(), credentials)
        };
        let context = ExtractionContext { now: chrono::Local::now().fixed_offset(), kind: InputKind::Text };
        // 同一输入在两种来源下都先校验，避免无效内容请求或扣次。
        let messages = ai_extract::build_batch_messages(&text, &context).map_err(|e|e.to_string())?;
        let tasks = if preferences.source == pometodo_core::smart_arrange::SmartArrangeSource::Official {
            #[cfg(feature="official-services")]
            { crate::official::extract_batch(&root, &text, &context)? }
            #[cfg(not(feature="official-services"))]
            { let _ = root; return Err("请先配置智能整理服务".into()); }
        } else {
            let (provider,key) = credentials.ok_or("请先配置智能整理服务")?;
            let content = AiHttp::new().and_then(|http|http.complete_batch(&provider,&key,&messages)).map_err(|e|e.to_string())?;
            ai_extract::parse_batch_response(&content,&context).map_err(|e|e.to_string())?
        };
        Ok(tasks.into_iter().map(|task|serde_json::json!({"customerName":task.customer_name,"title":task.title,"note":task.note,"receivedAt":task.received_at,"dueAt":task.due_at,"attachmentPaths":[],"warnings":task.warnings.iter().map(|v|format!("{v:?}")).collect::<Vec<_>>()})).collect())
    }).await.map_err(|_|"划词整理未完成".to_string())?
}

/// 粘贴并整理：识别剪贴板内容。
#[tauri::command]
pub async fn pometodo_recognize_clipboard(
    app: tauri::AppHandle,
) -> Result<RecognitionResult, String> {
    let permit = RecognitionPermit::acquire()?;
    let read = {
        let app = app.clone();
        move || {
            let _guard = crate::selection_capture::clipboard_gate::acquire()?;
            capture_clipboard(&app, false, false)
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let result = run_recognition(&app, read);
        trace_recognition(&app, "clipboard", None, &result);
        result
    })
    .await
    .map_err(|_| "读取剪贴板未完成".to_string())?
}

/// 全局快捷整理：先通过 Ctrl+C 取得别的程序当前选中的文字或图片，再走同一套剪贴板整理流程。
#[tauri::command]
pub async fn pometodo_recognize_selection(
    app: tauri::AppHandle,
    trigger_key: String,
    target_window: Option<String>,
    target_process_id: Option<u32>,
) -> Result<RecognitionResult, String> {
    let permit = RecognitionPermit::acquire()?;
    #[cfg(not(target_os = "macos"))]
    let owner_window = selection_clipboard_owner_window(&app)?;
    #[cfg(not(target_os = "macos"))]
    let target_window = target_window
        .and_then(|value| value.parse::<isize>().ok())
        .filter(|window| *window != 0)
        .ok_or_else(|| "没有记录到按下快捷键时的选区窗口，请重新选择后重试".to_string())?;
    let target_process_id = target_process_id
        .filter(|process_id| *process_id != 0)
        .ok_or_else(|| "没有记录到选区所属程序，请重新选择后重试".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let selection_app = app.clone();
        // 在任何网络预检前立刻复制并读出内容，固定用户按下快捷键时的选区。
        // 服务预检失败时把已捕获内容转成可确认的本地草稿，不丢选区或附件。
        let map_text = |text| ClipboardInput {
            text,
            attachment_paths: vec![],
            recognition_attachment: None,
            notice: None,
        };
        let read_copied = || capture_clipboard(&selection_app, false, true);
        #[cfg(not(target_os = "macos"))]
        let confirm_copy = false;
        #[cfg(not(target_os = "macos"))]
        let selected = crate::selection_copy::capture_selected_clipboard(
            owner_window,
            target_window,
            target_process_id,
            &trigger_key,
            map_text,
            read_copied,
        );
        #[cfg(target_os = "macos")]
        let (selected, confirm_copy) = match crate::selection_copy::macos::capture(
            target_process_id,
            &trigger_key,
            map_text,
            read_copied,
        ) {
            Ok((selected, confirm)) => (Ok(selected), confirm),
            Err(error) => (Err(error), false),
        };
        let result = selected.and_then(|selected| {
            let mut input = selected.value;
            let clipboard_restore_warning = selected.warning;
            input.notice =
                combine_selection_notice(input.notice, clipboard_restore_warning.clone());
            if input.text.trim().is_empty() && input.attachment_paths.is_empty() {
                return Err(combine_selection_error(
                    "没有检测到复制的文字或图片，请先选中内容后重试".into(),
                    input.notice,
                ));
            }
            arrange_or_confirm_selection(input, confirm_copy, |input| {
                let mut input = Some(input);
                let arranged = run_recognition(&app, || {
                    input
                        .take()
                        .ok_or_else(|| "选中内容已被读取，请重新按快捷键".into())
                });
                match arranged {
                    Err(error) => {
                        if let Some(captured) = input.take() {
                            Ok(local_selection_fallback(error, captured, true))
                        } else {
                            Err(combine_selection_error(error, clipboard_restore_warning))
                        }
                    }
                    result => result,
                }
            })
        });
        trace_recognition(&app, "selection-shortcut", None, &result);
        result
    })
    .await
    .map_err(|_| "选中内容快捷整理未完成".to_string())?
}

fn arrange_or_confirm_selection(
    input: ClipboardInput,
    confirm_copy: bool,
    arrange: impl FnOnce(ClipboardInput) -> Result<RecognitionResult, String>,
) -> Result<RecognitionResult, String> {
    if confirm_copy {
        return Ok(local_selection_fallback(
            "复制内容来源需先确认，尚未发送给 AI".into(),
            input,
            false,
        ));
    }
    arrange(input)
}

fn combine_selection_error(error: String, notice: Option<String>) -> String {
    let mut messages = vec![error];
    messages.extend(notice);
    messages.join("；")
}

fn combine_selection_notice(
    notice: Option<String>,
    clipboard_restore_warning: Option<String>,
) -> Option<String> {
    match (notice, clipboard_restore_warning) {
        (Some(notice), Some(warning)) => Some(format!("{notice}；{warning}")),
        (Some(notice), None) => Some(notice),
        (None, Some(warning)) => Some(warning),
        (None, None) => None,
    }
}

fn local_selection_fallback(
    error: String,
    input: ClipboardInput,
    failure: bool,
) -> RecognitionResult {
    let note = (!input.text.trim().is_empty()).then_some(input.text);
    let message = combine_selection_error(error, input.notice);
    RecognitionResult::Local {
        draft: RecognitionDraft {
            attachment_paths: input.attachment_paths,
            customer_name: None,
            note,
        },
        message: format!("{message}；选中内容已带入待办草稿，请检查并保存，或稍后重试智能整理"),
        failure: failure.then_some(true),
    }
}

#[cfg(target_os = "windows")]
fn selection_clipboard_owner_window(app: &tauri::AppHandle) -> Result<isize, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "待办窗口不可用，无法安全恢复剪贴板".to_string())?;
    window
        .hwnd()
        .map(|handle| handle.0 as isize)
        .map_err(|error| format!("读取待办窗口句柄失败：{error}"))
}

#[cfg(not(target_os = "windows"))]
fn selection_clipboard_owner_window(_app: &tauri::AppHandle) -> Result<isize, String> {
    Err("选中内容快捷整理目前只支持 Windows 桌面版".into())
}

/// 粘贴并整理：优先识别附件箱中最新的一张截图。
#[tauri::command]
pub async fn pometodo_recognize_attachment(
    app: tauri::AppHandle,
    id: String,
) -> Result<RecognitionResult, String> {
    let permit = RecognitionPermit::acquire()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let result = run_recognition(&app, || {
            Ok(ClipboardInput {
                text: String::new(),
                attachment_paths: vec![id.clone()],
                recognition_attachment: Some(id.clone()),
                notice: None,
            })
        });
        trace_recognition(&app, "attachment", Some(&id), &result);
        result
    })
    .await
    .map_err(|_| "读取附件识别未完成".to_string())?
}
