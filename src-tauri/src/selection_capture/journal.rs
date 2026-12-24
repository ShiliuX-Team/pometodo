//! Bounded technical evidence only: no selected text, titles, URLs, paths or credentials.
use super::protocol::{TraceCode, TraceInfo};
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
#[derive(Default, Serialize)]
pub struct Journal {
    counts: BTreeMap<TraceCode, u64>,
    recent: VecDeque<Entry>,
}
#[derive(Serialize)]
struct Entry {
    at_ms: u64,
    #[serde(flatten)]
    info: TraceInfo,
}
impl Journal {
    fn push(&mut self, info: TraceInfo) {
        if !info.valid() {
            return;
        }
        *self.counts.entry(info.code).or_default() += 1;
        if self.recent.len() >= 128 {
            self.recent.pop_front();
        }
        self.recent.push_back(Entry {
            at_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
            info,
        });
    }
    fn save(&self, directory: &Path) {
        let Ok(bytes) = serde_json::to_vec(self) else {
            return;
        };
        if bytes.len() > 65536 {
            return;
        }
        if std::fs::create_dir_all(directory).is_ok() {
            let _ = std::fs::write(directory.join("selection-v1.json"), bytes);
        }
    }
}
pub fn record(app: &tauri::AppHandle, info: TraceInfo) {
    let state = app.state::<super::SelectionState>();
    if let Ok(mut journal) = state.journal.lock() {
        journal.push(info);
        if let Ok(directory) = app.path().app_local_data_dir() {
            journal.save(&directory.join("diagnostics"));
        }
    };
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_and_rejects_free_form_paths() {
        let mut journal = Journal::default();
        for id in 0..300 {
            journal.push(TraceInfo::new(TraceCode::Pointer, id));
        }
        assert_eq!(journal.recent.len(), 128);
        assert_eq!(journal.counts[&TraceCode::Pointer], 300);
        let mut unsafe_info = TraceInfo::new(TraceCode::CaptureResult, 1);
        unsafe_info.app = "C:\\private\\text.txt".into();
        journal.push(unsafe_info);
        assert!(!journal.counts.contains_key(&TraceCode::CaptureResult));
        assert!(serde_json::to_vec(&journal).unwrap().len() < 65536);
    }
}
