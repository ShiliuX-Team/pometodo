use crate::ai_extract::{ExtractionContext, ParsedExtraction};
use std::path::Path;

pub fn available(root: &Path) -> Result<(bool, String), String> {
    #[cfg(feature = "official-services")]
    {
        crate::official::available(root).map(|value| (value.available, value.message))
    }
    #[cfg(not(feature = "official-services"))]
    {
        let _ = root;
        Err("请使用自有 Key 配置智能整理".into())
    }
}

pub fn extract(
    root: &Path,
    text: &str,
    context: &ExtractionContext,
    images: Option<&[String]>,
    diagnostics: crate::diagnostics::DiagnosticsState,
) -> Result<Option<ParsedExtraction>, String> {
    #[cfg(feature = "official-services")]
    {
        crate::official::extract_diagnosed(root, text, context, images, Some(diagnostics))
    }
    #[cfg(not(feature = "official-services"))]
    {
        let _ = (root, text, context, images, diagnostics);
        Err("请使用自有 Key 配置智能整理".into())
    }
}
