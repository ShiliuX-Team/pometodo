use serde::{Deserialize, Serialize};
use std::io::BufRead;
pub const MAX_LINE: usize = 262_144;
pub const VERSION: u32 = 1;
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TraceCode {
    Status,
    Starting,
    Ready,
    Pointer,
    OwnedHit,
    HookInstalled,
    Paused,
    Resumed,
    GestureQueued,
    QueueBusy,
    CaptureStarted,
    CaptureResult,
    CapturePaused,
    CaptureStale,
    CaptureLate,
    Excluded,
    EmptyText,
    InvalidRect,
    HostBusy,
    HostStale,
    HostMode,
    HostExcluded,
    ViewSnapshot,
    ViewMeasured,
    StateEmitted,
    StateEmitFailed,
    StateSnapshotFailed,
    WindowAttempt,
    WindowShown,
    WindowFailed,
    ProtocolRejected,
    Stopped,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TraceInfo {
    pub code: TraceCode,
    pub id: u64,
    pub app: String,
    pub elapsed_ms: u64,
    pub result: i32,
    pub reason: i32,
    pub stage: i32,
}
impl TraceInfo {
    pub fn new(code: TraceCode, id: u64) -> Self {
        Self {
            code,
            id,
            app: String::new(),
            elapsed_ms: 0,
            result: 0,
            reason: 0,
            stage: 0,
        }
    }
    pub fn valid(&self) -> bool {
        self.app.len() <= 120
            && !self
                .app
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '"'))
            && self.elapsed_ms <= 600000
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub id: u64,
    pub text: String,
    pub app: String,
    pub rect: [i32; 4],
    pub exact: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Diagnostic {
        version: u32,
        epoch: u64,
        info: TraceInfo,
    },
    Ready {
        version: u32,
        epoch: u64,
    },
    Pointer {
        version: u32,
        epoch: u64,
        id: u64,
    },
    Selection {
        version: u32,
        epoch: u64,
        capture: Capture,
    },
    Status {
        version: u32,
        epoch: u64,
        code: String,
    },
    Stopped {
        version: u32,
        epoch: u64,
    },
}
impl Event {
    pub fn epoch(&self) -> u64 {
        match self {
            Self::Diagnostic { epoch, .. } => *epoch,
            Self::Ready { epoch, .. }
            | Self::Pointer { epoch, .. }
            | Self::Selection { epoch, .. }
            | Self::Status { epoch, .. }
            | Self::Stopped { epoch, .. } => *epoch,
        }
    }
    pub fn valid(&self, expected: u64) -> bool {
        let version = match self {
            Self::Diagnostic { version, .. } => *version,
            Self::Ready { version, .. }
            | Self::Pointer { version, .. }
            | Self::Selection { version, .. }
            | Self::Status { version, .. }
            | Self::Stopped { version, .. } => *version,
        };
        if version != VERSION || self.epoch() != expected {
            return false;
        }
        match self {
            Self::Diagnostic { info, .. } => info.valid(),
            Self::Selection { capture, .. } => {
                !capture.text.trim().is_empty()
                    && capture.text.encode_utf16().count() <= 16_384
                    && capture.app.len() <= 120
                    && capture.rect[2] > capture.rect[0]
                    && capture.rect[3] > capture.rect[1]
            }
            Self::Status { code, .. } => code.len() <= 64,
            _ => true,
        }
    }
}
#[derive(Deserialize, Serialize)]
pub struct Control {
    pub paused: bool,
    #[serde(default)]
    pub excluded_apps: Vec<String>,
}
impl Control {
    pub fn invalidates_capture(&self, previous_excluded: &[String]) -> bool {
        self.paused || self.excluded_apps != previous_excluded
    }
}
pub fn read_line(reader: &mut impl BufRead) -> Result<Option<String>, String> {
    let mut bytes = Vec::new();
    loop {
        let chunk = reader.fill_buf().map_err(|_| "取词通信已断开")?;
        if chunk.is_empty() {
            return if bytes.is_empty() {
                Ok(None)
            } else {
                Err("取词消息不完整".into())
            };
        }
        let take = chunk
            .iter()
            .position(|c| *c == b'\n')
            .map(|i| i + 1)
            .unwrap_or(chunk.len());
        if bytes.len() + take > MAX_LINE {
            return Err("取词消息超过限制".into());
        }
        let ended = chunk[take - 1] == b'\n';
        bytes.extend_from_slice(&chunk[..take]);
        reader.consume(take);
        if ended {
            return String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "取词消息编码无效".into());
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    #[test]
    fn resuming_does_not_cancel_the_outside_gesture_that_closed_a_card() {
        let resume = Control {
            paused: false,
            excluded_apps: vec![],
        };
        assert!(!resume.invalidates_capture(&[]));
        assert!(Control {
            paused: true,
            excluded_apps: vec![]
        }
        .invalidates_capture(&[]));
        assert!(Control {
            paused: false,
            excluded_apps: vec!["wechat.exe".into()]
        }
        .invalidates_capture(&[]));
    }
    #[test]
    fn rejects_unbounded_and_partial_ipc() {
        assert!(read_line(&mut Cursor::new(vec![b'x'; MAX_LINE + 1])).is_err());
        assert!(read_line(&mut Cursor::new(b"partial")).is_err());
        assert_eq!(
            read_line(&mut Cursor::new(b"{}\n")).unwrap(),
            Some("{}\n".into())
        );
    }
    #[test]
    fn rejects_wrong_epoch_and_oversized_text() {
        let mut e = Event::Selection {
            version: 1,
            epoch: 42,
            capture: Capture {
                id: 1,
                text: "测试".into(),
                app: "wechat.exe".into(),
                rect: [0, 0, 1, 1],
                exact: false,
            },
        };
        assert!(e.valid(42));
        assert!(!e.valid(43));
        if let Event::Selection { capture, .. } = &mut e {
            capture.text = "x".repeat(16_385);
        }
        assert!(!e.valid(42));
    }
}
