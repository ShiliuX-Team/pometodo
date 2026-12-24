use std::collections::BTreeSet;

fn reserved_stem(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|s| {
                matches!(
                    s,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

pub(crate) fn portable_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 240
        && name != "."
        && name != ".."
        && !name.ends_with([' ', '.'])
        && !name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        && !reserved_stem(name)
}

/// 完整原名另存索引；磁盘与 ZIP 共用安全名称及同名规则。
pub(crate) fn file_name(original: &str, id: &str) -> String {
    let leaf = original.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = leaf
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim_end_matches([' ', '.']);
    let (stem, extension) = if id.contains('.') {
        match cleaned.rsplit_once('.') {
            Some((stem, ext)) => (stem, format!(".{ext}")),
            None => return id.into(),
        }
    } else {
        (cleaned, String::new())
    };
    let mut stem: String = stem
        .chars()
        .scan(0, |len, c| {
            *len += c.len_utf8();
            (*len <= 180).then_some(c)
        })
        .collect();
    stem = stem.trim_end_matches([' ', '.']).to_string();
    if stem.is_empty() {
        return id.into();
    }
    if reserved_stem(&stem) {
        stem.insert(0, '_');
    }
    let name = format!("{stem}{extension}");
    if portable_file_name(&name) && super::validate_backup_name(id, &name).is_ok() {
        name
    } else {
        id.into()
    }
}

pub(crate) fn choose_name(
    base: &str,
    id: &str,
    used: &mut BTreeSet<String>,
    reserved: &BTreeSet<String>,
) -> String {
    if used.insert(base.to_lowercase()) {
        return base.into();
    }
    let (stem, extension) = if id.contains('.') {
        let (stem, ext) = base.rsplit_once('.').expect("validated extension");
        (stem, format!(".{ext}"))
    } else {
        (base, String::new())
    };
    for sequence in 2usize.. {
        let candidate = format!("{stem} ({sequence}){extension}");
        let key = candidate.to_lowercase();
        if !reserved.contains(&key) && used.insert(key) {
            return candidate;
        }
    }
    unreachable!()
}
