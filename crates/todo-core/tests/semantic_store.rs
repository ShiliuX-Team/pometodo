//! 「猜你想找」语义向量边表的数据层验收：只用内存库／临时目录与虚构任务，不接触真实资料。
//!
//! 这里盯住三件在后续批次最容易被人顺手弄坏的事：
//! ① `todo_tasks` 一列都没加（向量全在边表）；
//! ② `store.rs` 的整表重建式迁移不会把边表一起干掉；
//! ③ 只有**文案**变了才重算，改状态／改期／加急都不触发。

use pometodo_core::models::{TodoDraft, TodoStatus};
use pometodo_core::semantic::{
    field_match_of, rank_by_similarity, semantic_text, semantic_text_hash, FieldMatch,
    RelevanceParams, ScoredItem, SemanticHit, FIELD_MATCH_LIMIT, SEMANTIC_DIM,
    SEMANTIC_GUESS_LIMIT, SEMANTIC_MODEL_ID, SEMANTIC_SCHEMA_SQL,
};
use pometodo_core::store::TodoRepository;
use rusqlite::{params, Connection};
use std::collections::HashSet;

const CUSTOMER: &str = "虚构客户";
const NOTE: &str = "虚构备注";

fn draft(title: &str) -> TodoDraft {
    TodoDraft {
        repeat: None,
        steps: None,
        completed_step_id: None,
        category: String::new(),
        customer_name: CUSTOMER.into(),
        title: title.into(),
        note: NOTE.into(),
        received_at: "2026-09-26T09:00:00+08:00".into(),
        start_at: None,
        due_at: Some("2026-09-28T09:00:00+08:00".into()),
        reminder_at: None,
        attachment_paths: vec![],
    }
}

/// 第 `axis` 个基向量：点积就是取第 axis 维，方便把排序结果钉死。
fn basis(axis: usize) -> Vec<f32> {
    let mut v = vec![0f32; SEMANTIC_DIM];
    v[axis] = 1.0;
    v
}

fn seed(repo: &mut TodoRepository, titles: &[&str]) -> Vec<String> {
    titles
        .iter()
        .map(|title| repo.create(draft(title)).unwrap().id)
        .collect()
}

fn write_vector(repo: &mut TodoRepository, task_id: &str, axis: usize) {
    // 指纹一律按**当前**任务内容算，免得测试自己造出「文案没变但指纹不对」的假阳性。
    let task = repo
        .list_all()
        .unwrap()
        .into_iter()
        .find(|item| item.id == task_id)
        .expect("task exists");
    let hash = semantic_text_hash(&task.customer_name, &task.title, &task.note);
    repo.semantic_save_vector(task_id, &hash, &basis(axis))
        .unwrap();
}

