use chrono::{Datelike, Duration, Local, LocalResult, NaiveDate, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepeatUnit {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepeatMode {
    Fixed,
    Completion,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepeatRule {
    pub unit: RepeatUnit,
    pub interval: u16,
    pub anchor: String,
    pub weekdays: Vec<u8>,
    pub month_day: serde_json::Value,
    pub until: Option<String>,
    pub mode: RepeatMode,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepeatCompletion {
    pub child_id: String,
    pub child_version: i64,
    pub previous_reminder_at: Option<String>,
}

fn date(value: &str) -> Result<NaiveDate, String> {
    let parsed = NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| "重复日期无效")?;
    if parsed.format("%Y-%m-%d").to_string() != value {
        return Err("重复日期无效".into());
    }
    Ok(parsed)
}

pub fn validate(rule: &RepeatRule) -> Result<(), String> {
    let anchor = date(&rule.anchor)?;
    if !(1..=99).contains(&rule.interval) {
        return Err("重复间隔应为1至99".into());
    }
    let mut days = std::collections::BTreeSet::new();
    if rule
        .weekdays
        .iter()
        .any(|day| *day > 6 || !days.insert(*day))
    {
        return Err("重复星期无效".into());
    }
    if rule.unit == RepeatUnit::Week && rule.mode == RepeatMode::Fixed && rule.weekdays.is_empty() {
        return Err("请至少选择一个重复星期".into());
    }
    if rule.month_day != "last"
        && !rule
            .month_day
            .as_u64()
            .is_some_and(|n| (1..=31).contains(&n))
    {
        return Err("重复月日期无效".into());
    }
    if let Some(until) = &rule.until {
        if date(until)? < anchor {
            return Err("重复截止日期不能早于开始日期".into());
        }
    }
    Ok(())
}

pub(crate) fn validate_due(rule: &RepeatRule, due: Option<&str>) -> Result<(), String> {
    validate(rule)?;
    let due = chrono::DateTime::parse_from_rfc3339(
        due.ok_or("这条重复任务需要交付日期，请使用新版修改重复任务日期")?,
    )
    .map_err(|_| "重复任务交付日期无效")?
    .with_timezone(&Local);
    if rule
        .until
        .as_ref()
        .is_some_and(|until| until < &due.date_naive().to_string())
    {
        return Err("重复截止日期不能早于当前交付日期".into());
    }
    Ok(())
}

fn clamped(year: i32, month: u32, day: u32) -> Result<NaiveDate, String> {
    let first = NaiveDate::from_ymd_opt(year, month, 1).ok_or("重复日期超出范围")?;
    let next = first
        .checked_add_months(chrono::Months::new(1))
        .ok_or("重复日期超出范围")?;
    let last = next.pred_opt().ok_or("重复日期超出范围")?.day();
    NaiveDate::from_ymd_opt(year, month, day.min(last)).ok_or_else(|| "重复日期超出范围".into())
}

pub fn next_date(
    rule: &RepeatRule,
    original: NaiveDate,
    completed: NaiveDate,
) -> Result<Option<NaiveDate>, String> {
    validate(rule)?;
    let anchor = date(&rule.anchor)?;
    let next = if rule.mode == RepeatMode::Completion {
        let interval = i64::from(rule.interval);
        match rule.unit {
            RepeatUnit::Day => completed.checked_add_signed(Duration::days(interval)),
            RepeatUnit::Week => completed.checked_add_signed(Duration::days(interval * 7)),
            RepeatUnit::Month => {
                completed.checked_add_months(chrono::Months::new(u32::from(rule.interval)))
            }
            RepeatUnit::Year => clamped(
                completed.year() + i32::from(rule.interval),
                completed.month(),
                completed.day(),
            )
            .ok(),
        }
        .ok_or("重复日期超出范围")?
    } else {
        let mut candidate = original
            .max(completed)
            .succ_opt()
            .ok_or("重复日期超出范围")?;
        // At most 99 years plus leap-day adjustment for the supported intervals.
        let mut found = None;
        for _ in 0..(366 * 101) {
            if candidate >= anchor {
                let matches = match rule.unit {
                    RepeatUnit::Day => {
                        (candidate - anchor).num_days() % i64::from(rule.interval) == 0
                    }
                    RepeatUnit::Week => {
                        let start = anchor
                            - Duration::days(i64::from(anchor.weekday().num_days_from_monday()));
                        let week = (candidate - start).num_days() / 7;
                        let weekday = candidate.weekday().num_days_from_monday() as u8;
                        week % i64::from(rule.interval) == 0
                            && if rule.weekdays.is_empty() {
                                weekday == anchor.weekday().num_days_from_monday() as u8
                            } else {
                                rule.weekdays.contains(&weekday)
                            }
                    }
                    RepeatUnit::Month => {
                        let months = (candidate.year() - anchor.year()) * 12
                            + candidate.month() as i32
                            - anchor.month() as i32;
                        let day = rule.month_day.as_u64().map(|n| n as u32).unwrap_or(31);
                        months >= 0
                            && months % i32::from(rule.interval) == 0
                            && candidate == clamped(candidate.year(), candidate.month(), day)?
                    }
                    RepeatUnit::Year => {
                        (candidate.year() - anchor.year()) % i32::from(rule.interval) == 0
                            && candidate == clamped(candidate.year(), anchor.month(), anchor.day())?
                    }
                };
                if matches {
                    found = Some(candidate);
                    break;
                }
            }
            candidate = candidate.succ_opt().ok_or("重复日期超出范围")?;
        }
        found.ok_or("无法计算下一次重复日期")?
    };
    Ok(
        if rule
            .until
            .as_deref()
            .map(date)
            .transpose()?
            .is_some_and(|until| next > until)
        {
            None
        } else {
            Some(next)
        },
    )
}

pub(crate) fn wall_time<T: TimeZone>(
    zone: &T,
    mut wall: NaiveDateTime,
) -> Result<chrono::DateTime<T>, String> {
    // Ambiguous clocks use the earlier instant; a DST gap advances to the first
    // valid civil minute, preserving seconds and fractional seconds.
    for _ in 0..=180 {
        match zone.from_local_datetime(&wall) {
            LocalResult::Single(value) => return Ok(value),
            LocalResult::Ambiguous(a, b) => {
                return Ok(if a.timestamp() <= b.timestamp() { a } else { b })
            }
            LocalResult::None => wall += Duration::minutes(1),
        }
    }
    Err("下一次重复时间在当地时区无效".into())
}

pub fn next_due(
    rule: &RepeatRule,
    original: chrono::DateTime<Local>,
    completed: chrono::DateTime<Local>,
) -> Result<Option<chrono::DateTime<Local>>, String> {
    next_date(rule, original.date_naive(), completed.date_naive())?
        .map(|day| wall_time(&Local, day.and_time(original.time())))
        .transpose()
}

/// Cross-language deterministic UUIDv8. This is an identity, not a security hash.
/// FNV-1a64 over UTF-8 `pometodo-repeat-child-v1:{lowercase canonical parent UUID}`,
/// seeds cbf29ce484222325 / 84222325cbf29ce4, prime 100000001b3, wrapping u64.
/// Concatenate both hashes in big-endian order, then set UUID version/variant.
pub fn child_id(parent: &str) -> Result<String, String> {
    let parent = uuid::Uuid::parse_str(parent).map_err(|_| "重复来源标识无效")?;
    let input = format!("pometodo-repeat-child-v1:{parent}");
    let hash = |seed: u64| {
        input
            .bytes()
            .fold(seed, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3))
    };
    let mut bytes = [0; 16];
    bytes[..8].copy_from_slice(&hash(0xcbf29ce484222325).to_be_bytes());
    bytes[8..].copy_from_slice(&hash(0x84222325cbf29ce4).to_be_bytes());
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(uuid::Uuid::from_bytes(bytes).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn day(value: &str) -> NaiveDate {
        date(value).unwrap()
    }
    fn rule(unit: &str, anchor: &str) -> RepeatRule {
        serde_json::from_value(serde_json::json!({"unit":unit,"interval":1,"anchor":anchor,"weekdays":[0],"monthDay":31,"until":null,"mode":"fixed"})).unwrap()
    }
    #[test]
    fn fixed_schedule_keeps_original_month_and_leap_anchors_after_clamping() {
        let r = rule("month", "2024-01-31");
        assert_eq!(
            next_date(&r, day("2024-01-31"), day("2024-01-31")).unwrap(),
            Some(day("2024-02-29"))
        );
        assert_eq!(
            next_date(&r, day("2024-02-29"), day("2024-02-29")).unwrap(),
            Some(day("2024-03-31"))
        );
        let r = rule("year", "2024-02-29");
        assert_eq!(
            next_date(&r, day("2024-02-29"), day("2024-02-29")).unwrap(),
            Some(day("2025-02-28"))
        );
        assert_eq!(
            next_date(&r, day("2027-02-28"), day("2027-02-28")).unwrap(),
            Some(day("2028-02-29"))
        );
    }
    #[test]
    fn fixed_skips_old_periods_completion_reanchors_and_until_is_inclusive() {
        let mut r = rule("day", "2026-01-01");
        r.interval = 3;
        assert_eq!(
            next_date(&r, day("2026-01-01"), day("2026-01-10")).unwrap(),
            Some(day("2026-01-13"))
        );
        r.mode = RepeatMode::Completion;
        assert_eq!(
            next_date(&r, day("2026-01-01"), day("2026-01-11")).unwrap(),
            Some(day("2026-01-14"))
        );
        r.until = Some("2026-01-14".into());
        assert_eq!(
            next_date(&r, day("2026-01-01"), day("2026-01-11")).unwrap(),
            Some(day("2026-01-14"))
        );
        r.until = Some("2026-01-13".into());
        assert!(next_date(&r, day("2026-01-01"), day("2026-01-11"))
            .unwrap()
            .is_none());
    }
    #[test]
    fn deterministic_child_matches_the_cross_language_uuid_v8_vector() {
        assert_eq!(
            child_id("00000000-0000-4000-8000-000000000001").unwrap(),
            "db7c30e6-a8a9-8d12-b20c-538a4fd8e0ad"
        );
        let id = child_id("00000000-0000-4000-8000-000000000001").unwrap();
        assert_ne!(child_id(&id).unwrap(), id);
    }
    #[derive(Clone)]
    struct Eastern;
    impl TimeZone for Eastern {
        type Offset = chrono::FixedOffset;
        fn from_offset(_: &Self::Offset) -> Self {
            Self
        }
        fn offset_from_local_date(&self, date: &NaiveDate) -> LocalResult<Self::Offset> {
            self.offset_from_local_datetime(&date.and_hms_opt(12, 0, 0).unwrap())
        }
        fn offset_from_local_datetime(&self, wall: &NaiveDateTime) -> LocalResult<Self::Offset> {
            use chrono::Timelike;
            let standard = chrono::FixedOffset::west_opt(5 * 3600).unwrap();
            let summer = chrono::FixedOffset::west_opt(4 * 3600).unwrap();
            if wall.date() == day("2026-03-08") && wall.hour() == 2 {
                LocalResult::None
            } else if wall.date() == day("2026-11-01") && wall.hour() == 1 {
                LocalResult::Ambiguous(summer, standard)
            } else if *wall >= day("2026-03-08").and_hms_opt(3, 0, 0).unwrap()
                && *wall < day("2026-11-01").and_hms_opt(1, 0, 0).unwrap()
            {
                LocalResult::Single(summer)
            } else {
                LocalResult::Single(standard)
            }
        }
        fn offset_from_utc_date(&self, date: &NaiveDate) -> Self::Offset {
            self.offset_from_utc_datetime(&date.and_hms_opt(12, 0, 0).unwrap())
        }
        fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> Self::Offset {
            chrono::FixedOffset::west_opt(
                if *utc >= day("2026-03-08").and_hms_opt(7, 0, 0).unwrap()
                    && *utc < day("2026-11-01").and_hms_opt(6, 0, 0).unwrap()
                {
                    4 * 3600
                } else {
                    5 * 3600
                },
            )
            .unwrap()
        }
    }
    #[test]
    fn dst_gap_advances_to_first_valid_minute_and_overlap_uses_earlier_instant() {
        use chrono::Timelike;
        let gap = wall_time(
            &Eastern,
            day("2026-03-08").and_hms_milli_opt(2, 30, 12, 345).unwrap(),
        )
        .unwrap();
        assert_eq!(
            (
                gap.hour(),
                gap.minute(),
                gap.second(),
                gap.timestamp_subsec_millis()
            ),
            (3, 0, 12, 345)
        );
        let overlap =
            wall_time(&Eastern, day("2026-11-01").and_hms_opt(1, 30, 0).unwrap()).unwrap();
        assert_eq!(overlap.offset().local_minus_utc(), -4 * 3600);
    }
}
