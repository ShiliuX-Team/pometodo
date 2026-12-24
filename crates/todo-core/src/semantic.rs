//! 「猜你想找」本地语义匹配的数据层（三段工程第 1 段：只做引擎与数据层）。
//!
//! 定死的约束（作者 2026-09-26 拍板，后续批次不要反向改动）：
//!
//! 1. **向量存独立边表，绝不给 `todo_tasks` 加列。**
//!    加列就要动 `models.rs`（「只准小改且先报备」的红线文件）；而 `sync_client.rs` 是禁改红线，
//!    它按字段点名上送 → 向量天生不会上云，所以同步链路一行都不用改。边表把这两条红线都绕开了。
//! 2. **本层不认识模型**：只存不透明 BLOB，外加 `model_id` / `dim` / `text_hash` 三个校验用字段。
//!    推理在 `src-tauri/src/semantic.rs`（ort + load-dynamic），所以 `todo-core` 不新增任何依赖。
//! 3. **向量是派生数据**，任何时候都能从任务文本重算，因此被清空不致命：
//!    `semantic_pending()` 会把缺向量的行全部交回去重算（见自愈回归测试）。
//!
//! ⚠️ 关于 `store.rs` 的整表重建式迁移：`todo_tasks` 的历史迁移里有「建新表 → INSERT SELECT →
//! DROP 旧表 → RENAME」这种写法，而 `DROP TABLE` 在**外键开着**的时候会先做隐式 `DELETE FROM`，
//! 沿我们这条 `ON DELETE CASCADE` 把边表清空。本仓库用的 rusqlite `bundled` 编译期就带了
//! `-DSQLITE_DEFAULT_FOREIGN_KEYS=1`（实测新开连接的 `PRAGMA foreign_keys` 返回 1），
//! 所以这不是理论风险：第一版实现就是被这条踩中的，边表在迁移后变成 0 行。
//! 护栏在 `store.rs::from_connection` 开头：整段迁移窗口显式 `PRAGMA foreign_keys=OFF`，
//! 迁移完成后照旧打开（稳态行为不变，删任务仍然连带删向量）。这条不变式由
//! `semantic_vectors_survive_the_rebuild_style_migration` 钉住：手工造一个 `user_version = 1`
//! 且边表已有数据的库，走真实的 `TodoRepository::open()` 全流程，断言边表行原样活着。
//! 兜底是自愈：向量属派生数据，万一被清空，`semantic_pending()` 会把所有未删除待办交回去重算
//! （见 `vectors_self_heal_after_the_backup_restore_cascade_wipe`）。

use crate::models::TodoStatus;
use crate::store::TodoRepository;
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;

/// 模型口径标识：**换模型、换池化、换前缀策略都必须同时改这个常量**，
/// 边表里存的 `model_id` 与之不符就整表作废重建（见 [`TodoRepository::semantic_reset_stale_model`]）。
/// 口径逐字对应标定环境（`C:\Users\Administrator\pome-semantic-demo`）：
/// bge-small-zh-v1.5 的 int8 量化 ONNX、**mean 池化**（不是官方推荐的 CLS，实测 mean 能划线）、
/// 查询侧不加 bge 指令前缀、输出 L2 归一化。
pub const SEMANTIC_MODEL_ID: &str = "bge-small-zh-v1.5-int8-mean-512-v1";

/// 向量维度：512。改模型必改这里，且必须同时改 `SEMANTIC_MODEL_ID`。
pub const SEMANTIC_DIM: usize = 512;