fn task_columns(db: &std::path::Path) -> Vec<String> {
    let conn = Connection::open(db).unwrap();
    let mut stmt = conn
        .prepare("SELECT name FROM pragma_table_info('todo_tasks') ORDER BY cid")
        .unwrap();
    stmt.query_map([], |row| row.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
}

#[test]
fn vectors_live_in_a_side_table_without_vector_columns_in_tasks() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("side-table.sqlite");
    {
        let mut repo = TodoRepository::open(&db).unwrap();
        let ids = seed(&mut repo, &["第一条"]);
        write_vector(&mut repo, &ids[0], 0);
        let stats = repo.semantic_stats().unwrap();
        assert_eq!(
            (
                stats.live_tasks,
                stats.usable_vectors,
                stats.pending,
                stats.rows
            ),
            (1, 1, 0, 1)
        );
    }
    // 步骤v9与重复v13增加业务列；语义向量仍只能存独立边表。
    assert_eq!(
        task_columns(&db),
        vec![
            "id",
            "customer_name",
            "title",
            "note",
            "status",
            "received_at",
            "due_at",
            "urgent_at",
            "completed_at",
            "attachment_paths",
            "created_at",
            "updated_at",
            "deleted_at",
            "version",
            "archived_at",
            "reminder_at",
            "reminder_revision",
            "category",
            "start_at",
            "waiting_at",
            "steps",
            "step_completion",
            "steps_known",
            "repeat",
            "repeat_completion",
            "repeat_source_id",
            "repeat_known",
            "workflow",
        ],
        "todo_tasks 的列被动过：语义向量只准存独立边表"
    );
    let conn = Connection::open(&db).unwrap();
    let edge_columns: Vec<String> = conn
        .prepare("SELECT name FROM pragma_table_info('todo_semantic_vectors') ORDER BY cid")
        .unwrap()
        .query_map([], |row| row.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(
        edge_columns,
        vec![
            "task_id",
            "model_id",
            "text_hash",
            "dim",
            "vector",
            "updated_at"
        ]
    );
    // 边表与任务表的关系是外键 + ON DELETE CASCADE，所以删任务不会留下无主向量。
    let fk_sql: String = conn
        .prepare("SELECT sql FROM sqlite_master WHERE name = 'todo_semantic_vectors'")
        .unwrap()
        .query_row([], |row| row.get(0))
        .unwrap();
    assert!(fk_sql.contains("FOREIGN KEY(task_id) REFERENCES todo_tasks(id) ON DELETE CASCADE"));
}

#[test]
fn only_text_changes_recompute_and_dates_never_do() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let ids = seed(&mut repo, &["写季度复盘", "约牙科复诊"]);
    write_vector(&mut repo, &ids[0], 0);
    write_vector(&mut repo, &ids[1], 1);
    assert!(repo.semantic_pending().unwrap().is_empty());

    // 改状态、加急、待回复：都不算文案变化，一条都不该重算。
    repo.set_status(&ids[0], TodoStatus::Completed).unwrap();
    repo.set_urgent(&ids[1], true).unwrap();
    repo.set_waiting(&ids[1], true).unwrap();
    assert!(repo.semantic_pending().unwrap().is_empty());

    // 改备注：只有这一条要重算，且带回去的文本与指纹都是新的。
    let mut changed = draft("约牙科复诊");
    changed.note = "备注换了个说法".into();
    let updated = repo.update(&ids[1], changed).unwrap();
    let pending = repo.semantic_pending().unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].task_id, ids[1]);
    assert_eq!(
        pending[0].text,
        semantic_text("虚构客户", "约牙科复诊", "备注换了个说法")
    );
    assert_eq!(
        pending[0].text_hash,
        semantic_text_hash(&updated.customer_name, &updated.title, &updated.note)
    );
    // 补算之后回到「没有待补项」，不会反复重算。
    write_vector(&mut repo, &ids[1], 7);
    assert!(repo.semantic_pending().unwrap().is_empty());
}

#[test]
fn top_k_orders_by_score_and_honours_the_candidate_set() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let ids = seed(&mut repo, &["甲", "乙", "丙"]);
    write_vector(&mut repo, &ids[0], 0);
    write_vector(&mut repo, &ids[1], 1);
    write_vector(&mut repo, &ids[2], 2);

    let mut query = vec![0f32; SEMANTIC_DIM];
    query[2] = 0.9;
    query[0] = 0.4;
    query[1] = 0.3;
    let hits = repo.semantic_search(&query, None, 2).unwrap();
    assert_eq!(
        hits.iter()
            .map(|hit| hit.task_id.as_str())
            .collect::<Vec<_>>(),
        vec![ids[2].as_str(), ids[0].as_str()]
    );
    assert!((hits[0].score - 0.9).abs() < 1e-6);

    // 候选集合限制（前端接线那段用它把结果收在「全部未删除待办、跨状态视图」）：只留乙。
    let only_b: HashSet<String> = [ids[1].clone()].into_iter().collect();
    let hits = repo.semantic_search(&query, Some(&only_b), 5).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].task_id, ids[1]);
    // 空集合与 limit 0 返回空，维度不符要报错而不是静默出结果。
    assert!(repo
        .semantic_search(&query, Some(&HashSet::new()), 5)
        .unwrap()
        .is_empty());
    assert!(repo.semantic_search(&query, None, 0).unwrap().is_empty());
    assert!(repo.semantic_search(&query[..10], None, 3).is_err());

    // 软删除的任务不再出现在结果里，边表由 prune 清掉无主行。
    repo.delete(&ids[2]).unwrap();
    let hits = repo.semantic_search(&query, None, 5).unwrap();
    assert!(!hits.iter().any(|hit| hit.task_id == ids[2]));
    assert_eq!(repo.semantic_prune_orphans().unwrap(), 1);
    assert_eq!(repo.semantic_stats().unwrap().rows, 2);
}

