//! 本机划词偏好，不随任务云同步，不记录用户选文。
use crate::store::TodoRepository;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectionAction {
    Generate,
    Copy,
    ReadAloud,
    Translate,
    Append,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectionActionItem {
    pub id: SelectionAction,
    pub visible: bool,
}
pub fn default_actions() -> Vec<SelectionActionItem> {
    [
        SelectionAction::Generate,
        SelectionAction::Copy,
        SelectionAction::ReadAloud,
        SelectionAction::Translate,
        SelectionAction::Append,
    ]
    .into_iter()
    .map(|id| SelectionActionItem { id, visible: true })
    .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectionCapturePreferences {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub excluded_apps: Vec<String>,
    #[serde(default = "default_actions")]
    pub actions: Vec<SelectionActionItem>,
}
impl Default for SelectionCapturePreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            excluded_apps: vec![],
            actions: default_actions(),
        }
    }
}

pub fn application_key(value: &str) -> Result<String, String> {
    let value = value.trim().to_lowercase();
    if value.is_empty()
        || value.chars().count() > 120
        || value.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err("应用标识无效".into());
    }
    Ok(value)
}

impl TodoRepository {
    pub fn selection_capture_preferences(&self) -> Result<SelectionCapturePreferences, String> {
        match self.read_preference("selection_capture")? {
            None => Ok(SelectionCapturePreferences::default()),
            Some(value) => serde_json::from_str(&value).map_err(|_| "划词设置无法读取".into()),
        }
    }
    pub fn set_selection_capture_preferences(
        &mut self,
        mut value: SelectionCapturePreferences,
    ) -> Result<SelectionCapturePreferences, String> {
        let mut seen = std::collections::HashSet::new();
        if value.actions.len() != 5 || value.actions.iter().any(|item| !seen.insert(item.id)) {
            return Err("划词按钮配置无效".into());
        }
        if value.excluded_apps.len() > 100 {
            return Err("不显示的应用数量超过限制".into());
        }
        value.excluded_apps = value
            .excluded_apps
            .iter()
            .map(|v| application_key(v))
            .collect::<Result<_, _>>()?;
        value.excluded_apps.sort();
        value.excluded_apps.dedup();
        let json = serde_json::to_string(&value).map_err(|_| "划词设置无法保存")?;
        self.save_preferences(&[("selection_capture", &json)])?;
        Ok(value)
    }
}