// ========== 「清单里到底有没有」交给字面与字段，语义这一路只管排序 ==========
//
// 这一节的口径是**判据本身**，全仓只许有这一份（`src/features/todo/searchGuess.test.ts`
// 里有一条测试专门钉这件事）：判定只在 Rust 数据层做一次，前端拿到几条显示几条，
// 连余弦分都不给它（有了分数迟早会再判一遍，两边漂过一次就很难查回来）。
//
// ## 为什么语义不再判「有没有」（2026-09-26 实测：3,916 条卡片 × 448 句 dev 查询 × 160 句负例，
// 脚本与产物在 `C:\Users\Administrator\pome-hubness-fix\`，只读参考）
//
// 1. **绝对线 0.60 随库规模失效**：负例（清单里根本没有对应事项的查询）能拿到的最高分随库变大
//    单调上涨——1,000 条时 0.579、3,000 条 0.606、3,916 条 0.610，斜率符合极值统计
//    `μ+σ√(2 ln N)`。**任何常数阈值都会被水位从下面顶穿。**
// 2. **去偏判据方向是反的**：生产闸门算的是「第一名 − 全库去偏均值」，这个量判"该不该开口"的
//    AUC 只有 **0.462**（比瞎猜差）；而它减掉的「全库均值」单独用反而 AUC **0.783**。
//    **我们把最有用的那一项减掉了。**
// 3. 名次间距（top1 − top4）单独当判据 AUC **0.489～0.536**，没有信息量，**不要加这种规则**。
//
// ## 现在只剩两条路（各管一类问题）
//
// 1. **腿 1 字段精确匹配** [`field_match_of`]：查询本身就是分类名或状态词时不该让模型猜——
//    直接用已有的 `category` / `status` 字段筛。它**不打分、不吃 [`SEMANTIC_GUESS_LIMIT`] 的三条预算、
//    不挂小沫角标**（确定的字段匹配不是猜测，界面不能把它说成猜的）。
// 2. **语义这一路** [`rank_by_similarity`]：**只排序、不判有无**——按原始余弦降序取前
//    [`SEMANTIC_GUESS_LIMIT`] 条，没有任何"该不该开口"的闸门。「到底有没有」由上面那条字段命中
//    和前端的字面命中（`src/features/todo/searchGuess.ts` 用的 `matchTodoSearch`）这两件确定的事回答；
//    两者都空手而语义给了候选时，由界面把那几条说成猜的，而不是由模型来宣称库里没有。
//
// 回归在 `src-tauri/tests/semantic_hybrid.rs`：那 234 句人工标注查询在 42 条库与放大到 400+ 条库
// 两个规模上跑，断言返回的就是**按余弦排序的前 3 条**（与裸 [`TodoRepository::semantic_search`]
// 逐句对得上），并且**字段命中那条路不受影响**。
//
// ⚠️ 想再往语义这一路加回任何形式的「判有无」（常数阈值、去偏、名次间距都算）：
// **改之前先重跑那批实测**（上面那三条数字就是那批实测的结论），不要凭单条用例调阈值。
//
// ⚠️ 口径保持不动：mean 池化、查询侧**不加** bge 指令前缀（加了 AUC 从 0.782 掉到 0.553；
// 换 CLS 让同一条线的误放行从 6% 涨到 26%），int8 量化没吃掉区分度。见 [`SEMANTIC_MODEL_ID`]。

/// 「小沫猜的」最多给几条（挂角标、追加在字面命中之后那一段）。
/// 腿 1 的字段命中**不吃这个预算**，按 [`FIELD_MATCH_LIMIT`] 另算。
pub const SEMANTIC_GUESS_LIMIT: usize = 3;

/// 腿 1 字段命中最多返回几条。实测扫过 3/6/12 三档：3 条会把「工作／已完成」这类字段全集
/// 本来能给的命中砍到 3 条（字段路线的召回上限直接封顶），12 条精确率开始掉；6 是实测推荐那一档。
pub const FIELD_MATCH_LIMIT: usize = 6;

/// 建表语句：迁移与测试共用同一份，避免两处定义漂移。
/// 只准用 `IF NOT EXISTS`——迁移必须能被「边表已存在」的库重复执行（重建式迁移的存活前提）。
pub const SEMANTIC_SCHEMA_SQL: &str = "
CREATE TABLE IF NOT EXISTS todo_semantic_vectors (
    task_id TEXT PRIMARY KEY,
    model_id TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector BLOB NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(task_id) REFERENCES todo_tasks(id) ON DELETE CASCADE
);";

