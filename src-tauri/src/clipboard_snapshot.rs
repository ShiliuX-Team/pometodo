//! 完整剪贴板快照实现，复制自作者自有 PomeType：`src-tauri/src/clipboard_snapshot.rs`。
//! 用于 PomeTodo 跨应用快捷整理前后无损保存并按剪贴板序列安全恢复。
//! 仅用于显式取词短时替换剪贴板时的完整快照。
//!
//! 普通格式复制为进程自有内存；位图、调色板和图元文件复制为进程自有
//! GDI 资源。快照绝不保存 `IDataObject` 等线程绑定对象。任一格式不能安全
//! 独立保存时，整体捕获立即失败；F01 调用方不会在快照失败时执行复制，避免
//! 覆盖用户原剪贴板；不会保存或复用任何 OLE 对象。

#[cfg(target_os = "windows")]
const CLIPBOARD_SNAPSHOT_MAX_BYTES: usize = 32 * 1024 * 1024;

#[cfg(target_os = "windows")]
fn clipboard_payload_fits_limit(size: usize, remaining: usize) -> bool {
    size > 0 && size <= CLIPBOARD_SNAPSHOT_MAX_BYTES && size <= remaining
}

#[cfg(target_os = "windows")]
fn bitmap_snapshot_size(
    bitmap: &windows::Win32::Graphics::Gdi::BITMAP,
    remaining: usize,
) -> Result<usize, String> {
    if bitmap.bmWidth <= 0 || bitmap.bmHeight <= 0 || bitmap.bmWidthBytes <= 0 {
        return Err("clipboard bitmap dimensions are unavailable".to_string());
    }
    let conservative_row_bytes = usize::try_from(bitmap.bmWidth)
        .ok()
        .and_then(|width| width.checked_mul(4))
        .and_then(|bytes| bytes.checked_add(3))
        .map(|bytes| bytes & !3)
        .ok_or_else(|| "clipboard bitmap dimensions overflow".to_string())?;
    let row_bytes = usize::try_from(bitmap.bmWidthBytes)
        .map_err(|_| "clipboard bitmap dimensions are invalid".to_string())?
        .max(conservative_row_bytes);
    let size = row_bytes
        .checked_mul(bitmap.bmHeight as usize)
        .ok_or_else(|| "clipboard bitmap dimensions overflow".to_string())?;
    if !clipboard_payload_fits_limit(size, remaining) {
        return Err("clipboard bitmap exceeds snapshot limit".to_string());
    }
    Ok(size)
}

const CF_BITMAP_ID: u32 = 2;
const CF_METAFILEPICT_ID: u32 = 3;
const CF_PALETTE_ID: u32 = 9;
const CF_ENHMETAFILE_ID: u32 = 14;
const CF_OWNERDISPLAY_ID: u32 = 0x0080;
const CF_DSPBITMAP_ID: u32 = 0x0082;
const CF_DSPMETAFILEPICT_ID: u32 = 0x0083;
const CF_DSPENHMETAFILE_ID: u32 = 0x008E;

/// 所有能复制为独立内存或独立 GDI 资源的格式都可恢复；所有者绘制格式依赖
/// 原窗口在稍后提供数据，无法做无损快照，因此必须拒绝。
pub fn raw_clipboard_format_is_restorable(format: u32) -> bool {
    format != CF_OWNERDISPLAY_ID
}

#[cfg(target_os = "windows")]
struct ClipboardFormatBlob {
    format: u32,
    bytes: Vec<u8>,
}

#[cfg(target_os = "windows")]
struct OwnedBitmap(windows::Win32::Graphics::Gdi::HBITMAP);

// GDI 句柄属于当前进程而非创建线程；本类型唯一持有句柄并只允许所有权移动，
// 不会并发访问同一对象，因此可在线程间移动后恢复或释放。
#[cfg(target_os = "windows")]
unsafe impl Send for OwnedBitmap {}

#[cfg(target_os = "windows")]
impl OwnedBitmap {
    fn into_raw(mut self) -> windows::Win32::Foundation::HANDLE {
        let handle = windows::Win32::Foundation::HANDLE(self.0 .0);
        self.0 = windows::Win32::Graphics::Gdi::HBITMAP::default();
        handle
    }
}

