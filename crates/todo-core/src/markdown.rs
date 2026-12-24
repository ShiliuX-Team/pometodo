use crate::{
    local::LocalStorage,
    models::{TodoStatus, TodoTask},
};
use chrono::{DateTime, Local};
use std::{cmp::Ordering, io::Write, path::Path};

fn parse_timestamp(value: &str) -> Result<DateTime<chrono::FixedOffset>, String> {
    DateTime::parse_from_rfc3339(value).map_err(|_| "任务中包含无效时间，无法导出 Markdown".into())
}

fn display_timestamp(value: &str) -> Result<String, String> {
    Ok(parse_timestamp(value)?
        .with_timezone(&Local)
        .format("%Y-%m-%d %H:%M")
        .to_string())
}

fn display_optional_timestamp(value: Option<&String>) -> Result<Option<String>, String> {
    value.map(|item| display_timestamp(item)).transpose()
}

fn timestamp_millis(value: &str) -> i64 {
    parse_timestamp(value)
        .map(|item| item.timestamp_millis())
        .unwrap_or(0)
}

fn escape_inline(value: &str) -> String {
    value.replace('\\', "\\\\").replace('|', "\\|")
}

fn normalize_inline(value: &str) -> String {
    escape_inline(&value.replace("\r\n", " ").replace(['\r', '\n'], " "))
}

fn escape_note_line(value: &str) -> String {
    let escaped = escape_inline(value);
    let leading_len = escaped.len() - escaped.trim_start().len();
    let (leading, content) = escaped.split_at(leading_len);
    let protected = content.starts_with('#')
        || content.starts_with("> ")
        || content.starts_with("- ")
        || content.starts_with("* ")
        || content.starts_with("+ ")
        || content.starts_with("```");
    if protected {
        return format!("{leading}\\{content}");
    }
    if let Some(dot) = content.find(". ") {
        if dot > 0
            && content[..dot]
                .chars()
                .all(|character| character.is_ascii_digit())
        {
            return format!("{leading}{}\\{}", &content[..dot], &content[dot..]);
        }
    }
    escaped
}

fn markdown_note(value: &str) -> String {
    value
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(escape_note_line)
        .collect::<Vec<_>>()
        .join("  \n")
}

fn status_index(status: TodoStatus) -> u8 {
    match status {
        TodoStatus::Pending => 0,
        TodoStatus::InProgress => 1,
        TodoStatus::Completed => 2,
    }
}

fn compare_tasks(left: &TodoTask, right: &TodoTask) -> Ordering {
    // 归档任务单独归到文末分组，不进入普通状态排序。
    let archived = (right.archived_at.is_some() as u8).cmp(&(left.archived_at.is_some() as u8));
    if archived != Ordering::Equal {
        return archived;
    }

    let status = status_index(left.status).cmp(&status_index(right.status));
    if status != Ordering::Equal {
        return status;
    }

    let left_urgent = left.status != TodoStatus::Completed && left.urgent_at.is_some();
    let right_urgent = right.status != TodoStatus::Completed && right.urgent_at.is_some();
    right_urgent
        .cmp(&left_urgent)
        .then_with(|| {
            let left_due = left
                .due_at
                .as_deref()
                .map(timestamp_millis)
                .unwrap_or(i64::MAX);
            let right_due = right
                .due_at
                .as_deref()
                .map(timestamp_millis)
                .unwrap_or(i64::MAX);
            left_due.cmp(&right_due)
        })
        .then_with(|| timestamp_millis(&right.updated_at).cmp(&timestamp_millis(&left.updated_at)))
        .then_with(|| left.id.cmp(&right.id))
}

fn render_task(task: &TodoTask) -> Result<String, String> {
    let urgent = task.status != TodoStatus::Completed && task.urgent_at.is_some();
    let heading_prefix = if urgent { "⏰ " } else { "" };
    let mut lines = vec![format!(
        "### {heading_prefix}{}",
        normalize_inline(&task.title)
    )];
    if !task.customer_name.trim().is_empty() {
        lines.push(format!("- 来源：{}", normalize_inline(&task.customer_name)));
    }
    lines.push(format!(
        "- 接收时间：{}",
        display_timestamp(&task.received_at)?
    ));
    if let Some(due) = display_optional_timestamp(task.due_at.as_ref())? {
        lines.push(format!("- 交付时间：{due}"));
    }
    if urgent {
        lines.push("- 优先级：加急".into());
    }
    if let Some(completed) = display_optional_timestamp(task.completed_at.as_ref())? {
        lines.push(format!("- 完成时间：{completed}"));
    }
    if let Some(archived) = display_optional_timestamp(task.archived_at.as_ref())? {
        lines.push(format!("- 归档时间：{archived}"));
    }
    if !task.note.trim().is_empty() {
        lines.push(format!("- 备注：{}", markdown_note(&task.note)));
    }
    if !task.attachment_paths.is_empty() {
        lines.push(format!("- 附件：{} 张截图", task.attachment_paths.len()));
    }
    Ok(lines.join("\n"))
}

