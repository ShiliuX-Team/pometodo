use crate::store::TodoRepository;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuickDueSetting {
    pub label: String,
    pub days: i32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AutoBackupFrequency {
    #[default]
    Daily,
    Weekly,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppSettings {
    pub theme: String,
    /// 面板外框配色，与深浅模式独立；旧设置保持默认灰色。
    #[serde(default = "default_palette")]
    pub panel_palette: String,
    /// 面板底色的不透明度（50–100，100＝完全不透明）。整块内容一起变淡，弹层菜单不吃这个值。
    #[serde(default = "default_panel_opacity")]
    pub panel_opacity: u8,
    /// 面板层级："top"＝浮在最前，"normal"＝普通窗口。旧设置缺少此字段时按普通。
    /// 右上角那颗置顶按钮以前只改运行时窗口，重启就丢，现在统一落到这里。
    #[serde(default = "default_window_level")]
    pub window_level: String,
    /// 「贴在桌面」（界面用名；内部字段仍叫 pinnedToDesktop）：置顶＋鼠标穿透＋一圈细描边。
    /// 开了之后面板点不动，靠按住 Ctrl 临时可点、浮球／托盘菜单解除。旧设置默认关。
    #[serde(default)]
    pub pinned_to_desktop: bool,
    pub start_with_windows: bool,
    pub start_minimized: bool,
    pub floating_ball_enabled: bool,
    /// classic＝蓝色数字圆球，xiaomo＝表情角色；旧设置沿用当前小沫外观。
    #[serde(default = "default_floating_ball_skin")]
    pub floating_ball_skin: String,
    /// 浮球配色独立保存；default 保留当前皮肤的原色。
    #[serde(default = "default_palette")]
    pub floating_ball_palette: String,
    /// 小沫线框模式；切换到经典球时保留偏好，旧设置默认关闭。
    #[serde(default)]
    pub floating_ball_sketch: bool,
    /// 线框独立五色；不覆盖实心球配色，旧设置默认小沫蓝。
    #[serde(default = "default_sketch_palette")]
    pub floating_ball_sketch_palette: String,
    /// 贴边隐藏：拖到屏幕左／右缘时缩成探头，只露一点。关掉后球永远整颗留在原地。
    /// 旧设置默认开＝与升级前的行为一致。
    #[serde(default = "default_true")]
    pub floating_ball_edge_hide: bool,
    /// 浮球怎么展开：hover＝鼠标移上去就展开，click＝点一下才展开。默认 hover＝沿用现状。
    #[serde(default = "default_floating_ball_open_on")]
    pub floating_ball_open_on: String,
    /// 小沫会不会主动说话（头顶那句气泡）。经典球本来就不说话，这一项只管小沫。
    /// 默认关：接上大模型之前，主动冒出来的都是规则句，用户开了关了感觉不到差别，
    /// 就不该由我们替所有人先开口。嫌安静的自己去设置里打开，接上智能体那天再改回默认开。
    #[serde(default)]
    pub floating_ball_talk: bool,
    /// 拖图成待办：把图片／文件拖到球上让小沫接住。小沫独有，经典那颗球不接收拖放。
    #[serde(default = "default_true")]
    pub floating_ball_drop: bool,
    /// 双击浮球开合面板（主窗口）：开着就收回托盘，没开就打开。默认开；单击展开列表的语义不变，
    /// 所以这两下照常先展开、再收起，之后才轮到开合面板。关掉这一档时双击与单击同义。
    #[serde(default = "default_true")]
    pub floating_ball_double_click: bool,
    /// 菜单最多展示1–10条任务；旧设置沿用3条，到点提醒单独优先。
    #[serde(default = "default_floating_ball_task_limit")]
    pub floating_ball_task_limit: u8,
    pub close_action: String,
    /// 旧的「单条任务到点提醒」总开关。2026-10-06 起界面已去掉、提醒逻辑不再读取，
    /// 仅为读写旧数据保留；旧设置缺少此字段时默认开启。
    #[serde(default = "default_true")]
    pub task_reminder_enabled: bool,
    pub daily_reminder_enabled: bool,
    pub daily_reminder_time: String,
    pub quick_due_options: Vec<QuickDueSetting>,
    pub ai_provider: String,
    /// “客户”字段的显示名（如“甲方”“项目”），默认“客户”；仅影响界面文案。
    #[serde(default = "default_customer_label")]
    pub customer_label: String,
    /// 待办页标签的展示顺序；内部任务状态键不随用户文字变化。
    #[serde(default = "default_todo_tab_order")]
    pub todo_tab_order: Vec<String>,
    /// 待办页标签的自定义文字覆盖；缺少键时使用当前场景的默认文字。
    #[serde(default)]
    pub todo_tab_labels: BTreeMap<String, String>,
    /// 侧栏里隐藏的状态键。只影响显示（把不常用的状态收起来），
    /// 筛选语义与统计照旧——任务不会因此消失，只是侧栏不再列它。
    #[serde(default)]
    pub todo_tab_hidden: Vec<String>,
    /// 云同步开关：开启后本机任务（含删除墓碑）按账号同步到官方服务，供手机网页版共用。
    /// 旧设置缺少此字段时默认关闭，不自动上传任何数据。
    #[serde(default)]
    pub sync_enabled: bool,
    /// 本机自动备份：按本机频率偏好往自动备份目录存一份整包。
    /// 纯本机操作、不上传任何东西，所以默认开着，宁可多占一点磁盘也别丢数据。
    #[serde(default = "default_true")]
    pub auto_backup_enabled: bool,
    /// 自动备份成功后保留最近 1–10 份；旧设置默认保留 3 份。
    #[serde(default = "default_auto_backup_keep")]
    pub auto_backup_keep: u8,
    /// 每天按本机日历日、每周按上次成功备份后满七天判断；旧设置默认每天。
    #[serde(default)]
    pub auto_backup_frequency: AutoBackupFrequency,
    /// 上次自动备份的时间（RFC3339）。由程序写入，界面只读，用户改它没有意义。
    #[serde(default)]
    pub last_auto_backup_at: Option<String>,
    /// 点「稍后再提醒」往后推多久（分钟）。默认 10 分钟；设置页给 10/30/60/120/180，旧档 5/15 照常有效。
    #[serde(default = "default_snooze_minutes")]
    pub reminder_snooze_minutes: u16,
    /// 未完成任务的列表排序：due＝按交付时间（默认），added＝按添加时间、新的在前。加急永远在最前。
    #[serde(default = "default_todo_sort_order")]
    pub todo_sort_order: String,
    /// 免打扰时段。这段时间里到点的提醒照常算到点（浮球提醒卡、主面板都不变），
    /// 只是不弹 Windows 系统通知——浮球是提醒的主出口，通知是补充。
    #[serde(default)]
    pub quiet_hours_enabled: bool,
    #[serde(default = "default_quiet_start")]
    pub quiet_hours_start: String,
    #[serde(default = "default_quiet_end")]
    pub quiet_hours_end: String,
}

/// 只接受 #rrggbb / #rgb 形式：颜色会直接写进样式，不做校验等于给注入开口子。
fn is_hex_color(value: &str) -> bool {
    let body = value.strip_prefix('#').unwrap_or("");
    matches!(body.len(), 3 | 6) && body.chars().all(|c| c.is_ascii_hexdigit())
}

fn default_snooze_minutes() -> u16 {
    10
}

fn default_auto_backup_keep() -> u8 {
    3
}

fn default_todo_sort_order() -> String {
    "due".into()
}

fn default_quiet_start() -> String {
    "23:00".into()
}

fn default_quiet_end() -> String {
    "07:00".into()
}

/// HH:mm 字面量校验（分钟精度够用，秒在这里没意义）。
pub fn is_hhmm(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && [bytes[0], bytes[1], bytes[3], bytes[4]]
            .iter()
            .all(u8::is_ascii_digit)
        && (bytes[0] - b'0') * 10 + bytes[1] - b'0' < 24
        && (bytes[3] - b'0') * 10 + bytes[4] - b'0' < 60
}

/// 当前时刻是否落在免打扰时段内；起止跨午夜（如 23:00–07:00）也成立。
/// 起止相同视为全天免打扰；空档（关闭）由调用方先判断。
pub fn within_quiet_hours(
    start: &str,
    end: &str,
    now: chrono::DateTime<chrono::FixedOffset>,
) -> bool {
    if !is_hhmm(start) || !is_hhmm(end) {
        return false;
    }
    let minute = now.format("%H:%M").to_string();
    if start == end {
        return true;
    }
    if start < end {
        minute.as_str() >= start && minute.as_str() < end
    } else {
        minute.as_str() >= start || minute.as_str() < end
    }
}

fn default_customer_label() -> String {
    "客户".into()
}

fn default_true() -> bool {
    true
}

fn default_panel_opacity() -> u8 {
    100
}

fn default_palette() -> String {
    "default".into()
}

fn default_window_level() -> String {
    "normal".into()
}

fn default_floating_ball_skin() -> String {
    "xiaomo".into()
}

fn default_sketch_palette() -> String {
    "blue".into()
}

/// 浮球展开方式：鼠标移上去就展开（现状），或点一下才展开。
fn default_floating_ball_open_on() -> String {
    "hover".into()
}

fn default_floating_ball_task_limit() -> u8 {
    3
}

fn default_todo_tab_order() -> Vec<String> {
    ["today", "pending", "in_progress", "completed"]
        .into_iter()
        .map(str::to_string)
        .collect()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            panel_palette: default_palette(),
            auto_backup_enabled: true,
            auto_backup_keep: default_auto_backup_keep(),
            auto_backup_frequency: AutoBackupFrequency::Daily,
            last_auto_backup_at: None,
            panel_opacity: 100,
            window_level: "normal".into(),
            pinned_to_desktop: false,
            start_with_windows: false,
            start_minimized: false,
            floating_ball_enabled: true,
            floating_ball_skin: default_floating_ball_skin(),
            floating_ball_palette: default_palette(),
            floating_ball_sketch: false,
            floating_ball_sketch_palette: default_sketch_palette(),
            floating_ball_edge_hide: true,
            floating_ball_open_on: default_floating_ball_open_on(),
            floating_ball_talk: false,
            floating_ball_drop: true,
            floating_ball_double_click: true,
            floating_ball_task_limit: default_floating_ball_task_limit(),
            close_action: "tray".into(),
            task_reminder_enabled: true,
            daily_reminder_enabled: false,
            daily_reminder_time: "09:00".into(),
            reminder_snooze_minutes: default_snooze_minutes(),
            todo_sort_order: default_todo_sort_order(),
            quiet_hours_enabled: false,
            quiet_hours_start: default_quiet_start(),
            quiet_hours_end: default_quiet_end(),
            quick_due_options: [
                ("今天", 0),
                ("明天", 1),
                ("后天", 2),
                ("+3天", 3),
                ("+7天", 7),
            ]
            .into_iter()
            .map(|(label, days)| QuickDueSetting {
                label: label.into(),
                days,
            })
            .collect(),
            ai_provider: "deepseek".into(),
            customer_label: "客户".into(),
            todo_tab_order: default_todo_tab_order(),
            todo_tab_labels: BTreeMap::new(),
            todo_tab_hidden: Vec::new(),
            sync_enabled: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerSetting {
    pub original_name: String,
    pub display_name: String,
    pub active_count: usize,
}

/// 系统自带的三个分类：不依赖任务也始终存在，可改名、可隐藏，但不能删除
/// （删了下次仍会从这张表里冒出来，所以干脆不给删）。其余分类都是用户自己加的。
const BUILT_IN_CATEGORIES: [&str; 3] = ["工作", "生活", "学习"];

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorySetting {
    /// 任务里实际保存的分类名；改别名不会改动它，任务数据一个字都不动。
    pub original_name: String,
    pub display_name: String,
    pub hidden: bool,
    /// 内置分类不给删；用户自己新增的可以。
    pub built_in: bool,
    /// 用户选定的颜色；没选过时为空，由界面按名字算一个默认色。
    pub color: String,
    pub active_count: usize,
}

impl TodoRepository {
    pub fn claim_daily_reminder(
        &mut self,
        now: chrono::DateTime<chrono::FixedOffset>,
    ) -> Result<Option<usize>, String> {
        let settings = self.settings()?;
        if !settings.daily_reminder_enabled
            || now.format("%H:%M").to_string() < settings.daily_reminder_time
        {
            return Ok(None);
        }
        let date = now.date_naive();
        let date_text = date.to_string();
        if self.read_preference("daily_reminder_last_date")?.as_deref() == Some(date_text.as_str())
        {
            return Ok(None);
        }
        let count = self
            .list()?
            .iter()
            .filter(|task| {
                task.status != crate::models::TodoStatus::Completed
                    && task
                        .due_at
                        .as_ref()
                        .and_then(|due| chrono::DateTime::parse_from_rfc3339(due).ok())
                        .is_some_and(|due| due.with_timezone(now.offset()).date_naive() == date)
            })
            .count();
        // 先记录本日投递尝试，保证重启不会在同一天反复打扰。
        self.save_preferences(&[("daily_reminder_last_date", &date_text)])?;
        Ok((count > 0).then_some(count))
    }
    fn preference_json<T: serde::de::DeserializeOwned + Default>(
        &self,
        key: &str,
    ) -> Result<T, String> {
        match self.read_preference(key)? {
            Some(value) => serde_json::from_str(&value)
                .map_err(|_| format!("本地设置 {key} 无法读取，请保留文件并检查")),
            None => Ok(T::default()),
        }
    }

    pub fn settings(&self) -> Result<AppSettings, String> {
        let mut settings: AppSettings = self.preference_json("app_settings")?;
        settings.theme = self.theme()?;
        settings.validate()?;
        Ok(settings)
    }

    pub fn update_settings(&mut self, patch: serde_json::Value) -> Result<AppSettings, String> {
        let settings = self.settings()?.patched(patch)?;
        let serialized = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
        self.save_preferences(&[("app_settings", &serialized), ("theme", &settings.theme)])?;
        Ok(settings)
    }

    pub fn customers(&self) -> Result<Vec<CustomerSetting>, String> {
        let aliases: BTreeMap<String, String> = self.preference_json("customer_aliases")?;
        let hidden: HashSet<String> = self.preference_json("hidden_customers")?;
        let mut rows = BTreeMap::<String, CustomerSetting>::new();
        for task in self.list()? {
            let name = task.customer_name.trim();
            // 空客户名不参与联想，避免生成空白选项。
            if name.is_empty() {
                continue;
            }
            let key = name.to_lowercase();
            if hidden.contains(&key) {
                continue;
            }
            let row = rows.entry(key.clone()).or_insert_with(|| CustomerSetting {
                display_name: aliases
                    .get(&key)
                    .cloned()
                    .unwrap_or_else(|| name.to_string()),
                original_name: name.to_string(),
                active_count: 0,
            });
            if task.status != crate::models::TodoStatus::Completed {
                row.active_count += 1;
            }
        }
        let mut result: Vec<_> = rows.into_values().collect();
        result.sort_by_key(|row| row.display_name.to_lowercase());
        Ok(result)
    }

    pub fn rename_customer(&mut self, original: &str, display: &str) -> Result<(), String> {
        let display = display.trim();
        if display.is_empty() || display.chars().count() > 100 {
            return Err("客户显示名需为 1–100 个字".into());
        }
        if !self
            .list()?
            .iter()
            .any(|t| t.customer_name.to_lowercase() == original.to_lowercase())
        {
            return Err("客户已不存在，请刷新后重试".into());
        }
        let mut aliases: BTreeMap<String, String> = self.preference_json("customer_aliases")?;
        aliases.insert(original.to_lowercase(), display.into());
        let serialized = serde_json::to_string(&aliases).map_err(|e| e.to_string())?;
        self.save_preferences(&[("customer_aliases", &serialized)])
    }

    pub fn hide_customer(&mut self, original: &str) -> Result<(), String> {
        let mut hidden: HashSet<String> = self.preference_json("hidden_customers")?;
        hidden.insert(original.to_lowercase());
        let serialized = serde_json::to_string(&hidden).map_err(|e| e.to_string())?;
        self.save_preferences(&[("hidden_customers", &serialized)])
    }

    /// 分类的展示配置。分类本身不是独立数据——它写在每条任务上，
    /// 这里只保存"显示成什么名字、要不要显示、排第几"，一个字都不改任务。
    pub fn categories(&self) -> Result<Vec<CategorySetting>, String> {
        let aliases: BTreeMap<String, String> = self.preference_json("category_aliases")?;
        let hidden: HashSet<String> = self.preference_json("hidden_categories")?;
        let order: Vec<String> = self.preference_json("category_order")?;
        let extra: Vec<String> = self.preference_json("extra_categories")?;
        let colors: BTreeMap<String, String> = self.preference_json("category_colors")?;

        // 收集：内置分类 → 任务里出现过的分类 → 用户新增的分类；同名只留一次。
        let mut names: Vec<String> = BUILT_IN_CATEGORIES
            .iter()
            .map(|name| (*name).to_string())
            .collect();
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        for task in self.list()? {
            let name = task.category.trim().to_string();
            if name.is_empty() {
                continue;
            }
            let key = name.to_lowercase();
            if !names.iter().any(|item| item.to_lowercase() == key) {
                names.push(name);
            }
            *counts.entry(key).or_insert(0) += 1;
        }
        for name in extra {
            if !names
                .iter()
                .any(|item| item.to_lowercase() == name.to_lowercase())
            {
                names.push(name);
            }
        }

        let mut rows: Vec<CategorySetting> = names
            .into_iter()
            .map(|name| {
                let key = name.to_lowercase();
                CategorySetting {
                    display_name: aliases.get(&key).cloned().unwrap_or_else(|| name.clone()),
                    hidden: hidden.contains(&key),
                    built_in: BUILT_IN_CATEGORIES.contains(&name.as_str()),
                    color: colors.get(&key).cloned().unwrap_or_default(),
                    active_count: *counts.get(&key).unwrap_or(&0),
                    original_name: name,
                }
            })
            .collect();

        // 用户排过序就按他的排；没排到的（比如新出现的分类）保持原顺序排在后面。
        if !order.is_empty() {
            let position = |name: &str| {
                order
                    .iter()
                    .position(|item| item.to_lowercase() == name.to_lowercase())
                    .unwrap_or(usize::MAX)
            };
            rows.sort_by_key(|row| position(&row.original_name));
        }
        Ok(rows)
    }

    pub fn rename_category(&mut self, original: &str, display: &str) -> Result<(), String> {
        let display = display.trim();
        if display.is_empty() || display.chars().count() > 20 {
            return Err("分类名需为 1–20 个字".into());
        }
        let mut aliases: BTreeMap<String, String> = self.preference_json("category_aliases")?;
        let key = original.trim().to_lowercase();
        // 改回原名等于取消别名，避免留下一条没用的映射。
        if display == original.trim() {
            aliases.remove(&key);
        } else {
            aliases.insert(key, display.into());
        }
        let serialized = serde_json::to_string(&aliases).map_err(|e| e.to_string())?;
        self.save_preferences(&[("category_aliases", &serialized)])
    }

    /// 切换某个分类是否显示在侧栏；可反复切换，所以存列表而不是只增的集合。
    pub fn set_category_hidden(&mut self, original: &str, hidden: bool) -> Result<(), String> {
        let mut list: Vec<String> = self.preference_json("hidden_categories")?;
        let key = original.trim().to_lowercase();
        list.retain(|item| item != &key);
        if hidden {
            list.push(key);
        }
        let serialized = serde_json::to_string(&list).map_err(|e| e.to_string())?;
        self.save_preferences(&[("hidden_categories", &serialized)])
    }

    pub fn reorder_categories(&mut self, order: Vec<String>) -> Result<(), String> {
        let mut cleaned: Vec<String> = Vec::new();
        for name in order {
            let name = name.trim().to_string();
            if name.is_empty() {
                continue;
            }
            if !cleaned
                .iter()
                .any(|item| item.to_lowercase() == name.to_lowercase())
            {
                cleaned.push(name);
            }
        }
        if cleaned.is_empty() {
            return Err("分类顺序无效".into());
        }
        let serialized = serde_json::to_string(&cleaned).map_err(|e| e.to_string())?;
        self.save_preferences(&[("category_order", &serialized)])
    }

    /// 设定分类颜色；传空值表示恢复"按名字自动取色"。
    pub fn set_category_color(&mut self, original: &str, color: &str) -> Result<(), String> {
        let color = color.trim();
        if !color.is_empty() && !is_hex_color(color) {
            return Err("颜色格式无效".into());
        }
        let mut colors: BTreeMap<String, String> = self.preference_json("category_colors")?;
        let key = original.trim().to_lowercase();
        if color.is_empty() {
            colors.remove(&key);
        } else {
            colors.insert(key, color.to_string());
        }
        let serialized = serde_json::to_string(&colors).map_err(|e| e.to_string())?;
        self.save_preferences(&[("category_colors", &serialized)])
    }

    /// 新增一个分类。它没有任务也存在于列表里，方便先建好再用。
    pub fn add_category(&mut self, name: &str) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 20 {
            return Err("分类名需为 1–20 个字".into());
        }
        if self
            .categories()?
            .iter()
            .any(|row| row.original_name.to_lowercase() == name.to_lowercase())
        {
            return Err("这个分类已经有了".into());
        }
        let mut extra: Vec<String> = self.preference_json("extra_categories")?;
        extra.push(name.to_string());
        let serialized = serde_json::to_string(&extra).map_err(|e| e.to_string())?;
        self.save_preferences(&[("extra_categories", &serialized)])
    }

    /// 删除一个分类：该分类下的任务归到未分类，分类自己的别名、颜色、顺序、隐藏状态一并清掉。
    /// 内置分类由程序提供，删了下次启动又会出现，所以在数据层直接拒绝，不只靠界面藏掉按钮。
    pub fn delete_category(&mut self, original: &str) -> Result<usize, String> {
        let name = original.trim();
        if name.is_empty() {
            return Err("分类名不能为空".into());
        }
        let key = name.to_lowercase();
        if BUILT_IN_CATEGORIES
            .iter()
            .any(|item| item.to_lowercase() == key)
        {
            return Err("内置分类不能删除".into());
        }
        let mut aliases: BTreeMap<String, String> = self.preference_json("category_aliases")?;
        let mut colors: BTreeMap<String, String> = self.preference_json("category_colors")?;
        let mut hidden: Vec<String> = self.preference_json("hidden_categories")?;
        let mut extra: Vec<String> = self.preference_json("extra_categories")?;
        let mut order: Vec<String> = self.preference_json("category_order")?;
        aliases.remove(&key);
        colors.remove(&key);
        hidden.retain(|item| item != &key);
        extra.retain(|item| item.to_lowercase() != key);
        order.retain(|item| item.to_lowercase() != key);
        let updates = Vec::from([
            (
                "category_aliases",
                serde_json::to_string(&aliases).map_err(|e| e.to_string())?,
            ),
            (
                "category_colors",
                serde_json::to_string(&colors).map_err(|e| e.to_string())?,
            ),
            (
                "hidden_categories",
                serde_json::to_string(&hidden).map_err(|e| e.to_string())?,
            ),
            (
                "extra_categories",
                serde_json::to_string(&extra).map_err(|e| e.to_string())?,
            ),
            (
                "category_order",
                serde_json::to_string(&order).map_err(|e| e.to_string())?,
            ),
        ]);
        self.remove_category_data(&key, &updates)
    }
}

impl AppSettings {
    pub fn patched(&self, patch: serde_json::Value) -> Result<Self, String> {
        let patch = patch.as_object().ok_or("设置格式不正确")?;
        let mut merged = serde_json::to_value(self).map_err(|e| e.to_string())?;
        let object = merged.as_object_mut().ok_or("设置格式不正确")?;
        for (key, value) in patch {
            object.insert(key.clone(), value.clone());
        }
        let mut settings: Self =
            serde_json::from_value(merged).map_err(|_| "设置字段或值不正确".to_string())?;
        for option in &mut settings.quick_due_options {
            option.label = option.label.trim().into();
        }
        settings.customer_label = settings.customer_label.trim().into();
        for label in settings.todo_tab_labels.values_mut() {
            *label = label.trim().into();
        }
        settings.validate()?;
        Ok(settings)
    }

    pub fn validate(&self) -> Result<(), String> {
        if !(1..=10).contains(&self.floating_ball_task_limit) {
            return Err("浮球菜单任务数量须为 1 到 10".into());
        }
        if !(1..=10).contains(&self.auto_backup_keep) {
            return Err("自动备份保留份数须为 1 到 10".into());
        }
        if !matches!(self.theme.as_str(), "system" | "light" | "dark") {
            return Err("主题无效".into());
        }
        for (label, palette) in [
            ("面板", &self.panel_palette),
            ("浮球", &self.floating_ball_palette),
        ] {
            if !matches!(
                palette.as_str(),
                "default" | "blue" | "apricot" | "pink" | "sage"
            ) {
                return Err(format!("{label}配色无效"));
            }
        }
        if !matches!(
            self.floating_ball_sketch_palette.as_str(),
            "black" | "white" | "blue" | "orange" | "green"
        ) {
            return Err("线框配色无效".into());
        }
        if !(50..=100).contains(&self.panel_opacity) {
            return Err("面板透明度需在 50%–100% 之间".into());
        }
        if !matches!(self.window_level.as_str(), "normal" | "top") {
            return Err("窗口层级无效".into());
        }
        if !matches!(self.close_action.as_str(), "tray" | "exit") {
            return Err("关闭行为无效".into());
        }
        if !matches!(self.floating_ball_skin.as_str(), "classic" | "xiaomo") {
            return Err("浮球皮肤无效".into());
        }
        if !matches!(self.floating_ball_open_on.as_str(), "hover" | "click") {
            return Err("浮球展开方式无效".into());
        }
        if !matches!(self.ai_provider.as_str(), "deepseek" | "qwen" | "glm") {
            return Err("AI 服务商无效".into());
        }
        // 设置页 2026-10-09 起给 10 分、30 分、1、2、3 小时；5、15 是旧档，已存的照常能用。
        if ![5, 10, 15, 30, 60, 120, 180].contains(&self.reminder_snooze_minutes) {
            return Err("稍后提醒间隔只支持 10、30 分钟或 1、2、3 小时".into());
        }
        if !matches!(self.todo_sort_order.as_str(), "due" | "added") {
            return Err("列表排序方式无效".into());
        }
        let customer_label = self.customer_label.trim();
        if customer_label.is_empty() || customer_label.chars().count() > 12 {
            return Err("客户字段名称无效".into());
        }
        if !is_hhmm(&self.daily_reminder_time) {
            return Err("提醒时间请使用有效的 HH:mm（如 09:00）".into());
        }
        for (label, value) in [
            ("免打扰开始时间", &self.quiet_hours_start),
            ("免打扰结束时间", &self.quiet_hours_end),
        ] {
            if !is_hhmm(value) {
                return Err(format!("{label}请使用有效的 HH:mm（如 23:00）"));
            }
        }
        if self.quick_due_options.is_empty() || self.quick_due_options.len() > 12 {
            return Err("请保留 1–12 个完成日期标签".into());
        }
        let mut names = HashSet::new();
        for option in &self.quick_due_options {
            let label = option.label.trim();
            if label.is_empty() || label.chars().count() > 12 || !(0..=365).contains(&option.days) {
                return Err("标签名需为 1–12 个字，天数需为 0–365 的整数".into());
            }
            if !names.insert(label.to_lowercase()) {
                return Err("完成日期标签名不能重复".into());
            }
        }
        // 顺序只认四个固定分类；标签文字额外允许已搁置入口（固定显示、不参与排序）。
        let known_tab_order = ["today", "pending", "in_progress", "completed"];
        if self.todo_tab_order.len() != known_tab_order.len() {
            return Err("任务标签顺序无效".into());
        }
        let mut tab_names = HashSet::new();
        for key in &self.todo_tab_order {
            if !known_tab_order.contains(&key.as_str()) || !tab_names.insert(key) {
                return Err("任务标签顺序无效".into());
            }
        }
        let known_tab_labels = ["today", "pending", "in_progress", "completed", "archived"];
        for (key, label) in &self.todo_tab_labels {
            if !known_tab_labels.contains(&key.as_str()) || label.trim().is_empty() {
                return Err("任务标签文字无效".into());
            }
        }
        let mut hidden_keys = HashSet::new();
        for key in &self.todo_tab_hidden {
            if !known_tab_labels.contains(&key.as_str()) || !hidden_keys.insert(key) {
                return Err("隐藏的状态无效".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{TodoDraft, TodoStatus};
    use serde_json::json;

    #[test]
    fn auto_backup_keep_defaults_to_three_for_new_and_legacy_settings() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let mut legacy = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(legacy["autoBackupKeep"], 3);
        legacy.as_object_mut().unwrap().remove("autoBackupKeep");
        repo.save_preferences(&[("app_settings", &serde_json::to_string(&legacy).unwrap())])
            .unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["autoBackupKeep"],
            3
        );
    }

    #[test]
    fn auto_backup_keep_persists_only_supported_counts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        for keep in 1..=10 {
            repo.update_settings(json!({"autoBackupKeep": keep}))
                .unwrap();
            assert_eq!(repo.settings().unwrap().auto_backup_keep, keep);
        }
        repo.update_settings(json!({"autoBackupKeep": 7})).unwrap();
        drop(repo);
        let mut repo = TodoRepository::open(&path).unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["autoBackupKeep"],
            7
        );
        repo.update_settings(json!({"autoBackupKeep": 3})).unwrap();
        let saved = repo.settings().unwrap();
        for value in [
            json!(0),
            json!(11),
            json!(256),
            json!(-1),
            json!(3.5),
            json!("3"),
            json!(null),
        ] {
            assert!(repo
                .update_settings(json!({"autoBackupKeep": value, "theme": "dark"}))
                .is_err());
            assert_eq!(repo.settings().unwrap(), saved);
        }
    }

    #[test]
    fn auto_backup_frequency_defaults_to_daily_for_new_and_legacy_settings() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let mut legacy = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(legacy["autoBackupFrequency"], "daily");
        legacy
            .as_object_mut()
            .unwrap()
            .remove("autoBackupFrequency");
        repo.save_preferences(&[("app_settings", &serde_json::to_string(&legacy).unwrap())])
            .unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["autoBackupFrequency"],
            "daily"
        );
    }

    #[test]
    fn auto_backup_frequency_persists_and_rejects_invalid_patches_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"autoBackupFrequency": "weekly"}))
            .unwrap();
        drop(repo);
        let mut repo = TodoRepository::open(&path).unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["autoBackupFrequency"],
            "weekly"
        );
        repo.update_settings(json!({"autoBackupFrequency": "daily"}))
            .unwrap();
        let saved = repo.settings().unwrap();
        for value in [
            json!("monthly"),
            json!("Daily"),
            json!(7),
            json!(null),
            json!(true),
        ] {
            assert!(repo
                .update_settings(json!({"autoBackupFrequency": value, "theme": "dark"}))
                .is_err());
            assert_eq!(repo.settings().unwrap(), saved);
        }
    }

    #[test]
    fn sketch_palette_defaults_blue_for_legacy_settings() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        legacy
            .as_object_mut()
            .unwrap()
            .remove("floatingBallSketchPalette");
        let serialized = serde_json::to_string(&legacy).unwrap();
        repo.save_preferences(&[("app_settings", &serialized)])
            .unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["floatingBallSketchPalette"],
            "blue"
        );
    }

    #[test]
    fn sketch_palette_is_independent_and_survives_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"panelPalette": "sage", "floatingBallPalette": "pink"}))
            .unwrap();
        for color in ["black", "white", "blue", "orange", "green"] {
            let saved = repo
                .update_settings(json!({"floatingBallSketchPalette": color}))
                .unwrap();
            let saved = serde_json::to_value(saved).unwrap();
            assert_eq!(saved["floatingBallSketchPalette"], color);
            assert_eq!(saved["floatingBallPalette"], "pink");
            assert_eq!(saved["panelPalette"], "sage");
        }
        repo.update_settings(json!({"floatingBallSketch": true, "floatingBallSkin": "classic"}))
            .unwrap();
        drop(repo);
        let repo = TodoRepository::open(&path).unwrap();
        assert_eq!(
            serde_json::to_value(repo.settings().unwrap()).unwrap()["floatingBallSketchPalette"],
            "green"
        );
    }

    #[test]
    fn invalid_sketch_palette_does_not_save_other_patch_fields() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let initial = repo.settings().unwrap();
        for value in [json!("pink"), json!("#fff"), json!(null), json!(false)] {
            assert!(repo
                .update_settings(json!({"floatingBallSketchPalette": value, "theme": "dark"}))
                .is_err());
            assert_eq!(repo.settings().unwrap(), initial);
        }
    }

    #[test]
    fn legacy_settings_without_sketch_field_keep_solid_xiaomo() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("floatingBallSketch");
        let serialized = serde_json::to_string(&legacy).unwrap();
        repo.save_preferences(&[("app_settings", &serialized)])
            .unwrap();

        let saved = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(saved["floatingBallSketch"], false);
    }

    #[test]
    fn sketch_preference_survives_classic_skin_and_repository_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"floatingBallSketch": true}))
            .unwrap();
        repo.update_settings(json!({"floatingBallSkin": "classic"}))
            .unwrap();
        drop(repo);

        let mut repo = TodoRepository::open(&path).unwrap();
        let saved = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(saved["floatingBallSkin"], "classic");
        assert_eq!(saved["floatingBallSketch"], true);
        let saved = repo
            .update_settings(json!({"floatingBallSkin": "xiaomo"}))
            .unwrap();
        assert_eq!(
            serde_json::to_value(saved).unwrap()["floatingBallSketch"],
            true
        );
    }

    #[test]
    fn invalid_sketch_types_leave_all_saved_settings_unchanged() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        repo.update_settings(json!({"floatingBallSketch": true}))
            .unwrap();
        let initial = repo.settings().unwrap();
        for value in [json!("false"), json!(0), json!(null), json!([])] {
            assert!(repo
                .update_settings(json!({"floatingBallSketch": value, "theme": "dark"}))
                .is_err());
            assert_eq!(repo.settings().unwrap(), initial);
        }
    }

    #[test]
    fn legacy_settings_without_palette_fields_keep_default_colors() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("panelPalette");
        legacy
            .as_object_mut()
            .unwrap()
            .remove("floatingBallPalette");
        let serialized = serde_json::to_string(&legacy).unwrap();
        repo.save_preferences(&[("app_settings", &serialized)])
            .unwrap();

        let saved = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(saved["panelPalette"], "default");
        assert_eq!(saved["floatingBallPalette"], "default");
    }

    #[test]
    fn palette_settings_save_independently_for_every_preset() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        repo.update_settings(json!({"floatingBallPalette": "pink", "theme": "dark"}))
            .unwrap();
        for palette in ["default", "blue", "apricot", "pink", "sage"] {
            let saved = repo
                .update_settings(json!({"panelPalette": palette}))
                .unwrap();
            let saved = serde_json::to_value(saved).unwrap();
            assert_eq!(saved["panelPalette"], palette);
            assert_eq!(saved["floatingBallPalette"], "pink");
            assert_eq!(saved["theme"], "dark");
        }
        for palette in ["default", "blue", "apricot", "pink", "sage"] {
            let saved = repo
                .update_settings(json!({"floatingBallPalette": palette}))
                .unwrap();
            let saved = serde_json::to_value(saved).unwrap();
            assert_eq!(saved["panelPalette"], "sage");
            assert_eq!(saved["floatingBallPalette"], palette);
        }
    }

    #[test]
    fn palette_settings_survive_repository_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"panelPalette": "apricot", "floatingBallPalette": "blue"}))
            .unwrap();
        drop(repo);

        let repo = TodoRepository::open(&path).unwrap();
        let saved = serde_json::to_value(repo.settings().unwrap()).unwrap();
        assert_eq!(saved["panelPalette"], "apricot");
        assert_eq!(saved["floatingBallPalette"], "blue");
    }

    #[test]
    fn invalid_palette_patches_leave_all_saved_settings_unchanged() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let initial = repo.settings().unwrap();
        for patch in [
            json!({"panelPalette": "purple", "theme": "dark"}),
            json!({"floatingBallPalette": "#123456", "startMinimized": true}),
            json!({"panelPalette": "", "floatingBallPalette": "sage"}),
            json!({"panelPalette": "blue", "floatingBallPalette": "BLUE"}),
        ] {
            let error = repo.update_settings(patch).unwrap_err();
            assert!(error.contains("配色"), "实际错误：{error}");
            assert_eq!(repo.settings().unwrap(), initial);
        }
    }

    #[test]
    fn floating_hover_defaults_on_for_new_and_legacy_settings_and_preserves_opt_out() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        assert_eq!(repo.settings().unwrap().floating_ball_open_on, "hover");

        let mut legacy = serde_json::to_value(repo.settings().unwrap()).unwrap();
        legacy.as_object_mut().unwrap().remove("floatingBallOpenOn");
        repo.save_preferences(&[("app_settings", &serde_json::to_string(&legacy).unwrap())])
            .unwrap();
        assert_eq!(repo.settings().unwrap().floating_ball_open_on, "hover");

        repo.update_settings(json!({ "floatingBallOpenOn": "click" }))
            .unwrap();
        drop(repo);
        assert_eq!(
            TodoRepository::open(&path).unwrap().settings().unwrap().floating_ball_open_on,
            "click"
        );
    }

    #[test]
    fn daily_reminder_is_disabled_for_new_users() {
        let repo = TodoRepository::open_in_memory().unwrap();

        assert!(!repo.settings().unwrap().daily_reminder_enabled);
        assert!(repo.settings().unwrap().task_reminder_enabled);
        assert_eq!(repo.settings().unwrap().floating_ball_skin, "xiaomo");
    }

    #[test]
    fn floating_ball_skin_round_trips_and_rejects_unknown_values() {
        let mut repo = TodoRepository::open_in_memory().unwrap();

        repo.update_settings(json!({ "floatingBallSkin": "classic" }))
            .unwrap();
        assert_eq!(repo.settings().unwrap().floating_ball_skin, "classic");

        let error = repo
            .update_settings(json!({ "floatingBallSkin": "glass" }))
            .unwrap_err();
        assert!(error.contains("浮球皮肤"), "实际错误：{error}");
    }

    #[test]
    fn floating_ball_task_limit_defaults_round_trips_and_validates() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        let mut old = serde_json::to_value(repo.settings().unwrap()).unwrap();
        old.as_object_mut().unwrap().remove("floatingBallTaskLimit");
        let old: AppSettings = serde_json::from_value(old).unwrap();
        assert_eq!(old.floating_ball_task_limit, 3);
        for limit in [1, 5, 10] {
            repo.update_settings(json!({ "floatingBallTaskLimit": limit }))
                .unwrap();
            assert_eq!(repo.settings().unwrap().floating_ball_task_limit, limit);
        }
        let saved = repo.settings().unwrap();
        for invalid in [
            json!(0),
            json!(11),
            json!(-1),
            json!(1.5),
            json!("3"),
            json!(null),
        ] {
            assert!(repo
                .update_settings(json!({ "floatingBallTaskLimit": invalid }))
                .is_err());
            assert_eq!(repo.settings().unwrap(), saved);
        }
        drop(repo);
        assert_eq!(
            TodoRepository::open(&path).unwrap().settings().unwrap(),
            saved
        );
    }

    #[test]
    fn legacy_settings_enable_single_task_reminders_by_default() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        repo.save_preferences(&[(
            "app_settings",
            r#"{"theme":"system","startWithWindows":false,"startMinimized":false,"floatingBallEnabled":true,"closeAction":"tray","dailyReminderEnabled":false,"dailyReminderTime":"09:00","quickDueOptions":[{"label":"今天","days":0}],"aiProvider":"deepseek","customerLabel":"客户","todoTabOrder":["today","pending","in_progress","completed"],"todoTabLabels":{}}"#,
        )])
        .unwrap();

        assert!(repo.settings().unwrap().task_reminder_enabled);
    }

    #[test]
    fn legacy_settings_without_panel_opacity_stay_fully_opaque() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        repo.save_preferences(&[(
            "app_settings",
            r#"{"theme":"system","startWithWindows":false,"startMinimized":false,"floatingBallEnabled":true,"closeAction":"tray","dailyReminderEnabled":false,"dailyReminderTime":"09:00","quickDueOptions":[{"label":"今天","days":0}],"aiProvider":"deepseek","customerLabel":"客户","todoTabOrder":["today","pending","in_progress","completed"],"todoTabLabels":{}}"#,
        )])
        .unwrap();

        assert_eq!(repo.settings().unwrap().panel_opacity, 100);
        assert_eq!(repo.settings().unwrap().window_level, "normal");
        assert!(!repo.settings().unwrap().pinned_to_desktop);
    }

    #[test]
    fn panel_opacity_accepts_range_and_rejects_outside() {
        let mut repo = TodoRepository::open_in_memory().unwrap();

        repo.update_settings(json!({ "panelOpacity": 60 })).unwrap();
        assert_eq!(repo.settings().unwrap().panel_opacity, 60);
        for rejected in [49u8, 101] {
            let error = repo
                .update_settings(json!({ "panelOpacity": rejected }))
                .unwrap_err();
            assert!(error.contains("50%–100%"), "实际错误：{error}");
        }
    }

    #[test]
    fn window_level_and_desktop_pin_round_trip_and_reject_bad_level() {
        let mut repo = TodoRepository::open_in_memory().unwrap();

        repo.update_settings(json!({"windowLevel":"top","pinnedToDesktop":true}))
            .unwrap();
        let saved = repo.settings().unwrap();
        assert_eq!(saved.window_level, "top");
        assert!(saved.pinned_to_desktop);

        let error = repo
            .update_settings(json!({ "windowLevel": "always-on-top" }))
            .unwrap_err();
        assert!(error.contains("窗口层级"), "实际错误：{error}");
    }

    #[test]
    fn daily_reminder_uses_local_due_date_and_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"dailyReminderEnabled":true,"dailyReminderTime":"09:00"}))
            .unwrap();
        for due in [
            Some("2026-09-05T16:00:00Z"),
            Some("2026-09-04T16:00:00Z"),
            None,
        ] {
            repo.create(TodoDraft {
                repeat: None,
                steps: None,
                completed_step_id: None,
                category: String::new(),
                start_at: None,
                customer_name: "测试".into(),
                title: "任务".into(),
                note: String::new(),
                received_at: "2026-09-05T16:00:00Z".into(),
                due_at: due.map(str::to_string),
                reminder_at: None,
                attachment_paths: vec![],
            })
            .unwrap();
        }
        let early = chrono::DateTime::parse_from_rfc3339("2026-09-06T08:59:00+08:00").unwrap();
        let due = chrono::DateTime::parse_from_rfc3339("2026-09-06T09:00:00+08:00").unwrap();
        assert_eq!(repo.claim_daily_reminder(early).unwrap(), None);
        assert_eq!(repo.claim_daily_reminder(due).unwrap(), Some(1));
        drop(repo);
        let mut repo = TodoRepository::open(&path).unwrap();
        assert_eq!(repo.claim_daily_reminder(due).unwrap(), None);
    }

    #[test]
    fn customer_suggestions_skip_blank_names_and_use_named_tasks() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        for name in ["测试", "", "  ", "测试"] {
            repo.create(TodoDraft {
                repeat: None,
                steps: None,
                completed_step_id: None,
                category: String::new(),
                start_at: None,
                customer_name: name.into(),
                title: "任务".into(),
                note: String::new(),
                received_at: "2026-09-05T16:00:00Z".into(),
                due_at: None,
                reminder_at: None,
                attachment_paths: vec![],
            })
            .unwrap();
        }
        let customers = repo.customers().unwrap();
        let names: Vec<_> = customers
            .iter()
            .map(|row| row.display_name.as_str())
            .collect();
        assert_eq!(names, vec!["测试"]);
    }

    #[test]
    fn settings_persist_and_keep_other_fields_and_toolbar_theme() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.sqlite");
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.update_settings(json!({"startMinimized":true,"dailyReminderTime":"12:30"}))
            .unwrap();
        repo.update_settings(json!({"floatingBallEnabled":true,"theme":"dark"}))
            .unwrap();
        drop(repo);
        let mut repo = TodoRepository::open(&path).unwrap();
        let settings = repo.settings().unwrap();
        assert!(settings.start_minimized && settings.floating_ball_enabled);
        assert_eq!(settings.daily_reminder_time, "12:30");
        assert_eq!(
            settings.todo_tab_order,
            vec!["today", "pending", "in_progress", "completed"]
                .into_iter()
                .map(str::to_string)
                .collect::<Vec<_>>()
        );
        assert!(settings.todo_tab_labels.is_empty());
        assert_eq!(repo.theme().unwrap(), "dark");
        repo.set_theme("light").unwrap();
        assert_eq!(repo.settings().unwrap().theme, "light");
    }

    #[test]
    fn invalid_patches_never_change_saved_settings() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let initial = repo.settings().unwrap();
        for patch in [
            json!({"dailyReminderTime":"24:00"}),
            json!({"dailyReminderTime":"9:00"}),
            json!({"dailyReminderTime":"12:60"}),
            json!({"theme":"unknown"}),
            json!({"closeAction":"close-all"}),
            json!({"aiProvider":"unknown"}),
            json!({"startMinimized":"true"}),
            json!({"cloudSyncEnabled":true}),
            json!({"quickDueOptions":[]}),
            json!({"quickDueOptions":[{"label":"  ","days":1}]}),
            json!({"quickDueOptions":[{"label":"下周","days":1.5}]}),
            json!({"quickDueOptions":[{"label":"下周","days":366}]}),
            json!({"quickDueOptions":[{"label":"A","days":1},{"label":"a","days":2}]}),
            json!({"todoTabOrder":["today","pending","pending","completed"]}),
            json!({"todoTabOrder":["today","pending","in_progress"]}),
            json!({"todoTabLabels":{"pending":" "}}),
            json!({"todoTabLabels":{"unknown":"未知"}}),
        ] {
            assert!(repo.update_settings(patch).is_err());
            assert_eq!(repo.settings().unwrap(), initial);
        }
    }

    #[test]
    fn todo_tab_settings_trim_and_persist_without_changing_status_keys() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let settings = repo
            .update_settings(json!({
                "todoTabOrder":["completed","today","pending","in_progress"],
                "todoTabLabels":{"pending":" 待处理 ","today":"今天看","completed":"这是一个较长的自定义任务分类名称"}
            }))
            .unwrap();
        assert_eq!(
            settings.todo_tab_order,
            vec!["completed", "today", "pending", "in_progress"]
                .into_iter()
                .map(str::to_string)
                .collect::<Vec<_>>()
        );
        assert_eq!(
            settings.todo_tab_labels.get("pending").map(String::as_str),
            Some("待处理")
        );
        assert_eq!(
            settings.todo_tab_labels.get("today").map(String::as_str),
            Some("今天看")
        );
        assert_eq!(
            settings
                .todo_tab_labels
                .get("completed")
                .map(String::as_str),
            Some("这是一个较长的自定义任务分类名称")
        );
        assert_eq!(repo.settings().unwrap(), settings);
    }

    #[test]
    fn archived_tab_label_saves_and_rejects_unknown_keys() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let settings = repo
            .update_settings(json!({
                "todoTabLabels": {"archived": " 搁置 "}
            }))
            .unwrap();
        assert_eq!(
            settings.todo_tab_labels.get("archived").map(String::as_str),
            Some("搁置")
        );
        let rejected = repo.update_settings(json!({
            "todoTabLabels": {"archived": "", "not-a-tab": "忽略"}
        }));
        assert!(rejected.is_err());
    }

    #[test]
    fn categories_hide_rename_reorder_and_add() {
        let mut repo = TodoRepository::open_in_memory().unwrap();

        // 内置分类默认都在，且都带计数 0。
        let base = repo.categories().unwrap();
        assert_eq!(base.len(), 3);
        assert!(base.iter().all(|row| row.built_in && row.active_count == 0));

        // 改名只动显示名，不改任务数据；改回原名等于取消别名。
        repo.rename_category("工作", "业务").unwrap();
        let renamed = repo.categories().unwrap();
        assert_eq!(
            renamed
                .iter()
                .find(|row| row.original_name == "工作")
                .unwrap()
                .display_name,
            "业务"
        );
        repo.rename_category("工作", "工作").unwrap();
        assert_eq!(
            repo.categories()
                .unwrap()
                .iter()
                .find(|row| row.original_name == "工作")
                .unwrap()
                .display_name,
            "工作"
        );

        // 隐藏与恢复都可以来回切。
        repo.set_category_hidden("学习", true).unwrap();
        assert!(
            repo.categories()
                .unwrap()
                .iter()
                .find(|row| row.original_name == "学习")
                .unwrap()
                .hidden
        );
        repo.set_category_hidden("学习", false).unwrap();
        assert!(
            !repo
                .categories()
                .unwrap()
                .iter()
                .find(|row| row.original_name == "学习")
                .unwrap()
                .hidden
        );

        // 排序按用户给的顺序；新增的分类排在后面，重名会被拒绝。
        repo.reorder_categories(vec!["学习".into(), "工作".into()])
            .unwrap();
        let ordered = repo.categories().unwrap();
        assert_eq!(ordered[0].original_name, "学习");
        assert_eq!(ordered[1].original_name, "工作");
        repo.add_category("新项目").unwrap();
        assert!(repo
            .categories()
            .unwrap()
            .iter()
            .any(|row| row.original_name == "新项目"));
        assert!(repo.add_category("新项目").is_err());

        // 颜色：能设、能改回自动取色；非法值一律拒绝（颜色会直接写进样式）。
        repo.set_category_color("工作", "#7fa8c9").unwrap();
        assert_eq!(
            repo.categories()
                .unwrap()
                .iter()
                .find(|row| row.original_name == "工作")
                .unwrap()
                .color,
            "#7fa8c9"
        );
        assert!(repo
            .set_category_color("工作", "red; background:url(x)")
            .is_err());
        assert!(repo.set_category_color("工作", "#12345").is_err());
        repo.set_category_color("工作", "").unwrap();
        assert!(repo
            .categories()
            .unwrap()
            .iter()
            .find(|row| row.original_name == "工作")
            .unwrap()
            .color
            .is_empty());
    }

    #[test]
    fn delete_category_moves_tasks_to_uncategorized_and_purges_prefs() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let draft = |category: &str, title: &str| TodoDraft {
            repeat: None,
            steps: None,
            completed_step_id: None,
            category: category.into(),
            customer_name: String::new(),
            title: title.into(),
            note: String::new(),
            received_at: "2026-09-06T09:00:00+08:00".into(),
            start_at: None,
            due_at: None,
            reminder_at: None,
            attachment_paths: vec![],
        };
        let keep = repo.create(draft("工作", "留在工作分类")).unwrap();
        let lower = repo.create(draft("work", "小写写法")).unwrap();
        let upper = repo.create(draft("Work", "大写写法")).unwrap();
        let archived = repo.create(draft("Work", "归档里的任务")).unwrap();
        repo.archive(&archived.id).unwrap();

        // 别名、颜色、隐藏都配齐，删除时应当一并清掉。
        repo.add_category("临时分类").unwrap();
        repo.rename_category("Work", "外部协作").unwrap();
        repo.set_category_color("Work", "#7fa8c9").unwrap();
        repo.set_category_hidden("Work", true).unwrap();

        // 内置分类在数据层就拒绝，不靠界面藏掉按钮；空名同样拒绝。
        assert!(repo.delete_category("工作").is_err());
        assert!(repo.delete_category("   ").is_err());

        let version_of = |repo: &TodoRepository, id: &str| {
            repo.list_for_sync(None)
                .unwrap()
                .into_iter()
                .find(|task| task.id == id)
                .map(|task| task.version)
        };
        let lower_before = version_of(&repo, &lower.id);

        let moved = repo.delete_category("Work").unwrap();
        // 大小写不同的写法、以及归档里的任务都要一起归到未分类，否则分类当场复活。
        assert_eq!(moved, 3);

        let after = repo.list().unwrap();
        assert_eq!(
            after
                .iter()
                .find(|task| task.id == keep.id)
                .unwrap()
                .category,
            "工作"
        );
        for id in [&lower.id, &upper.id] {
            let task = after.iter().find(|task| task.id == *id).unwrap();
            assert!(
                task.category.is_empty(),
                "任务 {id} 仍带分类 {}",
                task.category
            );
        }
        assert!(repo
            .list_archived()
            .unwrap()
            .iter()
            .find(|task| task.id == archived.id)
            .unwrap()
            .category
            .is_empty());

        // 分类行连同显示配置一起消失；其他分类不受影响。
        let rows = repo.categories().unwrap();
        assert!(!rows
            .iter()
            .any(|row| row.original_name.to_lowercase() == "work"));
        assert!(rows.iter().any(|row| row.original_name == "工作"));
        assert!(rows.iter().any(|row| row.original_name == "临时分类"));

        // 版本号必须推进，扫描式同步靠它把这几条任务带走。
        assert!(version_of(&repo, &lower.id) > lower_before);
    }

    #[test]
    fn tab_order_update_persists_and_reads_back() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        repo.update_settings(json!({
            "todoTabOrder": ["pending", "in_progress", "today", "completed"]
        }))
        .unwrap();
        assert_eq!(
            repo.settings().unwrap().todo_tab_order,
            vec!["pending", "in_progress", "today", "completed"]
        );
    }

    #[test]
    fn hidden_tabs_save_and_reject_unknown_or_duplicate_keys() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        assert!(repo.settings().unwrap().todo_tab_hidden.is_empty());

        repo.update_settings(json!({"todoTabHidden": ["archived", "pending"]}))
            .unwrap();
        assert_eq!(
            repo.settings().unwrap().todo_tab_hidden,
            vec!["archived", "pending"]
        );

        // 未知键与重复键都拒绝；被拒的 patch 不改动已保存的值。
        assert!(repo
            .update_settings(json!({"todoTabHidden": ["not-a-tab"]}))
            .is_err());
        assert!(repo
            .update_settings(json!({"todoTabHidden": ["today", "today"]}))
            .is_err());
        assert_eq!(
            repo.settings().unwrap().todo_tab_hidden,
            vec!["archived", "pending"]
        );
    }

    #[test]
    fn customer_alias_and_hide_only_change_suggestions() {
        let mut repo = TodoRepository::open_in_memory().unwrap();
        let draft = TodoDraft {
            repeat: None,
            steps: None,
            completed_step_id: None,
            category: String::new(),
            start_at: None,
            customer_name: "示例客户".into(),
            title: "示例任务".into(),
            note: String::new(),
            received_at: "2026-09-06T00:00:00Z".into(),
            due_at: None,
            reminder_at: None,
            attachment_paths: vec![],
        };
        let task = repo.create(draft.clone()).unwrap();
        let done = repo.create(draft).unwrap();
        repo.set_status(&done.id, TodoStatus::Completed).unwrap();
        repo.rename_customer("示例客户", "新显示名").unwrap();
        assert_eq!(
            repo.customers().unwrap(),
            vec![CustomerSetting {
                original_name: "示例客户".into(),
                display_name: "新显示名".into(),
                active_count: 1
            }]
        );
        assert!(repo.rename_customer("示例客户", " ").is_err());
        repo.hide_customer("示例客户").unwrap();
        assert!(repo.customers().unwrap().is_empty());
        assert_eq!(
            repo.list()
                .unwrap()
                .iter()
                .find(|t| t.id == task.id)
                .unwrap()
                .customer_name,
            "示例客户"
        );
        assert_eq!(repo.list().unwrap().len(), 2);
    }
    #[test]
    fn quiet_hours_covers_the_wrap_across_midnight() {
        let at = |hm: &str| {
            let text = format!("2026-09-22T{hm}:00+08:00");
            chrono::DateTime::parse_from_rfc3339(&text).unwrap()
        };
        assert!(within_quiet_hours("23:00", "07:00", at("23:30")));
        assert!(within_quiet_hours("23:00", "07:00", at("03:00")));
        assert!(!within_quiet_hours("23:00", "07:00", at("22:59")));
        assert!(
            !within_quiet_hours("23:00", "07:00", at("07:00")),
            "结束整点已经出窗"
        );
        assert!(within_quiet_hours("09:00", "18:00", at("12:00")));
        assert!(!within_quiet_hours("09:00", "18:00", at("19:00")));
        assert!(
            within_quiet_hours("09:00", "09:00", at("00:01")),
            "起止相同视为全天"
        );
        assert!(
            !within_quiet_hours("坏值", "07:00", at("23:30")),
            "读不懂的时间宁可不免打扰"
        );
    }
}
