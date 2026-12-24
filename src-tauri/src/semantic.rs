//! 「猜你想找」真模型推理（三段工程第 1 段：引擎与数据层，不含前端接线与界面）。
//!
//! 口径（作者 2026-09-26 定案，逐字复刻标定环境 `C:\Users\Administrator\pome-semantic-demo`，
//! 抄错任何一项命中率会整体塌而单测全绿）：
//! - 模型：`bge-small-zh-v1.5` 的 **int8 量化 ONNX**，512 维；
//! - 池化：**mean**（不是官方推荐的 CLS）。实测两种池化命中率打平（78/97 vs 77/97），
//!   但 mean 的分数能划线（同线误放行 6% vs 26%），已定案沿用 mean，不要"按官方文档"改回 CLS；
//! - 查询侧**不加** bge 的指令前缀（标定环境就没加）；
//! - 输出必须 **L2 归一化**：点积即余弦。忘了归一化点积会 >1，排序看着仍合理、
//!   分数彻底失真且一声不响。
//!
//! 引擎依赖：`ort` 走 `load-dynamic`（加载本机 `onnxruntime.dll`），**不能**用默认的
//! `download-binaries`（构建脚本无视 `--offline`，且 Windows x64 发行没有 CPU-only 版）。
//! `tokenizers` 走纯 Rust 的 `fancy-regex`（默认 `onig` 是 C/C++，与静态库混链会 LNK2038）。
//!
//! 所有推理都跑在 `spawn_blocking` 里（复用 `commands::with_storage`，它内部就是 spawn_blocking），
//! 主线程/IPC 不等待模型。模型三件套由 [`crate::semantic_assets`] 在首启后台下载到
//! [`model_dir`]，本段只负责"读本机已经备好的那一份"。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once, OnceLock};

use pometodo_core::semantic::{
    field_match_of, RelevanceParams, SemanticOutcome, FIELD_MATCH_LIMIT, SEMANTIC_DIM,
};
use tokenizers::Tokenizer;

/// 标定用的模型标识，与 `pometodo_core::semantic::SEMANTIC_MODEL_ID` 是同一件事的两半：
/// 数据层拿它做整表作废判据，这里拿它做目录名，两边不能各写一套。
pub use pometodo_core::semantic::SEMANTIC_MODEL_ID as MODEL_ID;

/// 单条输入的最大 token 数：与 HuggingFace `tokenizer_config.json` 的 `model_max_length` 一致。
/// 标定环境（transformers.js）默认开了 `truncation: true`，这边不开就会在长备注上直接报错。
const MAX_TOKENS: usize = 512;

/// 推理线程数：与标定/rust  spike 实测口径一致（2 核机器上给 UI 留一半）。
const INTRA_THREADS: usize = 2;

/// 一次模型加载 + 首条向量化的实测耗时快照，供状态命令与日志使用。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticLoadReport {
    pub model_dir: String,
    pub dim: usize,
    pub load_ms: u128,
}

pub struct SemanticEngine {
    session: ort::session::Session,
    tokenizer: Tokenizer,
    report: SemanticLoadReport,
}

/// 模型目录解析顺序：
/// 1. `POMETODO_SEMANTIC_HOME`（离线对分测试与开发侧就这么指）；
/// 2. `<应用本地数据目录>/models/semantic`（首启后台下载就落在这里，见 [`crate::semantic_assets`]）。
/// 目录里需要三件套：`model.onnx`、`tokenizer.json`，以及可选的 `onnxruntime.dll`
/// （没有就退回程序目录那一份，见 [`ensure_ort`]）。
pub fn resolve_home(app_data: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("POMETODO_SEMANTIC_HOME") {
        let dir = PathBuf::from(dir);
        return complete_home(&dir).then_some(dir);
    }
    let dir = model_dir(app_data?);
    complete_home(&dir).then_some(dir)
}

/// 首启下载的落点，也是 [`resolve_home`] 的第二顺位——同一个口径，别在别处再拼一遍。
pub fn model_dir(app_data: &Path) -> PathBuf {
    app_data.join("models").join("semantic")
}