fn render_section(title: &str, tasks: &[TodoTask]) -> Result<String, String> {
    let mut lines = vec![format!("## {title}"), String::new()];
    if tasks.is_empty() {
        lines.push("暂无任务".into());
        return Ok(lines.join("\n"));
    }
    for (index, task) in tasks.iter().enumerate() {
        if index > 0 {
            lines.push(String::new());
        }
        lines.push(render_task(task)?);
    }
    Ok(lines.join("\n"))
}

/// 生成面向人的 Markdown 报告；ZIP 备份仍是可恢复数据格式，两者职责分开。
pub fn render_markdown(tasks: &[TodoTask], exported_at: &str) -> Result<String, String> {
    let exported_at = display_timestamp(exported_at)?;
    let mut ordered = tasks.to_vec();
    ordered.sort_by(compare_tasks);
    let pending = ordered
        .iter()
        .filter(|task| task.archived_at.is_none() && task.status == TodoStatus::Pending)
        .count();
    let in_progress = ordered
        .iter()
        .filter(|task| task.archived_at.is_none() && task.status == TodoStatus::InProgress)
        .count();
    let completed = ordered
        .iter()
        .filter(|task| task.archived_at.is_none() && task.status == TodoStatus::Completed)
        .count();
    let archived = ordered
        .iter()
        .filter(|task| task.archived_at.is_some())
        .count();
    let urgent = ordered
        .iter()
        .filter(|task| task.status != TodoStatus::Completed && task.urgent_at.is_some())
        .count();

    let sections = [
        ("未完成", TodoStatus::Pending),
        ("进行中", TodoStatus::InProgress),
        ("已完成", TodoStatus::Completed),
    ];
    let mut output = vec![
        "# PomeTodo 任务清单".into(),
        String::new(),
        format!("- 导出时间：{exported_at}"),
        String::new(),
        "## 概览".into(),
        String::new(),
        "| 项目 | 数量 |".into(),
        "| --- | ---: |".into(),
        format!("| 总任务 | {} |", ordered.len()),
        format!("| 未完成 | {pending} |"),
        format!("| 进行中 | {in_progress} |"),
        format!("| 已完成 | {completed} |"),
        format!("| 加急 | {urgent} |"),
    ];
    if archived > 0 {
        output.push(format!("| 已搁置 | {archived} |"));
    }

    for (title, status) in sections {
        let section_tasks: Vec<_> = ordered
            .iter()
            .filter(|task| task.archived_at.is_none() && task.status == status)
            .cloned()
            .collect();
        output.push(String::new());
        output.push(render_section(title, &section_tasks)?);
    }
    if archived > 0 {
        let archived_tasks: Vec<_> = ordered
            .iter()
            .filter(|task| task.archived_at.is_some())
            .cloned()
            .collect();
        output.push(String::new());
        output.push(render_section("已搁置", &archived_tasks)?);
    }
    Ok(format!("{}\n", output.join("\n")))
}

pub fn export_markdown(storage: &LocalStorage, destination: &Path) -> Result<(), String> {
    if destination.exists() {
        return Err("该 Markdown 文件已存在，请使用新的文件名".into());
    }
    let parent = destination
        .parent()
        .filter(|path| path.is_dir())
        .ok_or("导出目录不可用")?;
    let tasks = storage.repo.list_all()?;
    let content = render_markdown(&tasks, &Local::now().to_rfc3339())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("无法创建 Markdown 文件：{error}"))?;
    temporary
        .write_all(content.as_bytes())
        .map_err(|error| format!("Markdown 尚未写入磁盘：{error}"))?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| format!("Markdown 尚未写入磁盘：{error}"))?;
    temporary.persist_noclobber(destination).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            "该 Markdown 文件已存在，请使用新的文件名".into()
        } else {
            format!("Markdown 导出未完成：{}", error.error)
        }
    })?;
    Ok(())
}
