//! Claim the listener before creating windows, installing hooks or initializing UIA.
//! The name is deliberately independent of candidate version and installation path.
use windows::{
    core::{PCWSTR, PWSTR},
    Win32::{
        Foundation::{
            CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_INVALID_PARAMETER,
            ERROR_NO_MORE_FILES, HANDLE,
        },
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            Threading::{
                CreateMutexW, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

const LISTENER_MUTEX: &str = "Local\\PomeTodo.SelectionLab.Listener.v1";

#[derive(Debug, PartialEq, Eq)]
pub enum GuardError {
    AlreadyRunning,
    LegacyRunning(u32),
    IdentityUnavailable(u32),
    ProbeFailed(u32),
    Win32(u32),
}

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

pub struct InstanceMutex {
    _handle: Handle,
}
impl InstanceMutex {
    pub fn acquire_named(name: &str) -> Result<Self, GuardError> {
        let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        unsafe {
            // bInitialOwner=false: retain the handle, never ReleaseMutex.
            let result = CreateMutexW(None, false, PCWSTR(name.as_ptr()));
            let error = GetLastError();
            let raw = result.map_err(|_| GuardError::Win32(error.0))?;
            let handle = Handle(raw);
            if error == ERROR_ALREADY_EXISTS {
                return Err(GuardError::AlreadyRunning);
            }
            Ok(Self { _handle: handle })
        }
    }
}

pub fn enter_named_with_probe(
    name: &str,
    probe: impl FnOnce() -> Result<(), GuardError>,
) -> Result<InstanceMutex, GuardError> {
    let guard = InstanceMutex::acquire_named(name)?;
    probe()?;
    Ok(guard)
}

pub fn enter(workspace: &str) -> Result<InstanceMutex, GuardError> {
    enter_named_with_probe(LISTENER_MUTEX, || probe_legacy(workspace))
}

pub fn is_lab_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("PomeTodo-Selection-Lab.exe")
}

fn normalized(path: &str) -> String {
    let path = path.replace('/', "\\");
    path.strip_prefix(r"\\?\")
        .unwrap_or(&path)
        .trim_end_matches('\\')
        .to_lowercase()
}

pub fn is_workspace_process(workspace: &str, image: &str) -> bool {
    workspace == "*" || normalized(image).starts_with(&(normalized(workspace) + "\\"))
}

fn probe_legacy(workspace: &str) -> Result<(), GuardError> {
    unsafe {
        let snapshot = Handle(
            CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
                .map_err(|_| GuardError::ProbeFailed(GetLastError().0))?,
        );
        let mut item = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snapshot.0, &mut item).is_err() {
            let error = GetLastError();
            return if error == ERROR_NO_MORE_FILES {
                Ok(())
            } else {
                Err(GuardError::ProbeFailed(error.0))
            };
        }
        loop {
            let name_len = item
                .szExeFile
                .iter()
                .position(|c| *c == 0)
                .unwrap_or(item.szExeFile.len());
            if item.th32ProcessID != std::process::id()
                && is_lab_name(&String::from_utf16_lossy(&item.szExeFile[..name_len]))
            {
                let process =
                    match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, item.th32ProcessID)
                    {
                        Ok(raw) => Some(Handle(raw)),
                        // The process may have exited after the snapshot was taken.
                        Err(_) if GetLastError() == ERROR_INVALID_PARAMETER => None,
                        Err(_) => return Err(GuardError::IdentityUnavailable(item.th32ProcessID)),
                    };
                if let Some(process) = process {
                    let mut image = [0u16; 32768];
                    let mut length = image.len() as u32;
                    if QueryFullProcessImageNameW(
                        process.0,
                        PROCESS_NAME_WIN32,
                        PWSTR(image.as_mut_ptr()),
                        &mut length,
                    )
                    .is_err()
                    {
                        return Err(GuardError::IdentityUnavailable(item.th32ProcessID));
                    }
                    if is_workspace_process(
                        workspace,
                        &String::from_utf16_lossy(&image[..length as usize]),
                    ) {
                        return Err(GuardError::LegacyRunning(item.th32ProcessID));
                    }
                }
            }
            if Process32NextW(snapshot.0, &mut item).is_err() {
                let error = GetLastError();
                return if error == ERROR_NO_MORE_FILES {
                    Ok(())
                } else {
                    Err(GuardError::ProbeFailed(error.0))
                };
            }
        }
    }
}