fn complete_home(dir: &Path) -> bool {
    dir.join(ONNX_FILE).is_file() && dir.join(TOKENIZER_FILE).is_file()
}

/// 三件套的文件名：下载侧（`semantic_assets`）与推理侧共用这一份，避免两边各写一套字符串。
pub(crate) const ONNX_FILE: &str = "model.onnx";
pub(crate) const TOKENIZER_FILE: &str = "tokenizer.json";
pub(crate) const DYLIB_FILE: &str = "onnxruntime.dll";

/// `load-dynamic` 要求在建会话之前把 dll 定位好并 `commit()`，且全进程只做一次。
/// 传了目录就把该目录下的 `onnxruntime.dll` 按绝对路径加载，避免误吃到别的软件放进 PATH 的那份。
static ORT_INIT: Once = Once::new();

/// 能用来 commit 的那份 dll：模型目录里那份优先（它是与标定环境同版本的 onnxruntime 1.30.0，
/// 版本换了 int8 核的数值结果就不同，见 `tests/semantic_parity.rs` 的说明），
/// 其次才是与主程序放在一起的那份（开发侧与自带 dll 的分发方式，位置固定不会事后变化）。
/// 两处都没有 → `None`，此时**绝不允许 commit**。
fn ort_dylib(home: Option<&Path>) -> Option<PathBuf> {
    home.map(|dir| dir.join(DYLIB_FILE))
        .filter(|path| path.is_file())
        .or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(|dir| dir.join(DYLIB_FILE)))
                .filter(|path| path.is_file())
        })
}

/// `ORT_INIT` 这一次性闸是否已经被消耗（只给测试钉行为用，不参与任何判定）。
pub fn ort_gate_committed() -> bool {
    ORT_INIT.is_completed()
}

/// 建会话之前把 onnxruntime 定位好。
///
/// 这里有一条必须守住的顺序（2026-09-26 补首启下载时确认的坑）：`ort` 侧的
/// `G_ORT_LIB`／`G_ENV_OPTIONS` 与我们这个 `ORT_INIT` 都是**进程级一次性**，谁先 commit 谁定终身。
/// 旧写法在拿不到 dll 时走 `ort::init().commit()`——那份 builder 没设任何选项（等于空 commit），
/// 却把一次性闸白白消耗掉：等 dll 之后才落进模型目录就再也读不到了，
/// 表现为「下载成功了但重启前一直没生效」，而且首次那下还会在 `setup_api` 里 `expect` 直接 panic。
/// 所以改成：**只有真的拿到一份 dll 时才 commit**，拿不到就返回可重试的错误，一次性闸留着。
fn ensure_ort(home: Option<&Path>) -> Result<(), String> {
    let Some(dylib) = ort_dylib(home) else {
        return Err("本机还没有就绪的语义运行库，稍后会自动重试".into());
    };
    let mut error = None;
    ORT_INIT.call_once(|| {
        if let Err(error_text) = ort::init_from(&dylib)
            .map_err(|e| format!("加载 onnxruntime.dll 失败：{e}"))
            .and_then(|builder| {
                builder.commit();
                Ok(())
            })
        {
            error = Some(error_text);
        }
    });
    match error {
        Some(text) => Err(text),
        None => Ok(()),
    }
}

