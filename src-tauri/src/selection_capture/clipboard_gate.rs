//! 快捷复制和划词worker共享同一命名锁，防止临时剪贴板操作交叉。
#[cfg(windows)]
pub struct Guard(windows::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl Drop for Guard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::System::Threading::ReleaseMutex(self.0);
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
#[cfg(windows)]
pub fn acquire() -> Result<Guard, String> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{CloseHandle, WAIT_ABANDONED, WAIT_OBJECT_0},
            System::Threading::{CreateMutexW, WaitForSingleObject},
        },
    };
    let name: Vec<u16> = "Local\\PomeTodo.SelectionCopy.v1"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    unsafe {
        let handle =
            CreateMutexW(None, false, PCWSTR(name.as_ptr())).map_err(|_| "选文复制暂不可用")?;
        let result = WaitForSingleObject(handle, 0);
        if result == WAIT_OBJECT_0 || result == WAIT_ABANDONED {
            Ok(Guard(handle))
        } else {
            let _ = CloseHandle(handle);
            Err("正在获取选中文字，请稍后再试".into())
        }
    }
}
#[cfg(not(windows))]
pub struct Guard;
#[cfg(not(windows))]
pub fn acquire() -> Result<Guard, String> {
    Ok(Guard)
}
