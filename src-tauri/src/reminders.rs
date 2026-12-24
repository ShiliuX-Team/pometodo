use crate::commands::StorageState;
use chrono::Timelike;
use pometodo_core::models::{ReminderAction, TodoReminder};
use tauri::{Emitter, Manager};

pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_error = None;
        let mut include_outstanding = true;
        loop {
            let result = check(&app, include_outstanding);
            include_outstanding = false;
            let error = result.err();
            if error != last_error {
                if let Some(message) = &error {
                    let _ = app.emit("pometodo-system-error", message);
                }
                last_error = error;
            }
            nap_until_next_minute();
        }
    });
}

// 提醒按分钟设置，固定 30 秒轮询会让到点提醒最晚晚半分钟（作者实测晚 24 秒）。
// 改成睡到"下一个整分钟 + 1 秒"再查，误差压到 1 秒内，也不空转。
fn nanos_until_next_minute_mark(secs: u32, nanos: u32) -> u64 {
    ((60 - secs as u64) * 1_000_000_000 + 1_000_000_000 - nanos as u64).max(1_000_000_000)
}

fn nap_until_next_minute() {
    let now = chrono::Local::now();
    let nap = nanos_until_next_minute_mark(now.second(), now.nanosecond());
    std::thread::sleep(std::time::Duration::from_nanos(nap));
}

fn check(app: &tauri::AppHandle, include_outstanding: bool) -> Result<(), String> {
    let (count, due_word, reminders, quiet, snooze_minutes) = {
        let state = app.state::<StorageState>();
        let mut guard = state.inner.lock().map_err(|_| "提醒未能读取任务")?;
        let storage = guard.as_mut().map_err(|error| error.clone())?;
        let settings = storage.repo.settings()?;
        let due_word = match settings.customer_label.as_str() {
            "事项" | "科目" => "完成",
            _ => "交付",
        };
        let now = chrono::Local::now().fixed_offset();
        // 不再读 task_reminder_enabled（2026-10-06 设置页去掉了这个总开关）：
        // 任务上设了提醒就是要被提醒；字段仍留在设置里，只为兼容旧数据。
        let mut reminders = storage.repo.claim_due_reminders(now)?;
        if include_outstanding {
            for reminder in storage.repo.outstanding_reminders()? {
                if !reminders
                    .iter()
                    .any(|item| item.instance_id == reminder.instance_id)
                {
                    reminders.push(reminder);
                }
            }
        }
        // 免打扰时段只压系统通知：提醒照常算到点，浮球提醒卡和主面板都不受影响
        //（浮球本来就是提醒主出口，通知只是补充）。
        let quiet = settings.quiet_hours_enabled
            && pometodo_core::settings::within_quiet_hours(
                &settings.quiet_hours_start,
                &settings.quiet_hours_end,
                now,
            );
        (
            storage.repo.claim_daily_reminder(now)?,
            due_word,
            reminders,
            quiet,
            settings.reminder_snooze_minutes,
        )
    };
    if let Some(count) = count {
        if !quiet {
            // 每日汇总也走同一个通知出口，模块里只保留一种通知实现。
            let body = format!("今天有 {count} 个任务待{due_word}");
            let app_id = app.config().identifier.clone();
            std::thread::spawn(move || {
                use notify_rust::Notification;
                let _ = Notification::new()
                    .app_id(&app_id)
                    .summary("PomeTodo 每日提醒")
                    .body(&body)
                    .show();
            });
        }
    }
    if !reminders.is_empty() {
        let _ = app.emit("pometodo-reminders-changed", ());
        // 主出口是浮球自己：切回神、跳一下，并在球旁弹一张只讲这一条的提醒小卡。
        // 系统通知只是补充（未注册通知身份或被"请勿打扰"挡住时可能看不见）。
        let _ = app.emit_to("floating", "pometodo-floating-remind", &reminders[0]);
        // 一条通知只讲一件事：每条到点提醒各发一条，不夹带其它待办。
        if !quiet {
            for reminder in &reminders {
                show_reminder_toast(&app, reminder, snooze_minutes);
            }
        }
    }
    Ok(())
}

/// 通知上「稍后」按钮的字：整小时说小时，其余说分钟。
#[cfg_attr(not(windows), allow(dead_code))]
fn snooze_button_label(minutes: u16) -> String {
    if minutes >= 60 && minutes % 60 == 0 {
        format!("稍后 {} 小时", minutes / 60)
    } else {
        format!("稍后 {minutes} 分钟")
    }
}

/// Windows 要求桌面程序的通知身份（AUMID）在开始菜单快捷方式里注册过，否则系统会
/// 静默丢弃通知：提交成功、不报错、也不回调（本机实测复现）。
/// 正式安装包由 Tauri 的 NSIS 模板给快捷方式写好身份，所以不受影响；
/// 便携测试壳没有自己的快捷方式，这里借用机器上已注册的正式版身份，
/// 让作者能在验收里看到真实通知。代价：点通知正文会激活已安装的正式版。
fn toast_app_id(app: &tauri::AppHandle) -> String {
    let identifier = app.config().identifier.clone();
    if identifier.ends_with(".local-test") {
        "com.pome.todo".to_string()
    } else {
        identifier
    }
}