impl SemanticEngine {
    /// 加载模型。必须跑在 `spawn_blocking` 里：commit 一份 int8 会话是几十到几百毫秒的活。
    pub fn open(home: &Path) -> Result<Self, String> {
        ensure_ort(Some(home))?;
        let started = std::time::Instant::now();
        let mut tokenizer = Tokenizer::from_file(home.join(TOKENIZER_FILE))
            .map_err(|error| format!("读取分词文件失败：{error}"))?;
        tokenizer
            .with_truncation(Some(tokenizers::utils::truncation::TruncationParams {
                max_length: MAX_TOKENS,
                ..Default::default()
            }))
            .map_err(|error| format!("设置分词截断失败：{error}"))?;
        let session = ort::session::Session::builder()
            .map_err(|error| format!("初始化推理会话失败：{error}"))?
            .with_intra_threads(INTRA_THREADS)
            .map_err(|error| format!("设置推理线程数失败：{error}"))?
            .commit_from_file(home.join(ONNX_FILE))
            .map_err(|error| format!("加载语义模型失败：{error}"))?;
        let mut engine = Self {
            session,
            tokenizer,
            report: SemanticLoadReport {
                model_dir: home.display().to_string(),
                dim: 0,
                load_ms: 0,
            },
        };
        // 自检：拿一句最短的中文探针跑一遍，维度不对就是模型放错了，绝不能带病往下算——
        // 维度错了边表里会存进一批长度对不上的 BLOB，检索时逐条被跳过，表现为「永远搜不到」。
        let probe = engine
            .embed("待办")
            .map_err(|error| format!("模型自检失败：{error}"))?;
        if probe.len() != SEMANTIC_DIM {
            return Err(format!(
                "语义模型维度不符：期望 {SEMANTIC_DIM}，实际 {}",
                probe.len()
            ));
        }
        engine.report.dim = probe.len();
        engine.report.load_ms = started.elapsed().as_millis();
        Ok(engine)
    }

    pub fn load_report(&self) -> &SemanticLoadReport {
        &self.report
    }

    /// 单条文本 → L2 归一化后的向量。mean 池化 + 归一化，逐步对齐标定环境。
    pub fn embed(&mut self, text: &str) -> Result<Vec<f32>, String> {
        let encoding = self
            .tokenizer
            .encode(text, true)
            .map_err(|error| format!("分词失败：{error}"))?;
        let ids: Vec<i64> = encoding.get_ids().iter().map(|&id| id as i64).collect();
        let type_ids: Vec<i64> = encoding
            .get_type_ids()
            .iter()
            .map(|&value| value as i64)
            .collect();
        let attention: Vec<i64> = encoding
            .get_attention_mask()
            .iter()
            .map(|&value| value as i64)
            .collect();
        let length = ids.len();
        if length == 0 {
            return Err("空文本无法向量化".into());
        }
        // token_type_ids：bge 的 tokenizer.json 里 segment 全是 0，缺字段时补零即可。
        let type_ids = if type_ids.len() == length {
            type_ids
        } else {
            vec![0i64; length]
        };
        let shape = [1usize, length];
        let outputs = self
            .session
            .run(ort::inputs! {
                "input_ids" => ort::value::Tensor::from_array((shape, ids))
                    .map_err(|error| format!("构造输入失败：{error}"))?,
                "token_type_ids" => ort::value::Tensor::from_array((shape, type_ids))
                    .map_err(|error| format!("构造输入失败：{error}"))?,
                "attention_mask" => ort::value::Tensor::from_array((shape, attention.clone()))
                    .map_err(|error| format!("构造输入失败：{error}"))?,
            })
            .map_err(|error| format!("推理失败：{error}"))?;
        let (hidden_shape, hidden) = outputs["last_hidden_state"]
            .try_extract_tensor::<f32>()
            .map_err(|error| format!("读取输出失败：{error}"))?;
        if hidden_shape.len() != 3 {
            return Err("模型输出不是 [batch, seq, hidden] 三维".into());
        }
        let seq = hidden_shape[1] as usize;
        let hidden_size = hidden_shape[2] as usize;
        if seq != length || hidden.len() < seq * hidden_size {
            return Err("模型输出的序列长度与输入不符".into());
        }
        // mean 池化：只把 attention==1 的位置累加（padding 一律不算）。
        // 累加走 f64 再落 f32——标定环境 `mean_pooling` 的 JS 累加量是 f64，
        // 这边用 f32 累加会在长句上先分出 1e-6 量级的差，对分时就说不清是谁的锅。
        let mut summed = vec![0f64; hidden_size];
        let mut counted = 0f64;
        for position in 0..seq {
            if attention.get(position).copied().unwrap_or(1) == 0 {
                continue;
            }
            counted += 1.0;
            let row = position * hidden_size;
            for (accumulator, value) in summed.iter_mut().zip(hidden[row..row + hidden_size].iter())
            {
                *accumulator += f64::from(*value);
            }
        }
        if counted == 0.0 {
            return Err("全 padding 的输入无法向量化".into());
        }
        // L2 归一化：点积即余弦。漏掉这一步分数会 >1 且一声不响。
        let norm = summed.iter().map(|value| value * value).sum::<f64>().sqrt();
        if !norm.is_finite() || norm == 0.0 {
            return Err("向量归一化失败，模型输出异常".into());
        }
        Ok(summed.iter().map(|value| (value / norm) as f32).collect())
    }