/// 库内向量取基向量时，点积就是查询向量对应那一维——用它把分数钉成想要的数。
fn query_with(scores: &[(usize, f32)]) -> Vec<f32> {
    let mut query = vec![0f32; SEMANTIC_DIM];
    for (axis, score) in scores {
        query[*axis] = *score;
    }
    query
}

fn hit(task_id: &str, score: f64) -> SemanticHit {
    SemanticHit {
        task_id: task_id.into(),
        score,
    }
}

/// 手写一条候选：只有任务 id 与**原始余弦**。
/// 语义这一路不再有任何背景分布／去偏（2026-09-26 删除式重构），所以这里也就没什么可假造的。
fn item(task_id: &str, score: f64) -> ScoredItem {
    ScoredItem {
        task_id: task_id.into(),
        score,
    }
}

fn ids_of(hits: &[SemanticHit]) -> Vec<&str> {
    hits.iter()
        .map(|hit| hit.task_id.as_str())
        .collect::<Vec<_>>()
}

#[test]
fn rank_by_similarity_returns_the_top_three_by_raw_cosine_and_judges_nothing() {
    // 2026-09-26 的删除式重构：语义这一路只把像的往前排，「清单里到底有没有」交给
    // 字面命中与腿 1 的字段命中这两件确定的事。下面两组数字正是被删掉的那两条闸门当年
    // 各自负责的那两类分布，现在一律照原始余弦给前三：
    //   · 「绝对分不高、但在全库里最突出」（旧开口闸门为它而存在）；
    //   · 「全库都压在 0.5x、看着像瞎配」（旧闸门会让整条查询闭嘴）。
    let weak_but_relative = [
        item("真命中", 0.50),
        item("路人甲", 0.30),
        item("路人乙", 0.28),
    ];
    assert_eq!(
        ids_of(&rank_by_similarity(
            &weak_but_relative,
            &RelevanceParams::default()
        )),
        vec!["真命中", "路人甲", "路人乙"],
        "绝对底线也已经没有了：谁的分高谁在前，剩下的照样给，不按任何阈值筛"
    );

    let all_mediocre = [
        item("长句甲", 0.58),
        item("长句乙", 0.55),
        item("长句丙", 0.52),
        item("长句丁", 0.51),
        item("长句戊", 0.50),
    ];
    assert_eq!(
        ids_of(&rank_by_similarity(
            &all_mediocre,
            &RelevanceParams::default()
        )),
        vec!["长句甲", "长句乙", "长句丙"],
        "旧闸门在这种「第一名也不比全库背景高」的分布上会整条闭嘴；新口径必须照给余弦前三。 \
         这几条本来就是猜的，由界面的措辞说清，而不是由模型宣称库里没有"
    );

    // 同分按 task_id 字典序（沿用原实现的稳定排序口径），同一输入永远给同一个结果。
    let tied = [
        item("tie-b", 0.42),
        item("tie-a", 0.42),
        item("tie-c", 0.42),
    ];
    assert_eq!(
        ids_of(&rank_by_similarity(&tied, &RelevanceParams::default())),
        vec!["tie-a", "tie-b", "tie-c"],
        "同分必须按 task_id 定序，否则前端每次拿到的顺序都会抖"
    );
    let mut reversed = tied.to_vec();
    reversed.reverse();
    assert_eq!(
        ids_of(&rank_by_similarity(&reversed, &RelevanceParams::default())),
        vec!["tie-a", "tie-b", "tie-c"],
        "输入顺序不影响结果：排序只看分数与 id"
    );
}

