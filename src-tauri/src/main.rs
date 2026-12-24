#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if pometodo_desktop_lib::selection_worker_entry() { return; }
    pometodo_desktop_lib::run();
}