    /// 批量向量化：逐条跑（batch 维固定 1）。
    /// 不做真正的动态 batch——那需要 padding + mask，而标定环境是逐条算的，
    /// 一旦引入 padding 就对不上分；本段的数据量（几百条）逐条已经够快。
    pub fn embed_many(&mut self, texts: &[&str]) -> Result<Vec<Vec<f32>>, String> {
        texts.iter().map(|text| self.embed(text)).collect()
    }
}

/// 进程内的引擎单例。`ort::session::Session` 是 `Send` 但非 `Sync`，所以整块包在 Mutex 里；
/// 同一时刻只有一个推理在跑，几百条向量在后台串行完成，不影响界面。
static ENGINE: OnceLock<Mutex<Option<SemanticEngine>>> = OnceLock::new();

fn engine_slot() -> &'static Mutex<Option<SemanticEngine>> {
    ENGINE.get_or_init(|| Mutex::new(None))
}

fn with_engine<T>(
    home: &Path,
    operation: impl FnOnce(&mut SemanticEngine) -> Result<T, String>,
) -> Result<T, String> {
    // 锁中毒也照常取用：`ort` 在 dll 缺失时会在自己的 `setup_api` 里 `expect` 直接 panic，
    // 那个 panic 会把这把锁一起弄毒。锁里只有一个 `Option<SemanticEngine>`，
    // 而引擎只在 `open` 返回 Ok 之后才被放进去（中毒时它仍是 None，没有半途状态），
    // 所以取内层值不会破坏任何不变量——不这样兜的话，一次 panic 就让「按意思找」到重启前全废。
    let mut guard = engine_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.is_none() {
        *guard = Some(SemanticEngine::open(home)?);
    }
    let engine = guard
        .as_mut()
        .ok_or_else(|| "语义索引未就绪，请重启软件".to_string())?;
    operation(engine)
}

/// 引擎是否已经加载过（加载之后不会再读盘，也就不会再触发一次几十毫秒的抖动）。
pub fn engine_loaded() -> bool {
    engine_slot()
        .lock()
        .map(|guard| guard.is_some())
        .unwrap_or(false)
}