#[test]
fn the_budget_is_the_only_knob_and_it_truncates_the_cosine_order() {
    let items: Vec<ScoredItem> = (0..8)
        .map(|index| {
            item(
                &format!("候选{index}"),
                0.9 - f64::from(index as u32) / 40.0,
            )
        })
        .collect();
    let picked = rank_by_similarity(&items, &RelevanceParams::default());
    assert_eq!(picked.len(), SEMANTIC_GUESS_LIMIT, "最多就是那三条预算");
    assert_eq!(
        ids_of(&picked),
        vec!["候选0", "候选1", "候选2"],
        "按余弦降序取前 3，排在第四的再高也不给"
    );
    // 原始余弦原样带出来，这一层不偷偷改数字（界面根本拿不到分数，见 searchGuess.ts）。
    assert!((picked[0].score - items[0].score).abs() < 1e-12);

    // 预算是这个结构里唯一可调的一项（放大测试用它试别的条数）；空库与 limit 0 一律空手，
    // 不能因为「库里没东西」就退化成给个 top-1。
    assert_eq!(
        rank_by_similarity(&items, &RelevanceParams { limit: 5 }).len(),
        5
    );
    assert!(rank_by_similarity(&[], &RelevanceParams::default()).is_empty());
    assert!(rank_by_similarity(&items, &RelevanceParams { limit: 0 }).is_empty());
}

#[test]
fn only_the_two_budgets_are_named_constants_and_no_gate_parameter_is_left() {
    // 旧的那三条「判有无」常量（开口闸门、选条窗口、并联绝对底线）连同 47 句背景探针，
    // 在 2026-09-26 的删除式重构里一起删了：那批实测（3,916 条卡片 × 448 句 dev 查询 × 160 句负例）
    // 说明绝对线会被库规模顶穿、去偏判据的 AUC 只有 0.462。理由与「改之前先重跑那批实测」都写在
    // 数据层顶部注释里，这里不再重抄数字。
    // 留下来的只有两个预算，而且它们是全仓唯一的一份（前端那两个显示上限常量必须与之相等，
    // 那条对账在 `src/features/todo/searchGuess.test.ts`）。
    assert_eq!(SEMANTIC_GUESS_LIMIT, 3);
    assert_eq!(FIELD_MATCH_LIMIT, 6);
    assert_eq!(RelevanceParams::default().limit, SEMANTIC_GUESS_LIMIT);
    // 判据参数只剩 `limit` 一项：谁想加回一个阈值字段，这一行就会先炸（故意的）。
    assert_eq!(
        RelevanceParams::default(),
        RelevanceParams {
            limit: SEMANTIC_GUESS_LIMIT
        }
    );
    // `hit` 这个构造器仍被边表那几条测试用着，顺手钉一个形状，避免它哪天变成死代码没人发现。
    assert_eq!(hit("a", 0.62).task_id, "a");
}