/// 匹配用的规范化文本：**与标定环境逐字一致**——`customer_name / title / note`，
/// 空字段整段跳过，用 `" / "` 连接（`pool-compare.mjs` 与 `build-index.mjs` 都是这么拼的）。
/// 抄错这一处，命中率会整体塌，而单测照样全绿。
pub fn semantic_text(customer_name: &str, title: &str, note: &str) -> String {
    [customer_name, title, note]
        .into_iter()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" / ")
}

/// 文案指纹：**只看标题 + 备注 + 客户名**，不含状态、不含任何日期字段——
/// 改状态、改期、加急都不该触发重算。字段间用 `U+0001` 分隔，避免
/// 「把标题的字挪进备注」这类拼接歧义。
///
/// 这是 FNV-1a 64 位，**不是**加密哈希：它只用来判断「文案变没变」，
/// 撞上的最坏后果是某条待办的向量晚一版刷新，不值得为此在 `todo-core` 多引一个依赖。
pub fn semantic_text_hash(customer_name: &str, title: &str, note: &str) -> String {
    let mut input = String::with_capacity(customer_name.len() + title.len() + note.len() + 2);
    input.push_str(customer_name.trim());
    input.push('\u{1}');
    input.push_str(title.trim());
    input.push('\u{1}');
    input.push_str(note.trim());
    fnv1a64_hex(input.as_bytes())
}

fn fnv1a64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// 一条还没向量化（或文案已变）的待办：带上算好的文本与指纹，调用方直接喂给模型。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticPending {
    pub task_id: String,
    pub text: String,
    pub text_hash: String,
}

/// top-K 命中：任务 id + 余弦分（查询向量与库内向量都已 L2 归一化，点积即余弦）。
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticHit {
    pub task_id: String,
    pub score: f64,
}

/// 「接管搜索框」一次查询的两类结果，**两类在类型上就是分开的**，界面才不会把它们混成一件事：
/// - [`SemanticOutcome::field_hits`]：腿 1 的字段精确匹配（分类／状态等值）。确定命中，
///   不打分所以没有分数，不占 [`SEMANTIC_GUESS_LIMIT`] 的三条预算，也**不挂小沫角标**。
/// - [`SemanticOutcome::guesses`]：语义这一路按余弦排出来的前 [`SEMANTIC_GUESS_LIMIT`] 条，
///   界面把它们追加在字面命中之后并挂角标，因为那确实是猜的（模型不再判断「库里有没有」）。
///
/// 一条查询只会走其中一条路（腿 1 命中且真的取到条目时就不再问模型，见 `src-tauri/src/semantic.rs`）。
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticOutcome {
    pub field_hits: Vec<String>,
    pub guesses: Vec<SemanticHit>,
}

/// 边表体检结果，供状态命令与诊断用。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticStats {
    /// 未删除待办条数（搜索范围＝全部未删除待办、跨状态视图，作者已定 B 口径）。
    pub live_tasks: usize,
    /// 模型口径、维度、指纹三者都对得上的向量条数。
    pub usable_vectors: usize,
    /// 待补算条数。
    pub pending: usize,
    /// 边表总行数（含口径过期与孤儿）。
    pub rows: usize,
}

fn vector_to_blob(vector: &[f32]) -> Vec<u8> {
    let mut blob = Vec::with_capacity(vector.len() * 4);
    for value in vector {
        blob.extend_from_slice(&value.to_le_bytes());
    }
    blob
}

fn blob_to_vector(blob: &[u8], dim: usize) -> Option<Vec<f32>> {
    if blob.len() != dim * 4 {
        return None;
    }
    let mut out = Vec::with_capacity(dim);
    for chunk in blob.chunks_exact(4) {
        let mut bytes = [0u8; 4];
        bytes.copy_from_slice(chunk);
        out.push(f32::from_le_bytes(bytes));
    }
    Some(out)
}

/// 点积＝余弦（两侧都已 L2 归一化）。累加走 f64：标定环境 `pool-compare.mjs` 的 `cos` 就是
/// JS 的 f64 累加，用 f32 累加会在几千条向量上先分出与对分无关的差。
fn dot(a: &[f32], b: &[f32]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(x, y)| f64::from(*x) * f64::from(*y))
        .sum()
}