/// 「接管搜索框」的一体入口：**必须**在 `spawn_blocking` 里调用（`with_repo`/`with_storage` 已是）。
/// 返回的两组结果在类型上就是分开的，界面才不会把「确定的字段匹配」当成「猜的」去挂角标。
/// `candidates` 是搜索范围（作者定的 B 口径＝全部未删除待办、跨状态视图）；`None` 表示不限。
///
/// 判定本身全在数据层那一处（`crates/todo-core/src/semantic.rs` 的 [`rank_by_similarity`] 与
/// [`field_match_of`]），这里只做「先问字段、再补向量、然后按余弦排序」的编排：
/// - **腿 1 命中且真的取到条目时一次推理都不做**：分类／状态是等值判断，不需要模型，
///   而且让模型参与就会把那几条也变成"带分数的猜测"。索引因此会等到第一句非字段查询才补算，
///   这不是缺陷——补算是幂等的自愈（见 `semantic_pending`）。
/// - 字段词表认出来了但库里一条都没有（例如那个分类刚被清空）时**继续往下问**：
///   字段空手不等于这句话没意义，直接闭嘴会把本来能按意思找到的东西砍掉。
/// - 语义这一路**只把像的往前排**（原始余弦降序取前 `SEMANTIC_GUESS_LIMIT` 条），
///   不再判断「库里到底有没有」；2026-09-26 那批实测说明这类闸门在几千条的库里必被水位顶穿。
pub fn index_and_search(
    repo: &mut pometodo_core::store::TodoRepository,
    home: &Path,
    query: &str,
    candidates: Option<&HashSet<String>>,
) -> Result<SemanticOutcome, String> {
    let category_values = repo.semantic_category_values()?;
    if let Some(matched) = field_match_of(query, &category_values) {
        let field_hits = repo.semantic_field_hits(&matched, candidates, FIELD_MATCH_LIMIT)?;
        if !field_hits.is_empty() {
            return Ok(SemanticOutcome {
                field_hits,
                guesses: Vec::new(),
            });
        }
    }
    // 先补算文案变了的行，否则新增／改过的待办永远进不了候选。
    let plan = repo.semantic_reconcile_plan()?;
    if !plan.is_empty() {
        for item in &plan {
            let vector = with_engine(home, |engine| engine.embed(&item.text))?;
            repo.semantic_save_vector(&item.task_id, &item.text_hash, &vector)?;
        }
    }
    let query_vector = with_engine(home, |engine| engine.embed(query))?;
    let guesses = repo.semantic_guesses(&query_vector, candidates, &RelevanceParams::default())?;
    Ok(SemanticOutcome {
        field_hits: Vec::new(),
        guesses,
    })
}

/// 本段实际用到推理的入口只有这里，所以先只注册这一条命令；
/// 前端接线（搜索框、开关、灰字提示）在第二段，本段不调用它。
#[tauri::command]
pub async fn pometodo_semantic_search(
    app: tauri::AppHandle,
    query: String,
) -> Result<SemanticOutcome, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(SemanticOutcome::default());
    }
    crate::commands::with_storage(app, move |storage| {
        let Some(home) = resolve_home(Some(storage.profile_directory.as_path())) else {
            // 本机还没有模型文件：明确报出来，不静默返回空结果（空结果与"没有模型"是两回事）。
            return Err("本机还没有就绪的语义模型，暂时只能按关键字查找".into());
        };
        // 搜索范围＝全部未删除待办、跨状态视图：这里显式取一次 id 集合，
        // 而不是悄悄搜全表——第二段的界面口径要靠它对齐。
        let candidates: HashSet<String> = storage
            .repo
            .list_all()
            .unwrap_or_default()
            .iter()
            .map(|task| task.id.clone())
            .collect();
        index_and_search(&mut storage.repo, &home, &query, Some(&candidates))
    })
    .await
}

