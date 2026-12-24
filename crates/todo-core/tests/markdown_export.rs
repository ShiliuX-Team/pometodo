use pometodo_core::{
    local::LocalStorage,
    markdown::{export_markdown, render_markdown},
    models::{TodoDraft, TodoStatus, TodoTask},
};
use std::fs;

fn task(
    id: &str,
    title: &str,
    status: TodoStatus,
    received_at: &str,
    due_at: Option<&str>,
) -> TodoTask {
    TodoTask {
        workflow: None,
        repeat: None,
        repeat_completion: None,
        repeat_source_id: None,
        steps: Vec::new(),
        step_completion: None,
        category: String::new(),
        start_at: None,
        id: id.into(),
        customer_name: "示例客户".into(),
        title: title.into(),
        note: "备注内容".into(),
        status,
        created_at: received_at.into(),
        received_at: received_at.into(),
        due_at: due_at.map(str::to_string),
        reminder_at: None,
        reminder_revision: 0,
        reminder_next_at: None,
        urgent_at: None,
        waiting_at: None,
        completed_at: None,
        attachment_paths: vec!["one.png".into()],
        updated_at: received_at.into(),
        archived_at: None,
    }
}

#[test]
fn markdown_has_readable_summary_and_status_sections() {
    let mut urgent = task(
        "2",
        "加急任务",
        TodoStatus::InProgress,
        "2026-09-09T02:30:00Z",
        None,
    );
    urgent.urgent_at = Some("2026-09-09T03:00:00Z".into());
    let tasks = vec![
        task(
            "1",
            "普通任务",
            TodoStatus::Pending,
            "2026-09-09T01:30:00Z",
            Some("2026-09-10T00:00:00Z"),
        ),
        urgent,
        task(
            "3",
            "已完成",
            TodoStatus::Completed,
            "2026-09-08T02:30:00Z",
            None,
        ),
    ];

    let markdown = render_markdown(&tasks, "2026-09-09T12:30:00+08:00").unwrap();

    assert!(markdown.contains("# PomeTodo 任务清单"));
    assert!(markdown.contains("导出时间：2026-09-09 12:30"));
    assert!(markdown.contains("| 总任务 | 3 |"));
    assert!(markdown.contains("| 进行中 | 1 |"));
    assert!(markdown.contains("## 未完成"));
    assert!(markdown.contains("## 进行中"));
    assert!(markdown.contains("## 已完成"));
    assert!(markdown.contains("- 优先级：加急"));
    assert!(markdown.contains("- 附件：1 张截图"));
}

#[test]
fn markdown_escapes_table_and_heading_characters_without_losing_content() {
    let mut item = task(
        "1",
        "# 任务 | A\n## 不应成为标题",
        TodoStatus::Pending,
        "2026-09-09T01:30:00Z",
        None,
    );
    item.note = "第一行\n## 不应成为标题\n- 不应成为列表\n1. 不应成为有序列表".into();
    item.customer_name = "客户 | A".into();

    let markdown = render_markdown(&[item], "2026-09-09T12:30:00+08:00").unwrap();

    assert!(markdown.contains("### # 任务 \\| A ## 不应成为标题"));
    assert!(markdown.contains("- 来源：客户 \\| A"));
    assert!(markdown
        .contains("第一行  \n\\## 不应成为标题  \n\\- 不应成为列表  \n1\\. 不应成为有序列表"));
}

#[test]
fn markdown_rejects_invalid_timestamps_instead_of_silently_mislabeling_them() {
    let item = task("1", "任务", TodoStatus::Pending, "not-a-date", None);
    assert!(render_markdown(&[item], "2026-09-09T12:30:00+08:00").is_err());
}

#[test]
fn markdown_export_never_overwrites_an_existing_file() {
    let temporary = tempfile::tempdir().unwrap();
    let storage = LocalStorage::open(&temporary.path().join("profile")).unwrap();
    let destination = temporary.path().join("tasks.md");
    fs::write(&destination, "保留原文件").unwrap();

    assert!(export_markdown(&storage, &destination).is_err());
    assert_eq!(fs::read_to_string(destination).unwrap(), "保留原文件");
}

#[test]
fn markdown_puts_archived_tasks_in_their_own_section() {
    let mut archived = task(
        "4",
        "归档任务",
        TodoStatus::Pending,
        "2026-09-05T01:30:00Z",
        None,
    );
    archived.archived_at = Some("2026-09-09T10:00:00Z".into());
    let tasks = vec![
        task(
            "1",
            "普通任务",
            TodoStatus::Pending,
            "2026-09-09T01:30:00Z",
            Some("2026-09-10T00:00:00Z"),
        ),
        archived,
    ];

    let markdown = render_markdown(&tasks, "2026-09-09T12:30:00+08:00").unwrap();

    assert!(markdown.contains("| 总任务 | 2 |"));
    assert!(markdown.contains("| 未完成 | 1 |"));
    assert!(markdown.contains("| 已搁置 | 1 |"));
    assert!(markdown.contains("## 已搁置"));
    assert!(markdown.contains("### 归档任务"));

    let mut repo = markdown_source_repo(tasks);
    let temp = tempfile::tempdir().unwrap();
    let destination = temp.path().join("export.md");
    export_markdown(&repo, &destination).unwrap();
    let content = fs::read_to_string(&destination).unwrap();
    assert!(content.contains("## 已搁置"));
}

fn markdown_source_repo(tasks: Vec<TodoTask>) -> LocalStorage {
    let mut storage = LocalStorage::open(tempfile::tempdir().unwrap().path()).unwrap();
    for task in tasks {
        let saved = storage.repo.create(crate_test_todo_draft(&task)).unwrap();
        if task.archived_at.is_some() {
            storage.repo.archive(&saved.id).unwrap();
        }
    }
    storage
}

fn crate_test_todo_draft(task: &TodoTask) -> TodoDraft {
    TodoDraft {
        repeat: None,
        steps: None,
        completed_step_id: None,
        category: String::new(),
        customer_name: task.customer_name.clone(),
        title: task.title.clone(),
        note: task.note.clone(),
        received_at: task.received_at.clone(),
        start_at: None,
        due_at: task.due_at.clone(),
        reminder_at: task.reminder_at.clone(),
        attachment_paths: task.attachment_paths.clone(),
    }
}