fn count_rows(conn: &rusqlite::Connection, sql: &str) -> Result<usize, String> {
    conn.query_row(sql, [], |row| row.get::<_, i64>(0))
        .map(|value| value.max(0) as usize)
        .map_err(crate::store::storage_error)
}

/// 语义这一路的参数。**没有判「有无」的参数**：开口闸门、选条窗口与并联绝对线那三个常量
/// 已经在 2026-09-26 一起删掉（理由是本文件顶部那三条实测数字），这里只剩「最多给几条」。
/// 生产入口一律用 [`RelevanceParams::default`]；这个结构留着，是为了让回归测试
/// （`src-tauri/tests/semantic_hybrid.rs`）能用同一个排序试别的预算，而不是把排序抄第二遍。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RelevanceParams {
    pub limit: usize,
}

impl Default for RelevanceParams {
    fn default() -> Self {
        Self {
            limit: SEMANTIC_GUESS_LIMIT,
        }
    }
}

/// 一条候选待办：任务 id + 本次查询对它的**原始余弦**。
/// 不再有背景分布（那 47 句探针与去偏一起删了），所以这一路只排序、不判有无。
#[derive(Debug, Clone)]
pub struct ScoredItem {
    pub task_id: String,
    pub score: f64,
}

impl ScoredItem {
    fn to_hit(&self) -> SemanticHit {
        SemanticHit {
            task_id: self.task_id.clone(),
            score: self.score,
        }
    }
}

/// 语义这一路的本体：输入「本次查询对全库每条候选的原始余弦」，输出按余弦降序的前 `limit` 条。
///
/// **只排序、不判有无**：没有开口闸门、没有并联绝对线、没有去偏，也不许加名次间距（top1 − top4）
/// 那一类规则——2026-09-26 那批实测（本文件顶部）说明这些判据在几千条的库里都靠不住。
/// 「这次库里到底有没有」由字面命中与腿 1 的字段命中这两件确定的事回答。
///
/// 同分按 task_id 定序（与原实现的稳定排序口径一致），同一输入永远给同一个结果，前端才能稳定去重。
pub fn rank_by_similarity(items: &[ScoredItem], params: &RelevanceParams) -> Vec<SemanticHit> {
    if items.is_empty() || params.limit == 0 {
        return Vec::new();
    }
    let mut ordered: Vec<&ScoredItem> = items.iter().collect();
    ordered.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.task_id.cmp(&b.task_id))
    });
    ordered
        .iter()
        .take(params.limit)
        .map(|item| item.to_hit())
        .collect()
}

/// 腿 1 能识别的两类**字段**命中。注意它不是"相似"，是等值判断，所以结果不需要分数、也不该挂角标。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FieldMatch {
    /// 分类名（词表取自库里实际的 `category` 值）或指向某个内置分类的同说法。
    Category(String),
    /// 状态词。`pending + in_progress` 这类"还没做完"的口径用多条表示。
    Status(Vec<TodoStatus>),
}

/// 分类的同说法 → 内置分类名。实测词表（`pome-sweep/common.mjs` 的 `CAT`）里除分类本名之外
/// 只有这三个同说法；其余分类名一律走「库里实际 `category` 值等值匹配」那条路，
/// 不再自己另写一张词表（写了就成了第二份分类口径，跟设置页的分类改名会打架）。
const CATEGORY_SYNONYMS: [(&str, &str); 3] =
    [("上班", "工作"), ("公司的事", "工作"), ("业务", "工作")];

/// 状态词 → 状态集合。同样逐字取自实测词表（`STT`）：
/// 「待办／没做完的」＝未开始＋进行中，「正在做的」＝进行中，「已完成／做完了的」＝已完成。
const STATUS_WORDS: [(&str, &[TodoStatus]); 5] = [
    ("已完成", &[TodoStatus::Completed]),
    ("做完了的", &[TodoStatus::Completed]),
    ("正在做的", &[TodoStatus::InProgress]),
    ("没做完的", &[TodoStatus::Pending, TodoStatus::InProgress]),
    ("待办", &[TodoStatus::Pending, TodoStatus::InProgress]),
];