#[test]
fn category_and_status_words_take_the_field_path_without_touching_the_model() {
    // 腿 1：查询本身就是分类名或状态词时，走已有的 category/status 等值筛选，不打分、不猜。
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut study = Vec::new();
    for title in [
        "看完《非暴力沟通》第三章",
        "整理读书笔记",
        "英语课作业",
        "透视表练习",
        "三门课笔记",
    ] {
        let mut current = draft(title);
        current.category = "学习".into();
        study.push(repo.create(current).unwrap().id);
    }
    let mut work = Vec::new();
    for title in ["写本周周报", "更新项目排期表", "报销九月出差"] {
        let mut current = draft(title);
        current.category = "工作".into();
        work.push(repo.create(current).unwrap().id);
    }
    let home = draft("取快递");
    let life = repo.create(home).unwrap().id;
    repo.set_status(&life, TodoStatus::Completed).unwrap();
    repo.set_status(&work[0], TodoStatus::Completed).unwrap();

    // 分类词表取自库里实际的 category 值，不是代码里另存的一份名字。
    let mut values = repo.semantic_category_values().unwrap();
    values.sort();
    assert_eq!(values, vec!["学习", "工作"]);

    for (query, expect) in [
        ("学习", "学习"),
        ("工作", "工作"),
        ("  工作  ", "工作"),
        ("上班", "工作"),
        ("公司的事", "工作"),
        ("业务", "工作"),
    ] {
        assert_eq!(
            field_match_of(query, &repo.semantic_category_values().unwrap()),
            Some(FieldMatch::Category(expect.into())),
            "「{query}」应认成分类「{expect}」"
        );
    }
    for query in [
        "学习材料",
        "关于学习的那件事",
        "报销九月出差",
        "面试",
        "",
        "   ",
        "工作生活",
    ] {
        assert_eq!(
            field_match_of(query, &repo.semantic_category_values().unwrap()),
            None,
            "「{query}」不是整句等值的字段词，必须交给腿 2/3 判意思"
        );
    }
    for (query, statuses) in [
        ("已完成", vec![TodoStatus::Completed]),
        ("做完了的", vec![TodoStatus::Completed]),
        ("正在做的", vec![TodoStatus::InProgress]),
        (
            "没做完的",
            vec![TodoStatus::Pending, TodoStatus::InProgress],
        ),
        ("待办", vec![TodoStatus::Pending, TodoStatus::InProgress]),
    ] {
        assert_eq!(
            field_match_of(query, &repo.semantic_category_values().unwrap()),
            Some(FieldMatch::Status(statuses)),
            "「{query}」应认成状态词"
        );
    }

    let matched = FieldMatch::Category("学习".into());
    let mut hits = repo
        .semantic_field_hits(&matched, None, FIELD_MATCH_LIMIT)
        .unwrap();
    hits.sort();
    let mut expect = study.clone();
    expect.sort();
    assert_eq!(hits, expect, "分类命中的就是那几条，一条不多一条不少");

    // 状态命中：已完成 = 只有已完成的那两条（学习那批全是默认 pending）。
    let done = repo
        .semantic_field_hits(
            &FieldMatch::Status(vec![TodoStatus::Completed]),
            None,
            FIELD_MATCH_LIMIT,
        )
        .unwrap();
    assert_eq!(
        done.len(),
        2,
        "「已完成」只认 status 字段，不看文案里有没有'完成'两个字"
    );
    assert!(done.contains(&life) && done.contains(&work[0]));

    // 上限、候选集合与软删除：字段路线同样不会漏口径，也绝不越界。
    for title in ["加练第六条", "加练第七条"] {
        let mut extra = draft(title);
        extra.category = "学习".into();
        repo.create(extra).unwrap();
    }
    assert_eq!(
        repo.semantic_field_hits(&matched, None, FIELD_MATCH_LIMIT)
            .unwrap()
            .len(),
        FIELD_MATCH_LIMIT,
        "字段命中最多 {FIELD_MATCH_LIMIT} 条（实测 3 条会砍掉字段全集本来能给的命中）"
    );
    let only_two: HashSet<String> = [study[0].clone(), study[1].clone()].into_iter().collect();
    assert_eq!(
        repo.semantic_field_hits(&matched, Some(&only_two), FIELD_MATCH_LIMIT)
            .unwrap()
            .len(),
        2,
        "候选集合（搜索范围＝全部未删除待办）之外的一条都不许给"
    );
    repo.delete(&study[0]).unwrap();
    assert!(
        !repo
            .semantic_field_hits(&matched, None, FIELD_MATCH_LIMIT)
            .unwrap()
            .contains(&study[0]),
        "已删除的待办不能靠字段路线冒出来"
    );
    // 词表认出来了但库里没有（分类刚被清空）：字段路线给空集，由调用方决定是否继续问模型。
    assert!(repo
        .semantic_field_hits(
            &FieldMatch::Category("不存在分类".into()),
            None,
            FIELD_MATCH_LIMIT
        )
        .unwrap()
        .is_empty());
}