/// 状态查询：模型在不在、边表有多少条向量、待补算多少条，外加**首启下载的进度与失败原因**。
/// 原有字段的名称与含义一律不动（前端 `semanticServices.ts`／`searchGuess.ts` 已经在读它们），
/// 下载状态是往这里**新增**两个字段，而不是另开一条查询。
#[tauri::command]
pub async fn pometodo_semantic_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    crate::commands::with_storage(app, move |storage| {
        let home = resolve_home(Some(storage.profile_directory.as_path()));
        let stats = storage.repo.semantic_stats()?;
        let preparing = crate::semantic_assets::report(Some(storage.profile_directory.as_path()));
        Ok(serde_json::json!({
            "modelReady": home.is_some(),
            "modelDir": home.map(|dir| dir.display().to_string()),
            "engineLoaded": engine_loaded(),
            "modelId": MODEL_ID,
            "dim": SEMANTIC_DIM,
            "liveTasks": stats.live_tasks,
            "usableVectors": stats.usable_vectors,
            "pending": stats.pending,
            "rows": stats.rows,
            // 新增：`none`／`preparing`／`ready`／`failed`，以及失败那一次带回来的原因。
            "prepareState": preparing.prepare_state,
            "prepareReason": preparing.prepare_reason,
        }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一个「模型两件齐、dll 还没到」的目录：正是下载进行中最容易踩到的一次性闸。
    fn home_without_dylib(dir: &Path) -> PathBuf {
        let home = model_dir(dir);
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(ONNX_FILE), b"model").unwrap();
        std::fs::write(home.join(TOKENIZER_FILE), b"{}").unwrap();
        home
    }

    /// 钉死那次一次性 commit 的取用条件（补首启下载时确认的坑，见 [`ensure_ort`] 那条评论）：
    /// 拿不到 dll 时**绝不能**把 `ORT_INIT` 消耗掉，否则 dll 之后落到模型目录也再也读不到，
    /// 表现就是「下载成功了但重启前一直没生效」——而且旧写法还会在 `ort` 的 `setup_api` 里直接 panic。
    #[test]
    fn a_missing_dylib_defers_the_one_shot_ort_commit() {
        if ort_dylib(None).is_some() {
            eprintln!("SKIP：与测试程序同目录有 onnxruntime.dll，这台机器测不了「哪儿都没有」那一路");
            return;
        }
        let folder = tempfile::tempdir().unwrap();
        let home = home_without_dylib(folder.path());
        // 目录看起来是「齐了」（`resolve_home` 认它），但 dll 不在。
        assert_eq!(resolve_home(Some(folder.path())).as_deref(), Some(home.as_path()));
        assert!(!ort_gate_committed(), "测试开始前三方初始化就被消耗了");
        for attempt in [None, Some(home.as_path())] {
            let error = ensure_ort(attempt).expect_err("拿不到 dll 却报告成功");
            assert!(error.contains("语义运行库"), "原因没说清：{error}");
        }
        // 推理入口也只能报同一句可重试的错，不能去碰 `ort` 的全局初始化。
        let open_error = match SemanticEngine::open(&home) {
            Ok(_) => panic!("没有 dll 也打开了引擎"),
            Err(error) => error,
        };
        assert!(open_error.contains("语义运行库"), "打开失败的原因不对：{open_error}");
        assert!(
            !ort_gate_committed(),
            "拿不到 dll 的这几次调用把一次性 commit 消耗掉了：dll 之后到了也再也读不到"
        );
    }

    /// 模型目录里那份 dll 优先于程序目录那份：版本口径由下载侧固定（对分测试依赖同一版 ORT）。
    #[test]
    fn the_dylib_beside_the_model_wins_over_the_program_directory_one() {
        let folder = tempfile::tempdir().unwrap();
        let home = home_without_dylib(folder.path());
        std::fs::write(home.join(DYLIB_FILE), b"not a real dll, only the choice matters").unwrap();
        assert_eq!(ort_dylib(Some(home.as_path())).as_deref(), Some(home.join(DYLIB_FILE).as_path()));
        // 同名文件拿不到时（目录里没有）才会退到程序目录那一份。
        std::fs::remove_file(home.join(DYLIB_FILE)).unwrap();
        assert_eq!(ort_dylib(Some(home.as_path())), ort_dylib(None));
    }

    /// 下载的落点与推理读的落点必须是同一个目录，否则下完了也读不到。
    #[test]
    fn the_download_lands_exactly_where_home_is_resolved_from() {
        let folder = tempfile::tempdir().unwrap();
        assert_eq!(model_dir(folder.path()), folder.path().join("models").join("semantic"));
        assert_eq!(resolve_home(Some(folder.path())), None);
        std::fs::create_dir_all(model_dir(folder.path())).unwrap();
        // 只下一半（缺 tokenizer）时仍然算「没有模型」：不会拿半套去建会话。
        std::fs::write(model_dir(folder.path()).join(ONNX_FILE), b"model").unwrap();
        assert_eq!(resolve_home(Some(folder.path())), None);
        std::fs::write(model_dir(folder.path()).join(TOKENIZER_FILE), b"{}").unwrap();
        assert_eq!(
            resolve_home(Some(folder.path())),
            Some(model_dir(folder.path()))
        );
    }
}
