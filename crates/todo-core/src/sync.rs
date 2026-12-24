use crate::models::SyncTask;

/// 与云端推送仲裁共用一条规则：最后修改优先，同一时刻比版本号，完全一致视为无变化。
/// 前提：两端时间均为 UTC RFC3339 毫秒字符串，此时字典序与时间序一致。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MergeDecision {
    /// 远端更新（或本地不存在），把远端内容写入本地。
    ApplyRemote,
    /// 本地已是最新的同一状态或更新，保持本地不动。
    KeepLocal,
}

pub fn decide_merge(local: Option<&SyncTask>, remote: &SyncTask) -> MergeDecision {
    let Some(local) = local else {
        return MergeDecision::ApplyRemote;
    };
    if local.updated_at != remote.updated_at {
        return if local.updated_at > remote.updated_at {
            MergeDecision::KeepLocal
        } else {
            MergeDecision::ApplyRemote
        };
    }
    if local.version != remote.version {
        return if local.version > remote.version {
            MergeDecision::KeepLocal
        } else {
            MergeDecision::ApplyRemote
        };
    }
    MergeDecision::KeepLocal
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: &str, updated_at: &str, version: i64) -> SyncTask {
        SyncTask {
            workflow: None,
            repeat: None,
            repeat_completion: None,
            repeat_source_id: None,
            steps: None,
            step_completion: None,
            created_at: None,
            id: id.to_string(),
            customer_name: "客户甲".into(),
            category: String::new(),
            title: "交付初稿".into(),
            note: String::new(),
            status: crate::models::TodoStatus::Pending,
            received_at: "2026-09-19T01:00:00.000Z".into(),
            start_at: None,
            due_at: None,
            reminder_at: None,
            reminder_revision: 0,
            urgent_at: None,
            waiting_at: None,
            completed_at: None,
            archived_at: None,
            deleted_at: None,
            attachment_ids: Vec::new(),
            version,
            updated_at: updated_at.into(),
        }
    }

    #[test]
    fn applies_remote_when_local_missing() {
        let remote = task("t1", "2026-09-19T02:00:00.000Z", 1);
        assert_eq!(decide_merge(None, &remote), MergeDecision::ApplyRemote);
    }

    #[test]
    fn newer_remote_wins_older_local_kept() {
        let local = task("t1", "2026-09-19T02:00:00.000Z", 1);
        let newer = task("t1", "2026-09-19T03:00:00.000Z", 1);
        let older = task("t1", "2026-09-19T01:00:00.000Z", 9);
        assert_eq!(
            decide_merge(Some(&local), &newer),
            MergeDecision::ApplyRemote
        );
        assert_eq!(decide_merge(Some(&local), &older), MergeDecision::KeepLocal);
    }

    #[test]
    fn simultaneous_updates_break_tie_by_version() {
        let local = task("t1", "2026-09-19T02:00:00.000Z", 4);
        let higher = task("t1", "2026-09-19T02:00:00.000Z", 5);
        let lower = task("t1", "2026-09-19T02:00:00.000Z", 3);
        assert_eq!(
            decide_merge(Some(&local), &higher),
            MergeDecision::ApplyRemote
        );
        assert_eq!(decide_merge(Some(&local), &lower), MergeDecision::KeepLocal);
    }

    #[test]
    fn identical_state_keeps_local() {
        let local = task("t1", "2026-09-19T02:00:00.000Z", 2);
        let remote = task("t1", "2026-09-19T02:00:00.000Z", 2);
        assert_eq!(
            decide_merge(Some(&local), &remote),
            MergeDecision::KeepLocal
        );
    }

    #[test]
    fn deletion_tombstone_is_compared_like_any_change() {
        let local = task("t1", "2026-09-19T02:00:00.000Z", 1);
        let mut remote_deleted = task("t1", "2026-09-19T05:00:00.000Z", 2);
        remote_deleted.deleted_at = Some("2026-09-19T05:00:00.000Z".into());
        assert_eq!(
            decide_merge(Some(&local), &remote_deleted),
            MergeDecision::ApplyRemote
        );
    }
}
