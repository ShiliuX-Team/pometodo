//! Shipping command boundary while semantic search is suspended.
//!
//! No AppHandle, storage, filesystem, network or native inference dependency is
//! accepted here. Old preferences / stale callers cannot reactivate the engine.
//! Restoring it requires process isolation and compatibility acceptance, not
//! changing AVAILABLE or registering the old in-process commands again.

use pometodo_core::semantic::SemanticOutcome;
use serde::Serialize;

pub(crate) const AVAILABLE: bool = false;
const REASON: &str = "按意思搜索暂时停用，请使用普通关键词搜索";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnavailableStatus {
    available: bool,
    model_ready: bool,
    engine_loaded: bool,
    prepare_state: &'static str,
    prepare_reason: &'static str,
}

#[tauri::command]
pub fn pometodo_semantic_search(query: String) -> Result<SemanticOutcome, String> {
    let _ = query;
    Err(REASON.into())
}

#[tauri::command]
pub fn pometodo_semantic_status() -> UnavailableStatus {
    UnavailableStatus {
        available: AVAILABLE,
        model_ready: false,
        engine_loaded: false,
        // Keep the old response contract; never invite old callers to download.
        prepare_state: "failed",
        prepare_reason: REASON,
    }
}

#[tauri::command]
pub fn pometodo_semantic_prepare() -> UnavailableStatus {
    pometodo_semantic_status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_search_requests_never_need_application_or_storage_state() {
        for query in ["", "待办", "按意思找", "再试一次"] {
            assert_eq!(pometodo_semantic_search(query.into()).unwrap_err(), REASON);
        }
    }

    #[test]
    fn status_and_prepare_never_report_a_usable_or_downloading_engine() {
        for status in [pometodo_semantic_status(), pometodo_semantic_prepare()] {
            let json = serde_json::to_value(status).unwrap();
            assert_eq!(json["available"], false);
            assert_eq!(json["modelReady"], false);
            assert_eq!(json["engineLoaded"], false);
            assert_eq!(json["prepareState"], "failed");
            assert_eq!(json["prepareReason"], REASON);
        }
    }
}