#[cfg(target_os = "windows")]
impl Drop for OwnedBitmap {
    fn drop(&mut self) {
        use windows::Win32::Graphics::Gdi::{DeleteObject, HGDIOBJ};

        if !self.0 .0.is_null() {
            let _ = unsafe { DeleteObject(HGDIOBJ(self.0 .0)) };
        }
    }
}

#[cfg(target_os = "windows")]
struct OwnedMetaFile(windows::Win32::Graphics::Gdi::HMETAFILE);

#[cfg(target_os = "windows")]
unsafe impl Send for OwnedMetaFile {}

#[cfg(target_os = "windows")]
impl OwnedMetaFile {
    fn into_raw(mut self) -> windows::Win32::Graphics::Gdi::HMETAFILE {
        let handle = self.0;
        self.0 = windows::Win32::Graphics::Gdi::HMETAFILE::default();
        handle
    }
}

#[cfg(target_os = "windows")]
impl Drop for OwnedMetaFile {
    fn drop(&mut self) {
        use windows::Win32::Graphics::Gdi::DeleteMetaFile;

        if !self.0 .0.is_null() {
            let _ = unsafe { DeleteMetaFile(self.0) };
        }
    }
}

#[cfg(target_os = "windows")]
struct OwnedEnhancedMetaFile(windows::Win32::Graphics::Gdi::HENHMETAFILE);

#[cfg(target_os = "windows")]
unsafe impl Send for OwnedEnhancedMetaFile {}

#[cfg(target_os = "windows")]
impl OwnedEnhancedMetaFile {
    fn into_raw(mut self) -> windows::Win32::Foundation::HANDLE {
        let handle = windows::Win32::Foundation::HANDLE(self.0 .0);
        self.0 = windows::Win32::Graphics::Gdi::HENHMETAFILE::default();
        handle
    }
}

#[cfg(target_os = "windows")]
impl Drop for OwnedEnhancedMetaFile {
    fn drop(&mut self) {
        use windows::Win32::Graphics::Gdi::DeleteEnhMetaFile;

        if !self.0 .0.is_null() {
            let _ = unsafe { DeleteEnhMetaFile(self.0) };
        }
    }
}

#[cfg(target_os = "windows")]
enum ClipboardFormatSnapshot {
    Memory(ClipboardFormatBlob),
    Bitmap {
        format: u32,
        bitmap: OwnedBitmap,
    },
    MetafilePict {
        format: u32,
        mm: i32,
        x_ext: i32,
        y_ext: i32,
        metafile: OwnedMetaFile,
    },
    Palette {
        format: u32,
        entries: Vec<windows::Win32::Graphics::Gdi::PALETTEENTRY>,
    },
    EnhancedMetafile {
        format: u32,
        metafile: OwnedEnhancedMetaFile,
    },
}

#[cfg(target_os = "windows")]
pub(crate) struct FullClipboardSnapshot {
    formats: Vec<ClipboardFormatSnapshot>,
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FullClipboardRestoreOutcome {
    Restored,
    SkippedExternalChange,
    Failed,
}

/// 该枚举刻意只有“进程自有资源”一种快照，不允许重新引入线程绑定的 OLE
/// 对象。保留包装类型是为了让取词调用方的恢复协议保持清晰。
#[cfg(target_os = "windows")]
pub(crate) enum RestorableClipboardSnapshot {
    Owned(FullClipboardSnapshot),
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_restorable_clipboard_snapshot(
    initial_sequence: u32,
    owner_window: windows::Win32::Foundation::HWND,
) -> Result<RestorableClipboardSnapshot, String> {
    use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;

    validate_clipboard_owner_window(owner_window)?;
    if unsafe { GetClipboardSequenceNumber() } != initial_sequence {
        return Err("clipboard changed before snapshot".to_string());
    }
    let snapshot = capture_full_clipboard_snapshot(owner_window)?;
    if unsafe { GetClipboardSequenceNumber() } != initial_sequence {
        return Err("clipboard changed during snapshot".to_string());
    }
    Ok(RestorableClipboardSnapshot::Owned(snapshot))
}

#[cfg(target_os = "windows")]
pub(crate) fn restore_restorable_clipboard_snapshot_if_sequence(
    snapshot: RestorableClipboardSnapshot,
    expected_sequence: u32,
    owner_window: windows::Win32::Foundation::HWND,
) -> FullClipboardRestoreOutcome {
    match snapshot {
        RestorableClipboardSnapshot::Owned(snapshot) => {
            restore_full_clipboard_snapshot_if_sequence(snapshot, expected_sequence, owner_window)
        }
    }
}

#[cfg(target_os = "windows")]
fn validate_clipboard_owner_window(
    owner_window: windows::Win32::Foundation::HWND,
) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow};