#[test]
fn guesses_are_the_plain_cosine_top_three_and_agree_with_the_bare_measure() {
    // 这条钉三件容易坏的地方：
    //   ① 语义这一路给的就是**原始余弦降序的前 3 条**，与不带任何判据的量具 `semantic_search`
    //      在同一批查询上逐条一致——闸门删掉之后两条路必须完全重合，这是「不再判有无」的硬证据；
    //   ② 结果收在候选集合与「未删除」两个口径里，越界一条都不许给；
    //   ③ 查询向量维度不符要报错，而不是静默回一个空结果（空结果与「问错了」是两回事）。
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let ids = seed(&mut repo, &["甲", "乙", "丙"]);
    for (axis, id) in ids.iter().enumerate() {
        write_vector(&mut repo, id, axis);
    }
    let query = query_with(&[(0, 0.62), (1, 0.30), (2, 0.10)]);
    let guesses = repo
        .semantic_guesses(&query, None, &RelevanceParams::default())
        .unwrap();
    assert_eq!(
        ids_of(&guesses),
        vec![ids[0].as_str(), ids[1].as_str(), ids[2].as_str()],
        "按余弦降序（0.62 > 0.30 > 0.10）就是甲、乙、丙这个顺序"
    );
    assert_eq!(
        guesses,
        repo.semantic_search(&query, None, SEMANTIC_GUESS_LIMIT)
            .unwrap(),
        "两条路必须给出完全相同的结果：语义这一路已经没有任何判「有无」的东西了"
    );

    // 分数再低也照样给满那三条预算——旧的那道开口闸门在这里会让整条查询闭嘴，新口径不会。
    let weak = query_with(&[(0, 0.04), (1, 0.03), (2, 0.02)]);
    assert_eq!(
        repo.semantic_guesses(&weak, None, &RelevanceParams::default())
            .unwrap()
            .len(),
        SEMANTIC_GUESS_LIMIT,
        "「到底有没有」不由模型说：全库都很弱也照样把前三交出去，由界面说这几条是猜的"
    );

    // 候选集合（搜索范围＝全部未删除待办、跨状态视图）之外的一条都不许给。
    let only_two: HashSet<String> = [ids[1].clone(), ids[2].clone()].into_iter().collect();
    assert_eq!(
        ids_of(
            &repo
                .semantic_guesses(&query, Some(&only_two), &RelevanceParams::default())
                .unwrap()
        ),
        vec![ids[1].as_str(), ids[2].as_str()]
    );
    // 软删除的任务不出现（与 semantic_search 同一口径）。
    repo.delete(&ids[0]).unwrap();
    assert_eq!(
        ids_of(
            &repo
                .semantic_guesses(&query, None, &RelevanceParams::default())
                .unwrap()
        ),
        vec![ids[1].as_str(), ids[2].as_str()]
    );
    // 空候选集合给空；维度不符报错，不许静默降级成"只看绝对分"那种旧行为（那条路已经整条删掉了）。
    assert!(repo
        .semantic_guesses(&query, Some(&HashSet::new()), &RelevanceParams::default())
        .unwrap()
        .is_empty());
    assert!(repo
        .semantic_guesses(&query[..10], None, &RelevanceParams::default())
        .is_err());
    // 预算能调，而且只有这一项可调。
    assert_eq!(
        repo.semantic_guesses(&query, None, &RelevanceParams { limit: 1 })
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn a_stale_model_id_voids_the_side_table_and_rebuilds_everything() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("stale-model.sqlite");
    {
        let mut repo = TodoRepository::open(&db).unwrap();
        let ids = seed(&mut repo, &["甲", "乙"]);
        write_vector(&mut repo, &ids[0], 0);
        write_vector(&mut repo, &ids[1], 1);
        assert!(repo.semantic_pending().unwrap().is_empty());
    }
    // 模拟「换了模型但库里还是老向量」：第二个连接把 model_id 改成别的口径标识。
    {
        let conn = Connection::open(&db).unwrap();
        conn.execute(
            "UPDATE todo_semantic_vectors SET model_id = 'another-model-v0'",
            [],
        )
        .unwrap();
    }
    let mut repo = TodoRepository::open(&db).unwrap();
    // 老向量一律不能再用：reconcile 第一步整表作废，然后全部回到待补算。
    let pending = repo.semantic_reconcile_plan().unwrap();
    assert_eq!(pending.len(), 2);
    assert_eq!(repo.semantic_stats().unwrap().rows, 0);
    assert!(repo.semantic_search(&basis(0), None, 5).unwrap().is_empty());
    assert!(!repo.semantic_reset_stale_model().unwrap());
    write_vector(&mut repo, &pending[0].task_id, 0);
    write_vector(&mut repo, &pending[1].task_id, 1);
    assert!(repo.semantic_pending().unwrap().is_empty());
}

#[test]
fn vectors_self_heal_after_the_backup_restore_cascade_wipe() {
    // 备份整表替换的真实形状：`replace_backup_records` 先 `DELETE FROM todo_tasks`
    // （此时 PRAGMA foreign_keys 已是 ON），CASCADE 会把边表一起清空，再把同样的任务写回来。
    // 向量是派生数据，reconcile 必须能全量补回来，不能要用户做任何事。
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let ids = seed(&mut repo, &["甲", "乙"]);
    write_vector(&mut repo, &ids[0], 0);
    write_vector(&mut repo, &ids[1], 1);
    assert_eq!(repo.semantic_stats().unwrap().usable_vectors, 2);

    let records = repo.backup_records().unwrap();
    repo.replace_backup_records(&records, &std::collections::BTreeMap::new())
        .unwrap();
    assert_eq!(repo.list().unwrap().len(), 2, "任务本身必须原样活着");
    assert_eq!(
        repo.semantic_stats().unwrap().rows,
        0,
        "这一步确实被 CASCADE 清掉了：所以必须有自愈路径"
    );
    let plan = repo.semantic_reconcile_plan().unwrap();
    assert_eq!(plan.len(), 2);
    for item in &plan {
        let title = if item.task_id == ids[0] { "甲" } else { "乙" };
        let axis = usize::from(title == "乙");
        repo.semantic_save_vector(&item.task_id, &item.text_hash, &basis(axis))
            .unwrap();
    }
    assert!(repo.semantic_pending().unwrap().is_empty());
    assert_eq!(
        repo.semantic_search(&basis(1), None, 1).unwrap()[0].task_id,
        ids[1]
    );
}

#[test]
fn semantic_vectors_survive_the_rebuild_style_migration() {
    // 手工造一个 user_version = 1 的老库，并且**提前**把边表建好、塞一行向量，
    // 然后走真实的 TodoRepository::open()：v2 那步「建新表 → INSERT SELECT → DROP 旧表 → RENAME」
    // 会当着边表的面 DROP 掉它的外键父表。边表与那行向量必须原样活着。
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("legacy-with-vectors.sqlite");
    let task_id = "legacy-task-1".to_string();
    let vector = basis(3);
    let hash = semantic_text_hash("旧数据客户", "旧库任务", "保留备注");
    {
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE todo_tasks (
                id TEXT PRIMARY KEY,
                customer_name TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL CHECK(length(trim(title)) > 0),
                note TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL CHECK(status IN ('pending','in_progress','completed')),
                received_at TEXT NOT NULL, due_at TEXT, urgent_at TEXT, completed_at TEXT,
                attachment_paths TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE app_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO todo_tasks(id, customer_name, title, note, status, received_at, due_at,
                urgent_at, completed_at, attachment_paths, created_at, updated_at, deleted_at, version)
            VALUES ('legacy-task-1', '旧数据客户', '旧库任务', '保留备注', 'in_progress',
                '2026-09-01T08:00:00Z', NULL, NULL, NULL, '[]', '2026-09-01T08:00:00Z',
                '2026-09-02T08:00:00Z', NULL, 1);",
        )
        .unwrap();
        // 边表 DDL 与迁移共用同一份常量，测试不许自己另写一套。
        conn.execute_batch(SEMANTIC_SCHEMA_SQL).unwrap();
        let blob: Vec<u8> = vector
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        conn.execute(
            "INSERT INTO todo_semantic_vectors(task_id, model_id, text_hash, dim, vector, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, '2026-09-26T08:00:00Z')",
            params![task_id, SEMANTIC_MODEL_ID, hash, SEMANTIC_DIM as i64, blob],
        )
        .unwrap();
        conn.execute_batch("PRAGMA user_version = 1;").unwrap();
    }

    let mut repo = TodoRepository::open(&db).unwrap();
    assert_eq!(repo.list().unwrap()[0].id, task_id);
    let stats = repo.semantic_stats().unwrap();
    assert_eq!(
        (
            stats.live_tasks,
            stats.usable_vectors,
            stats.pending,
            stats.rows
        ),
        (1, 1, 0, 1),
        "重建式迁移之后边表必须还在、向量仍可复用（不该白重算一次）"
    );
    assert_eq!(
        repo.semantic_vector_of(&task_id).unwrap().as_deref(),
        Some(&vector[..])
    );
    assert_eq!(
        repo.semantic_search(&basis(3), None, 1).unwrap()[0].task_id,
        task_id
    );
    assert!(repo.semantic_reconcile_plan().unwrap().is_empty());

    // 软删除不触发 CASCADE（向量留着，恢复任务不用重算一遍），但检索必须已经看不到它。
    repo.delete(&task_id).unwrap();
    assert!(repo.semantic_search(&basis(3), None, 1).unwrap().is_empty());
    assert_eq!(repo.semantic_stats().unwrap().rows, 1);
    assert_eq!(repo.semantic_prune_orphans().unwrap(), 1);
    assert_eq!(repo.semantic_stats().unwrap().rows, 0);
    drop(repo);

    // 硬删除仍然沿 CASCADE 带走向量：父表被重建过，这条外键关系没有坏。
    {
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        let vector_blob: Vec<u8> = vector
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        conn.execute(
            "INSERT INTO todo_semantic_vectors(task_id, model_id, text_hash, dim, vector, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, '2026-09-26T08:00:00Z')",
            params![task_id, SEMANTIC_MODEL_ID, hash, SEMANTIC_DIM as i64, vector_blob],
        )
        .unwrap();
        assert_eq!(
            conn.execute("DELETE FROM todo_tasks WHERE id = ?1", [&task_id])
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM todo_semantic_vectors", [], |row| {
                row.get(0)
            })
            .unwrap(),
            0,
            "父表重建之后 CASCADE 仍然生效"
        );
    }

    let version: i64 = Connection::open(&db)
        .unwrap()
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, 14);
    // 外键约束本身没有被迁移过程破坏（重建父表后仍然指得回来）。
    let conn = Connection::open(&db).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
    assert_eq!(
        conn.prepare("PRAGMA foreign_key_check")
            .unwrap()
            .query_map([], |_| Ok(()))
            .unwrap()
            .count(),
        0
    );
    assert_eq!(task_columns(&db).len(), 28);
}

#[test]
fn canonical_text_matches_the_calibration_join() {
    // 标定环境是 `[customer_name, title, note].filter(Boolean).join(" / ")`，逐字对齐。
    assert_eq!(
        semantic_text(" 甲 ", " 标题 ", " 备注 "),
        "甲 / 标题 / 备注"
    );
    assert_eq!(semantic_text("", "只有标题", "   "), "只有标题");
    assert_eq!(semantic_text("", "", ""), "");
    // 指纹只认这三段文字，且把字从一个字段挪到另一个字段要能看出来。
    assert_ne!(
        semantic_text_hash("甲", "标题", "备注"),
        semantic_text_hash("甲题", "标题", "备注")
    );
}