/// 腿 1 的分类判定：查询整句等于库里某个实际分类值，或等于上面三个同说法之一。
/// `known_categories` 由 [`TodoRepository::semantic_category_values`] 从数据里取，不写死在工作区。
pub fn field_match_category(query: &str, known_categories: &[String]) -> Option<FieldMatch> {
    let key = query.trim().to_lowercase();
    if key.is_empty() {
        return None;
    }
    if let Some((_, target)) = CATEGORY_SYNONYMS.iter().find(|(word, _)| *word == key) {
        return Some(FieldMatch::Category(target.to_string()));
    }
    known_categories
        .iter()
        .find(|name| name.trim().to_lowercase() == key)
        .cloned()
        .map(FieldMatch::Category)
}

/// 腿 1 的状态判定：查询整句等于状态词表里的一项。
pub fn field_match_status(query: &str) -> Option<FieldMatch> {
    let key = query.trim().to_lowercase();
    STATUS_WORDS
        .iter()
        .find(|(word, _)| *word == key)
        .map(|(_, statuses)| FieldMatch::Status(statuses.to_vec()))
}

/// 腿 1 的总入口：分类优先于状态（两个词表在本机数据上没有交集，真撞上按分类给，
/// 因为分类是用户自己起的名字，指代更明确）。返回 `None` 就交给语义那一排排序
/// （[`rank_by_similarity`]，它只把像的往前排，不判断库里到底有没有）。
pub fn field_match_of(query: &str, known_categories: &[String]) -> Option<FieldMatch> {
    field_match_category(query, known_categories).or_else(|| field_match_status(query))
}

impl TodoRepository {
    /// 模型口径与编译期常量不一致 → 整表作废，交给 [`TodoRepository::semantic_pending`] 全量重算。
    /// 返回是否真的清过（用于日志与提示，不静默吞掉一次昂贵的重建）。
    pub fn semantic_reset_stale_model(&mut self) -> Result<bool, String> {
        let stale: Option<()> = self
            .conn()
            .query_row(
                "SELECT 1 FROM todo_semantic_vectors WHERE model_id <> ?1 OR dim <> ?2 LIMIT 1",
                params![SEMANTIC_MODEL_ID, SEMANTIC_DIM as i64],
                |_| Ok(()),
            )
            .optional()
            .map_err(crate::store::storage_error)?;
        if stale.is_none() {
            return Ok(false);
        }
        self.conn_mut()
            .execute("DELETE FROM todo_semantic_vectors", [])
            .map_err(crate::store::storage_error)?;
        Ok(true)
    }