/// 到点提醒走 Windows 系统通知，并把"完成／稍后／忽略"做成通知上的按钮。
/// `tauri-plugin-notification` 在桌面端不支持按钮（官方标注 Mobile Only），所以用 notify-rust。
/// 提醒场景（Urgency::Critical → Windows scenario=reminder）让"请勿打扰"下也能弹横幅：
/// 微软的勿扰规则就是只放行闹钟/提醒类。
fn show_reminder_toast(app: &tauri::AppHandle, reminder: &TodoReminder, snooze_minutes: u16) {
    let app = app.clone();
    let instance_id = reminder.instance_id.clone();
    let title = reminder.title.trim().to_string();
    let customer = reminder.customer_name.trim().to_string();
    let app_id = toast_app_id(&app);
    std::thread::spawn(move || {
        use notify_rust::{Notification, Urgency};
        let mut notification = Notification::new();
        notification
            .app_id(&app_id)
            .urgency(Urgency::Critical)
            .summary(&title)
            .body(if customer.is_empty() {
                "到点了，点开浮球可以看详情"
            } else {
                &customer
            });
        #[cfg(windows)]
        {
            notification.action("complete", "完成");
            // 按钮上的时长跟设置里的「稍后再提醒」走，和真正推迟的时间一致。
            notification.action("snooze", &snooze_button_label(snooze_minutes));
            notification.action("ignore", "忽略");
        }
        let Ok(handle) = notification.show() else {
            return;
        };
        #[cfg(windows)]
        {
            let mut picked = None;
            handle.wait_for_action(|action| picked = Some(action.to_owned()));
            let action = match picked.as_deref() {
                Some("complete") => ReminderAction::Complete,
                Some("snooze") => ReminderAction::Snooze,
                Some("ignore") => ReminderAction::Ignore,
                _ => return,
            };
            // 复用浮球菜单里同一套动作语义（按实例和修订校验、幂等），不另开一条路。
            tauri::async_runtime::spawn(async move {
                let _ = pometodo_handle_reminder(app, instance_id, action).await;
            });
        }
        #[cfg(not(windows))]
        {
            drop(handle);
            let _ = (app, instance_id, snooze_minutes);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snooze_button_says_the_configured_duration() {
        assert_eq!(snooze_button_label(10), "稍后 10 分钟");
        assert_eq!(snooze_button_label(30), "稍后 30 分钟");
        assert_eq!(snooze_button_label(60), "稍后 1 小时");
        assert_eq!(snooze_button_label(180), "稍后 3 小时");
    }

    #[test]
    fn reminder_check_wakes_just_after_each_minute() {
        // 21:37:24 查完 → 下一次落在 21:38:01（37 秒后），不再是最多晚 30 秒的随机漂移。
        assert_eq!(nanos_until_next_minute_mark(24, 0), 37 * 1_000_000_000);
        assert_eq!(nanos_until_next_minute_mark(59, 900_000_000), 1_100_000_000);
        assert_eq!(nanos_until_next_minute_mark(0, 1_000_000), 60_999_000_000);
        // 任何情况下都不睡到当前分钟之外为 0，避免忙等。
        assert!(nanos_until_next_minute_mark(59, 999_999_999) >= 1_000_000_000);
    }
}

#[tauri::command]
pub async fn pometodo_list_reminders(app: tauri::AppHandle) -> Result<Vec<TodoReminder>, String> {
    // 同上：不再按总开关过滤，已到点未处理的提醒一律返回给浮球。
    crate::commands::with_repo(app, |repo| repo.outstanding_reminders())
        .await
}

#[tauri::command]
pub async fn pometodo_handle_reminder(
    app: tauri::AppHandle,
    instance_id: String,
    action: ReminderAction,
) -> Result<String, String> {
    let open = action == ReminderAction::Open;
    if open {
        let lookup_instance_id = instance_id.clone();
        let task_id = crate::commands::with_repo(app.clone(), move |repo| {
            repo.outstanding_reminders()?
                .into_iter()
                .find(|item| item.instance_id == lookup_instance_id)
                .map(|item| item.task_id)
                .ok_or_else(|| "这条提醒已经更新，请以当前任务为准".to_string())
        })
        .await?;
        // 先确认主窗口和目标任务能打开，成功后才把提醒记为已处理。
        crate::floating::pometodo_open_main(app.clone(), Some(task_id), Some(false), None)?;
    }
    let task_id = crate::commands::with_mutation(app.clone(), move |storage| {
        storage
            .repo
            .handle_reminder(&instance_id, action, chrono::Local::now().fixed_offset())
    })
    .await?;
    let _ = app.emit("pometodo-reminders-changed", ());
    Ok(task_id)
}