    if owner_window.is_invalid() || !unsafe { IsWindow(owner_window) }.as_bool() {
        return Err("剪贴板恢复窗口不可用".to_string());
    }
    let mut process_id = 0;
    let thread_id = unsafe { GetWindowThreadProcessId(owner_window, Some(&mut process_id)) };
    if thread_id == 0 || process_id != std::process::id() {
        return Err("剪贴板恢复窗口不属于当前程序".to_string());
    }
    Ok(())
}

/// 捕获全部当前格式。GDI 格式使用对应复制 API 获得与原剪贴板所有者解耦的
/// 句柄；其他格式必须能按 HGLOBAL 完整读取。
#[cfg(target_os = "windows")]
pub(crate) fn capture_full_clipboard_snapshot(
    owner_window: windows::Win32::Foundation::HWND,
) -> Result<FullClipboardSnapshot, String> {
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EnumClipboardFormats, GetClipboardData, OpenClipboard,
    };

    validate_clipboard_owner_window(owner_window)?;
    unsafe {
        OpenClipboard(owner_window).map_err(|_| "OpenClipboard failed".to_string())?;
        let result = (|| -> Result<FullClipboardSnapshot, String> {
            let mut formats = Vec::new();
            let mut total_bytes = 0usize;
            let mut format = EnumClipboardFormats(0);
            while format != 0 {
                if !raw_clipboard_format_is_restorable(format) {
                    return Err(format!("unsupported clipboard format: {format}"));
                }
                let handle = GetClipboardData(format)
                    .map_err(|_| format!("clipboard data unavailable: {format}"))?;
                let remaining = CLIPBOARD_SNAPSHOT_MAX_BYTES.saturating_sub(total_bytes);
                let (captured, captured_bytes) =
                    capture_clipboard_format(format, handle, remaining)?;
                total_bytes = total_bytes
                    .checked_add(captured_bytes)
                    .ok_or_else(|| "clipboard snapshot too large".to_string())?;
                formats.push(captured);
                format = EnumClipboardFormats(format);
            }
            Ok(FullClipboardSnapshot { formats })
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(target_os = "windows")]
unsafe fn capture_clipboard_format(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    match format {
        CF_BITMAP_ID | CF_DSPBITMAP_ID => capture_bitmap(format, handle, remaining),
        CF_METAFILEPICT_ID | CF_DSPMETAFILEPICT_ID => {
            capture_metafile_pict(format, handle, remaining)
        }
        CF_PALETTE_ID => capture_palette(format, handle, remaining),
        CF_ENHMETAFILE_ID | CF_DSPENHMETAFILE_ID => {
            capture_enhanced_metafile(format, handle, remaining)
        }
        _ => capture_global_memory(format, handle, remaining),
    }
}

#[cfg(target_os = "windows")]
unsafe fn capture_global_memory(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    let memory = HGLOBAL(handle.0);
    let size_bytes = GlobalSize(memory);
    if !clipboard_payload_fits_limit(size_bytes, remaining) {
        return Err(format!("clipboard data exceeds snapshot limit: {format}"));
    }
    let locked = GlobalLock(memory);
    if locked.is_null() {
        return Err(format!("clipboard data cannot be locked: {format}"));
    }
    let mut bytes = vec![0u8; size_bytes];
    std::ptr::copy_nonoverlapping(locked as *const u8, bytes.as_mut_ptr(), size_bytes);
    let _ = GlobalUnlock(memory);
    Ok((
        ClipboardFormatSnapshot::Memory(ClipboardFormatBlob { format, bytes }),
        size_bytes,
    ))
}

#[cfg(target_os = "windows")]
unsafe fn capture_bitmap(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    use windows::Win32::Graphics::Gdi::{GetObjectW, BITMAP, HBITMAP, HGDIOBJ};
    use windows::Win32::UI::WindowsAndMessaging::{
        CopyImage, IMAGE_BITMAP, IMAGE_FLAGS, LR_CREATEDIBSECTION,
    };

    let source = HBITMAP(handle.0);
    let mut description = BITMAP::default();
    let copied_description = GetObjectW(
        HGDIOBJ(source.0),
        std::mem::size_of::<BITMAP>() as i32,
        Some((&mut description as *mut BITMAP).cast()),
    );
    if copied_description != std::mem::size_of::<BITMAP>() as i32 {
        return Err("clipboard bitmap dimensions are unavailable".to_string());
    }
    let bitmap_bytes = bitmap_snapshot_size(&description, remaining)?;

    let copied = CopyImage(
        windows::Win32::Foundation::HANDLE(source.0),
        IMAGE_BITMAP,
        0,
        0,
        LR_CREATEDIBSECTION,
    )
    .or_else(|_| CopyImage(handle, IMAGE_BITMAP, 0, 0, IMAGE_FLAGS(0)))
    .map_err(|error| format!("clipboard bitmap copy failed: {error}"))?;
    Ok((
        ClipboardFormatSnapshot::Bitmap {
            format,
            bitmap: OwnedBitmap(HBITMAP(copied.0)),
        },
        bitmap_bytes,
    ))
}

#[cfg(target_os = "windows")]
unsafe fn capture_metafile_pict(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::Graphics::Gdi::{CopyMetaFileW, GetMetaFileBitsEx};
    use windows::Win32::System::DataExchange::METAFILEPICT;
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    let memory = HGLOBAL(handle.0);
    let size_bytes = GlobalSize(memory);
    if size_bytes < std::mem::size_of::<METAFILEPICT>() {
        return Err(format!(
            "clipboard metafile payload is incomplete: {format}"
        ));
    }
    if !clipboard_payload_fits_limit(size_bytes, remaining) {
        return Err(format!(
            "clipboard metafile exceeds snapshot limit: {format}"
        ));
    }
    let locked = GlobalLock(memory);
    if locked.is_null() {
        return Err(format!(
            "clipboard metafile payload cannot be locked: {format}"
        ));
    }
    let pict = std::ptr::read(locked.cast::<METAFILEPICT>());
    let _ = GlobalUnlock(memory);
    if pict.hMF.0.is_null() {
        return Err(format!("clipboard metafile handle is empty: {format}"));
    }
    let metafile_bytes = GetMetaFileBitsEx(pict.hMF, 0, None) as usize;
    let total_bytes = size_bytes
        .checked_add(metafile_bytes)
        .ok_or_else(|| "clipboard metafile size overflow".to_string())?;
    if metafile_bytes == 0 || !clipboard_payload_fits_limit(total_bytes, remaining) {
        return Err("clipboard metafile exceeds snapshot limit".to_string());
    }
    let copied = CopyMetaFileW(pict.hMF, PCWSTR::null());
    if copied.0.is_null() {
        return Err(format!("clipboard metafile copy failed: {format}"));
    }
    Ok((
        ClipboardFormatSnapshot::MetafilePict {
            format,
            mm: pict.mm,
            x_ext: pict.xExt,
            y_ext: pict.yExt,
            metafile: OwnedMetaFile(copied),
        },
        total_bytes,
    ))
}

#[cfg(target_os = "windows")]
unsafe fn capture_palette(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    use windows::Win32::Graphics::Gdi::{GetPaletteEntries, HPALETTE, PALETTEENTRY};

    let palette = HPALETTE(handle.0);
    let count = GetPaletteEntries(palette, 0, None);
    if count == 0 || count > u16::MAX as u32 {
        return Err("clipboard palette has no bounded entries".to_string());
    }
    let size_bytes = count as usize * std::mem::size_of::<PALETTEENTRY>();
    if !clipboard_payload_fits_limit(size_bytes, remaining) {
        return Err("clipboard palette exceeds snapshot limit".to_string());
    }
    let mut entries = vec![PALETTEENTRY::default(); count as usize];
    if GetPaletteEntries(palette, 0, Some(&mut entries)) != count {
        return Err("clipboard palette copy failed".to_string());
    }
    Ok((
        ClipboardFormatSnapshot::Palette { format, entries },
        size_bytes,
    ))
}

#[cfg(target_os = "windows")]
unsafe fn capture_enhanced_metafile(
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    remaining: usize,
) -> Result<(ClipboardFormatSnapshot, usize), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{CopyEnhMetaFileW, GetEnhMetaFileBits, HENHMETAFILE};

    let source = HENHMETAFILE(handle.0);
    let size_bytes = GetEnhMetaFileBits(source, None) as usize;
    if !clipboard_payload_fits_limit(size_bytes, remaining) {
        return Err("clipboard enhanced metafile exceeds snapshot limit".to_string());
    }
    let copied = CopyEnhMetaFileW(source, PCWSTR::null());
    if copied.0.is_null() {
        return Err(format!("clipboard enhanced metafile copy failed: {format}"));
    }
    Ok((
        ClipboardFormatSnapshot::EnhancedMetafile {
            format,
            metafile: OwnedEnhancedMetaFile(copied),
        },
        size_bytes,
    ))
}

#[cfg(target_os = "windows")]
#[derive(Clone, Copy)]
enum PreparedHandleKind {
    GlobalMemory,
    BitmapOrPalette,
    MetafilePict,
    EnhancedMetafile,
}

#[cfg(target_os = "windows")]
struct PreparedClipboardHandle {
    format: u32,
    handle: windows::Win32::Foundation::HANDLE,
    kind: PreparedHandleKind,
    transferred: bool,
}

#[cfg(target_os = "windows")]
impl PreparedClipboardHandle {
    fn new(
        format: u32,
        handle: windows::Win32::Foundation::HANDLE,
        kind: PreparedHandleKind,
    ) -> Self {
        Self {
            format,
            handle,
            kind,
            transferred: false,
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for PreparedClipboardHandle {
    fn drop(&mut self) {
        use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
        use windows::Win32::Graphics::Gdi::{
            DeleteEnhMetaFile, DeleteMetaFile, DeleteObject, HENHMETAFILE, HGDIOBJ,
        };
        use windows::Win32::System::DataExchange::METAFILEPICT;
        use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};

        if self.transferred || self.handle.is_invalid() {
            return;
        }
        unsafe {
            match self.kind {
                PreparedHandleKind::GlobalMemory => {
                    let _ = GlobalFree(HGLOBAL(self.handle.0));
                }
                PreparedHandleKind::BitmapOrPalette => {
                    let _ = DeleteObject(HGDIOBJ(self.handle.0));
                }
                PreparedHandleKind::EnhancedMetafile => {
                    let _ = DeleteEnhMetaFile(HENHMETAFILE(self.handle.0));
                }
                PreparedHandleKind::MetafilePict => {
                    let memory = HGLOBAL(self.handle.0);
                    let locked = GlobalLock(memory);
                    if !locked.is_null() {
                        let pict = std::ptr::read(locked.cast::<METAFILEPICT>());
                        if !pict.hMF.0.is_null() {
                            let _ = DeleteMetaFile(pict.hMF);
                        }
                        let _ = GlobalUnlock(memory);
                    }
                    let _ = GlobalFree(memory);
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn prepare_restore_handles(
    snapshot: FullClipboardSnapshot,
) -> Result<Vec<PreparedClipboardHandle>, String> {
    snapshot
        .formats
        .into_iter()
        .map(prepare_restore_handle)
        .collect()
}

#[cfg(target_os = "windows")]
fn prepare_restore_handle(
    snapshot: ClipboardFormatSnapshot,
) -> Result<PreparedClipboardHandle, String> {
    match snapshot {
        ClipboardFormatSnapshot::Memory(blob) => prepare_global_memory(blob),
        ClipboardFormatSnapshot::Bitmap { format, bitmap } => Ok(PreparedClipboardHandle::new(
            format,
            bitmap.into_raw(),
            PreparedHandleKind::BitmapOrPalette,
        )),
        ClipboardFormatSnapshot::MetafilePict {
            format,
            mm,
            x_ext,
            y_ext,
            metafile,
        } => prepare_metafile_pict(format, mm, x_ext, y_ext, metafile),
        ClipboardFormatSnapshot::Palette { format, entries } => prepare_palette(format, entries),
        ClipboardFormatSnapshot::EnhancedMetafile { format, metafile } => {
            Ok(PreparedClipboardHandle::new(
                format,
                metafile.into_raw(),
                PreparedHandleKind::EnhancedMetafile,
            ))
        }
    }
}

#[cfg(target_os = "windows")]
fn prepare_global_memory(blob: ClipboardFormatBlob) -> Result<PreparedClipboardHandle, String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, blob.bytes.len())
            .map_err(|error| format!("clipboard restore allocation failed: {error}"))?;
        let locked = GlobalLock(memory);
        if locked.is_null() {
            let _ = GlobalFree(memory);
            return Err("clipboard restore allocation cannot be locked".to_string());
        }
        std::ptr::copy_nonoverlapping(blob.bytes.as_ptr(), locked as *mut u8, blob.bytes.len());
        let _ = GlobalUnlock(memory);
        Ok(PreparedClipboardHandle::new(
            blob.format,
            HANDLE(memory.0),
            PreparedHandleKind::GlobalMemory,
        ))
    }
}

#[cfg(target_os = "windows")]
fn prepare_metafile_pict(
    format: u32,
    mm: i32,
    x_ext: i32,
    y_ext: i32,
    metafile: OwnedMetaFile,
) -> Result<PreparedClipboardHandle, String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::METAFILEPICT;
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, std::mem::size_of::<METAFILEPICT>())
            .map_err(|error| format!("clipboard metafile restore allocation failed: {error}"))?;
        let locked = GlobalLock(memory);
        if locked.is_null() {
            let _ = GlobalFree(memory);
            return Err("clipboard metafile restore allocation cannot be locked".to_string());
        }
        std::ptr::write(
            locked.cast::<METAFILEPICT>(),
            METAFILEPICT {
                mm,
                xExt: x_ext,
                yExt: y_ext,
                hMF: metafile.into_raw(),
            },
        );
        let _ = GlobalUnlock(memory);
        Ok(PreparedClipboardHandle::new(
            format,
            HANDLE(memory.0),
            PreparedHandleKind::MetafilePict,
        ))
    }
}

#[cfg(target_os = "windows")]
fn prepare_palette(
    format: u32,
    entries: Vec<windows::Win32::Graphics::Gdi::PALETTEENTRY>,
) -> Result<PreparedClipboardHandle, String> {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Graphics::Gdi::{CreatePalette, LOGPALETTE};

    let entry_count =
        u16::try_from(entries.len()).map_err(|_| "clipboard palette is too large".to_string())?;
    if entry_count == 0 {
        return Err("clipboard palette is empty".to_string());
    }
    // LOGPALETTE 的尾部是变长数组；u32 存储同时保证结构体所需对齐。
    let mut storage = vec![0u32; entries.len() + 1];
    unsafe {
        let bytes = storage.as_mut_ptr().cast::<u8>();
        std::ptr::write(bytes.cast::<u16>(), 0x0300);
        std::ptr::write(bytes.add(2).cast::<u16>(), entry_count);
        std::ptr::copy_nonoverlapping(
            entries.as_ptr().cast::<u8>(),
            bytes.add(4),
            entries.len() * std::mem::size_of_val(&entries[0]),
        );
        let palette = CreatePalette(bytes.cast::<LOGPALETTE>());
        if palette.0.is_null() {
            return Err("clipboard palette restore creation failed".to_string());
        }
        Ok(PreparedClipboardHandle::new(
            format,
            HANDLE(palette.0),
            PreparedHandleKind::BitmapOrPalette,
        ))
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn restore_full_clipboard_snapshot_if_sequence(
    snapshot: FullClipboardSnapshot,
    expected_sequence: u32,
    owner_window: windows::Win32::Foundation::HWND,
) -> FullClipboardRestoreOutcome {
    restore_full_clipboard_snapshot_inner(snapshot, Some(expected_sequence), owner_window)
}

#[cfg(target_os = "windows")]
fn restore_full_clipboard_snapshot_inner(
    snapshot: FullClipboardSnapshot,
    expected_sequence: Option<u32>,
    owner_window: windows::Win32::Foundation::HWND,
) -> FullClipboardRestoreOutcome {
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard, SetClipboardData,
    };

    if validate_clipboard_owner_window(owner_window).is_err() {
        return FullClipboardRestoreOutcome::Failed;
    }
    let Ok(mut handles) = prepare_restore_handles(snapshot) else {
        return FullClipboardRestoreOutcome::Failed;
    };
    unsafe {
        if OpenClipboard(owner_window).is_err() {
            return FullClipboardRestoreOutcome::Failed;
        }
        let result = (|| -> FullClipboardRestoreOutcome {
            if expected_sequence.is_some_and(|expected| GetClipboardSequenceNumber() != expected) {
                return FullClipboardRestoreOutcome::SkippedExternalChange;
            }
            if EmptyClipboard().is_err() {
                return FullClipboardRestoreOutcome::Failed;
            }
            for prepared in &mut handles {
                if SetClipboardData(prepared.format, prepared.handle).is_err() {
                    return FullClipboardRestoreOutcome::Failed;
                }
                prepared.transferred = true;
            }
            FullClipboardRestoreOutcome::Restored
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(all(test, target_os = "windows"))]
mod restore_safety_tests {
    use super::{
        bitmap_snapshot_size, clipboard_payload_fits_limit, validate_clipboard_owner_window,
        CLIPBOARD_SNAPSHOT_MAX_BYTES,
    };
    use windows::Win32::{Foundation::HWND, Graphics::Gdi::BITMAP};

    #[test]
    fn restore_requires_a_real_window_owner() {
        assert!(validate_clipboard_owner_window(HWND(std::ptr::null_mut())).is_err());
    }

    #[test]
    fn clipboard_payload_limits_are_checked_before_allocation() {
        assert!(!clipboard_payload_fits_limit(
            0,
            CLIPBOARD_SNAPSHOT_MAX_BYTES
        ));
        assert!(clipboard_payload_fits_limit(
            CLIPBOARD_SNAPSHOT_MAX_BYTES,
            CLIPBOARD_SNAPSHOT_MAX_BYTES
        ));
        assert!(!clipboard_payload_fits_limit(
            CLIPBOARD_SNAPSHOT_MAX_BYTES + 1,
            CLIPBOARD_SNAPSHOT_MAX_BYTES + 1
        ));
        assert!(!clipboard_payload_fits_limit(8, 7));
    }

    #[test]
    fn bitmap_dimensions_are_bounded_before_copying_gdi_resources() {
        let bitmap = BITMAP {
            bmWidth: 100,
            bmHeight: 50,
            bmWidthBytes: 400,
            bmPlanes: 1,
            bmBitsPixel: 32,
            ..BITMAP::default()
        };
        assert_eq!(bitmap_snapshot_size(&bitmap, 20_000).unwrap(), 20_000);
        assert!(bitmap_snapshot_size(&bitmap, 19_999).is_err());

        let oversized = BITMAP {
            bmWidth: CLIPBOARD_SNAPSHOT_MAX_BYTES as i32,
            bmHeight: 2,
            bmWidthBytes: CLIPBOARD_SNAPSHOT_MAX_BYTES as i32,
            bmPlanes: 1,
            bmBitsPixel: 32,
            ..BITMAP::default()
        };
        assert!(bitmap_snapshot_size(&oversized, CLIPBOARD_SNAPSHOT_MAX_BYTES).is_err());
    }
}