    /// 需要（重）算向量的行：缺行、指纹变了、或存着的 BLOB 长度不对。
    /// 这就是 reconcile 的全部——只补文案变了的行，改状态/改期不会进来。
    pub fn semantic_pending(&self) -> Result<Vec<SemanticPending>, String> {
        let sql = "SELECT t.id, t.customer_name, t.title, t.note, v.model_id, v.text_hash, v.dim, v.vector
                   FROM todo_tasks t LEFT JOIN todo_semantic_vectors v ON v.task_id = t.id
                   WHERE t.deleted_at IS NULL ORDER BY t.updated_at DESC, t.id";
        let mut stmt = self
            .conn()
            .prepare(sql)
            .map_err(crate::store::storage_error)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<i64>>(6)?,
                    row.get::<_, Option<Vec<u8>>>(7)?,
                ))
            })
            .map_err(crate::store::storage_error)?;
        let mut pending = Vec::new();
        for row in rows {
            let (id, customer_name, title, note, model_id, stored_hash, dim, blob) =
                row.map_err(crate::store::storage_error)?;
            let text_hash = semantic_text_hash(&customer_name, &title, &note);
            let fresh = model_id.as_deref() == Some(SEMANTIC_MODEL_ID)
                && stored_hash.as_deref() == Some(text_hash.as_str())
                && dim == Some(SEMANTIC_DIM as i64)
                && blob
                    .as_deref()
                    .is_some_and(|bytes| bytes.len() == SEMANTIC_DIM * 4);
            if !fresh {
                pending.push(SemanticPending {
                    task_id: id,
                    text: semantic_text(&customer_name, &title, &note),
                    text_hash,
                });
            }
        }
        Ok(pending)
    }

    /// 写入/替换一条向量。任务不存在或已删除时拒绝——边表不留无主数据。
    pub fn semantic_save_vector(
        &mut self,
        task_id: &str,
        text_hash: &str,
        vector: &[f32],
    ) -> Result<(), String> {
        if vector.len() != SEMANTIC_DIM {
            return Err(format!(
                "向量维度不符：期望 {SEMANTIC_DIM}，实际 {}",
                vector.len()
            ));
        }
        let live: Option<()> = self
            .conn()
            .query_row(
                "SELECT 1 FROM todo_tasks WHERE id = ?1 AND deleted_at IS NULL",
                [task_id],
                |_| Ok(()),
            )
            .optional()
            .map_err(crate::store::storage_error)?;
        if live.is_none() {
            return Err("这条待办不存在或已删除，向量不写入".into());
        }
        self.conn_mut().execute(
            "INSERT INTO todo_semantic_vectors(task_id, model_id, text_hash, dim, vector, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(task_id) DO UPDATE SET model_id=excluded.model_id,
               text_hash=excluded.text_hash, dim=excluded.dim, vector=excluded.vector,
               updated_at=excluded.updated_at",
            params![
                task_id,
                SEMANTIC_MODEL_ID,
                text_hash,
                SEMANTIC_DIM as i64,
                vector_to_blob(vector),
                chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
            ],
        )
        .map_err(crate::store::storage_error)?;
        Ok(())
    }

    /// 清理无主向量：任务已软删除、或行已经不在了（硬删除／备份整表替换）的残留。
    pub fn semantic_prune_orphans(&mut self) -> Result<usize, String> {
        let deleted = self
            .conn_mut()
            .execute(
                "DELETE FROM todo_semantic_vectors WHERE task_id NOT IN
                 (SELECT id FROM todo_tasks WHERE deleted_at IS NULL)",
                [],
            )
            .map_err(crate::store::storage_error)?;
        Ok(deleted)
    }

    /// top-K 查询。`candidates` 为 `Some` 时只在该 task_id 集合里挑
    /// （前端接线那段用它把结果限制在「全部未删除待办、跨状态视图」），`None` 表示不限。
    /// 已软删除的任务永远不出现，与搜索范围口径一致。
    ///
    /// ⚠️ 这里**不带**任何相关性判据：它是 [`crate::semantic::SEMANTIC_MODEL_ID`] 那套口径的量具，
    /// 离线对分（`src-tauri/tests/semantic_parity.rs`）直接用它排 Top1 校对预处理有没有抄错，
    /// 基线 78/97 正好卡在地板上（标定集里「哪几步最要命，得排出来」的期望项只有 0.543）。
    /// 一旦在这里判相关，对分就变成在测判据而不是测口径。产品要的入口是下面那个
    /// [`TodoRepository::semantic_guesses`]（语义这一路，只排序）与
    /// [`TodoRepository::semantic_field_hits`]（腿 1）。
    ///
    /// 复杂度口径：逐行算点积、只留 K 个结果，不把全部向量读进内存。1 万条约 5M 次乘加，
    /// 毫秒级；本段实际数据量是几百条，先不上 ANN 索引。
    pub fn semantic_search(
        &self,
        query: &[f32],
        candidates: Option<&HashSet<String>>,
        limit: usize,
    ) -> Result<Vec<SemanticHit>, String> {
        if query.len() != SEMANTIC_DIM {
            return Err(format!(
                "查询向量维度不符：期望 {SEMANTIC_DIM}，实际 {}",
                query.len()
            ));
        }
        if limit == 0 || matches!(candidates, Some(set) if set.is_empty()) {
            return Ok(Vec::new());
        }
        let mut stmt = self
            .conn()
            .prepare(
                "SELECT v.task_id, v.dim, v.vector FROM todo_semantic_vectors v
                 JOIN todo_tasks t ON t.id = v.task_id
                 WHERE v.model_id = ?1 AND t.deleted_at IS NULL",
            )
            .map_err(crate::store::storage_error)?;
        let rows = stmt
            .query_map([SEMANTIC_MODEL_ID], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(crate::store::storage_error)?;
        let mut scored: Vec<SemanticHit> = Vec::new();
        for row in rows {
            let (task_id, dim, blob) = row.map_err(crate::store::storage_error)?;
            if matches!(candidates, Some(set) if !set.contains(&task_id)) {
                continue;
            }
            let Some(vector) = blob_to_vector(&blob, dim as usize) else {
                // 长度与声明维度不符＝这行坏了，跳过而不是让整次搜索失败。
                continue;
            };
            let score = dot(query, &vector);
            if score.is_finite() {
                scored.push(SemanticHit { task_id, score });
            }
        }
        // 同分按 task_id 定序：同一输入永远给同一个结果，前端才能稳定去重。
        scored.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.task_id.cmp(&b.task_id))
        });
        scored.truncate(limit);
        Ok(scored)
    }

    /// 腿 1 的词表来源：库里**实际**出现过的分类值（未删除待办，非空，去重按字典序）。
    /// 分类名可以从设置里改显示名，但任务里存的是 `original_name`，所以判字段命中只认数据里的值，
    /// 不在代码里另存一份「工作／生活／学习」——那份会跟用户自己加的分类打架。
    pub fn semantic_category_values(&self) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn()
            .prepare(
                "SELECT DISTINCT category FROM todo_tasks
                 WHERE deleted_at IS NULL AND category <> '' ORDER BY category",
            )
            .map_err(crate::store::storage_error)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(crate::store::storage_error)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(crate::store::storage_error)
    }

    /// 腿 1 的取数：走已有的 `category` / `status` 字段筛选路径，等值判断，不碰模型、不碰向量。
    /// 返回确定的字段命中（task_id），最多 `limit` 条，顺序沿用现有列表顺序（`updated_at DESC, id`）。
    ///
    /// 用 [`TodoRepository::list_all`] 而不是自己写 SQL，是为了让状态比较停在 `TodoStatus` 这个
    /// 类型上：状态在库里是字符串，别处再抄一份 `"in_progress"` 就成了第二真相（改枚举时没人提醒你）。
    ///
    /// 与 [`TodoRepository::semantic_guesses`] 的区别必须留在类型上：这里没有分数——
    /// 「分类＝学习」这件事不是猜出来的，界面因此不挂角标、也不占那三条预算。
    pub fn semantic_field_hits(
        &self,
        matched: &FieldMatch,
        candidates: Option<&HashSet<String>>,
        limit: usize,
    ) -> Result<Vec<String>, String> {
        if limit == 0 || matches!(candidates, Some(set) if set.is_empty()) {
            return Ok(Vec::new());
        }
        let mut hits: Vec<String> = Vec::new();
        for task in self.list_all()? {
            if matches!(candidates, Some(set) if !set.contains(&task.id)) {
                continue;
            }
            let chosen = match matched {
                FieldMatch::Category(name) => &task.category == name,
                FieldMatch::Status(statuses) => statuses.contains(&task.status),
            };
            if !chosen {
                continue;
            }
            hits.push(task.id);
            if hits.len() == limit {
                break;
            }
        }
        Ok(hits)
    }

    /// 语义这一路的产品入口：给全库每条候选打原始余弦，按 [`rank_by_similarity`] 取最高的前
    /// `params.limit` 条。**只排序、不判有无**——开口闸门、去偏与并联绝对线在 2026-09-26
    /// 一起删掉了（理由是本文件顶部那三条实测数字），所以这里不再需要任何「背景」输入。
    ///
    /// 「这次库里到底有没有」由两件确定的事回答：字面命中与前一条 [`Self::semantic_field_hits`]
    /// 的字段命中；两者都空手而这里给了候选时，由界面把这几条说成猜的。
    ///
    /// 同一批查询下，本函数的结果与 [`Self::semantic_search`] 完全一致（容错口径也一样：
    /// 长度对不上的坏行就地跳过、软删除的任务不出现），这正是
    /// `src-tauri/tests/semantic_hybrid.rs` 要逐句对账的那件事。
    ///
    /// 内存口径：候选向量要一次性读进来（几百到几千条 × 512 维 ≈ 每条 2KB），
    /// 比 [`Self::semantic_search`] 那条流式路径重，但本段实际数据量是几百条，实测毫秒级。
    pub fn semantic_guesses(
        &self,
        query: &[f32],
        candidates: Option<&HashSet<String>>,
        params: &RelevanceParams,
    ) -> Result<Vec<SemanticHit>, String> {
        if query.len() != SEMANTIC_DIM {
            return Err(format!(
                "查询向量维度不符：期望 {SEMANTIC_DIM}，实际 {}",
                query.len()
            ));
        }
        if matches!(candidates, Some(set) if set.is_empty()) {
            return Ok(Vec::new());
        }
        let mut stmt = self
            .conn()
            .prepare(
                "SELECT v.task_id, v.dim, v.vector FROM todo_semantic_vectors v
                 JOIN todo_tasks t ON t.id = v.task_id
                 WHERE v.model_id = ?1 AND t.deleted_at IS NULL",
            )
            .map_err(crate::store::storage_error)?;
        let rows = stmt
            .query_map([SEMANTIC_MODEL_ID], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(crate::store::storage_error)?;
        let mut items: Vec<ScoredItem> = Vec::new();
        for row in rows {
            let (task_id, dim, blob) = row.map_err(crate::store::storage_error)?;
            if matches!(candidates, Some(set) if !set.contains(&task_id)) {
                continue;
            }
            let Some(vector) = blob_to_vector(&blob, dim as usize) else {
                // 长度与声明维度不符＝这行坏了，跳过而不是让整次搜索失败。
                continue;
            };
            let score = dot(query, &vector);
            if !score.is_finite() {
                continue;
            }
            items.push(ScoredItem { task_id, score });
        }
        Ok(rank_by_similarity(&items, params))
    }

    /// 取某条待办的向量（诊断与离线对分用；口径不符或已删除时 `None`）。
    pub fn semantic_vector_of(&self, task_id: &str) -> Result<Option<Vec<f32>>, String> {
        let stored: Option<(i64, Vec<u8>)> = self
            .conn()
            .query_row(
                "SELECT dim, vector FROM todo_semantic_vectors WHERE task_id = ?1 AND model_id = ?2",
                params![task_id, SEMANTIC_MODEL_ID],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(crate::store::storage_error)?;
        Ok(stored.and_then(|(dim, blob)| blob_to_vector(&blob, dim as usize)))
    }

    pub fn semantic_stats(&self) -> Result<SemanticStats, String> {
        let conn = self.conn();
        let live_tasks = count_rows(
            conn,
            "SELECT COUNT(*) FROM todo_tasks WHERE deleted_at IS NULL",
        )?;
        let rows = count_rows(conn, "SELECT COUNT(*) FROM todo_semantic_vectors")?;
        let pending = self.semantic_pending()?.len();
        Ok(SemanticStats {
            live_tasks,
            usable_vectors: live_tasks.saturating_sub(pending),
            pending,
            rows,
        })
    }

    /// 语义索引的 reconcile：先按模型口径整表作废，再清无主行，最后返回需要重算的行。
    /// 推理与写回在 `src-tauri/src/semantic.rs`（那里才有 ort），本函数不碰模型。
    pub fn semantic_reconcile_plan(&mut self) -> Result<Vec<SemanticPending>, String> {
        self.semantic_reset_stale_model()?;
        self.semantic_prune_orphans()?;
        self.semantic_pending()
    }
}
