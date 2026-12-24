pub fn should_show_on_start(
    start_minimized: bool,
    args: impl IntoIterator<Item = std::ffi::OsString>,
) -> bool {
    !start_minimized || args.into_iter().any(|arg| arg == "--show-after-update")
}

#[cfg(test)]
mod tests {
    use super::should_show_on_start;
    use std::ffi::OsString;

    #[test]
    fn starts_visible_without_a_minimized_preference() {
        assert!(should_show_on_start(false, []));
    }

    #[test]
    fn preserves_hidden_start_when_configured() {
        assert!(!should_show_on_start(true, []));
    }

    #[test]
    fn exact_post_update_flag_shows_the_panel() {
        assert!(should_show_on_start(true, [OsString::from("--show-after-update")]));
    }

    #[test]
    fn lookalike_flag_leaves_the_panel_hidden() {
        assert!(!should_show_on_start(true, [OsString::from("--show-after-update-old")]));
    }

    #[test]
    fn update_restart_opens_window_without_changing_normal_minimized_startup() {
        let args = |values: &[&str]| {
            values
                .iter()
                .map(std::ffi::OsString::from)
                .collect::<Vec<_>>()
        };
        assert!(should_show_on_start(true, args(&["--show-after-update"])));
        assert!(!should_show_on_start(true, args(&["--autostart"])));
        assert!(!should_show_on_start(true, args(&[])));
        assert!(should_show_on_start(false, args(&[])));
        assert!(!should_show_on_start(true, args(&["=--show-after-update"])));
    }
}
