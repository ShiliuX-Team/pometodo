use pometodo_core::{attachments::AttachmentStore, local::LocalStorage, store::TodoRepository};
use std::fs;

#[test]
fn local_files_use_original_names_without_changing_ids() {
    let temp = tempfile::tempdir().unwrap();
    let storage = LocalStorage::open(temp.path()).unwrap();
    let store = storage.attachment_store().unwrap();
    let a = store.save_file_with_meta(b"first", "报价.pdf").unwrap();
    let b = store.save_file_with_meta(b"second", "报价.pdf").unwrap();
    assert_ne!(a, b);
    assert_eq!(store.path_for(&a).unwrap().file_name().unwrap(), "报价.pdf");
    assert_eq!(
        store.path_for(&b).unwrap().file_name().unwrap(),
        "报价 (2).pdf"
    );
    assert_eq!(store.read_bytes(&a).unwrap(), b"first");
    drop(storage);
    let reopened = LocalStorage::open(temp.path()).unwrap();
    assert_eq!(
        reopened.attachment_store().unwrap().read_bytes(&b).unwrap(),
        b"second"
    );
}

#[test]
fn legacy_upgrade_keeps_ids_and_saves_recoverable_before_images() {
    let temp = tempfile::tempdir().unwrap();
    drop(TodoRepository::open(&temp.path().join("pometodo.sqlite")).unwrap());
    let legacy = AttachmentStore::open(&temp.path().join("attachments")).unwrap();
    let a = legacy
        .save_file_with_meta(b"old first", "合同.pdf")
        .unwrap();
    let b = legacy
        .save_file_with_meta(b"old second", "合同.pdf")
        .unwrap();
    let storage = LocalStorage::open(temp.path()).unwrap();
    let store = storage.attachment_store().unwrap();
    let mut actual = vec![
        store
            .path_for(&a)
            .unwrap()
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_string(),
        store
            .path_for(&b)
            .unwrap()
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_string(),
    ];
    actual.sort();
    let mut expected = vec!["合同.pdf".to_string(), "合同 (2).pdf".to_string()];
    expected.sort();
    assert_eq!(actual, expected);
    assert_eq!(store.read_bytes(&b).unwrap(), b"old second");
    assert!(!temp.path().join("attachments").join(&a).exists());
    assert!(fs::read_dir(storage.backup_directory()).unwrap().any(|e| e
        .unwrap()
        .path()
        .extension()
        .is_some_and(|e| e == "zip")));
    assert!(fs::read_dir(temp.path()).unwrap().any(|e| e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with("pometodo-before-attachment-names-v12-")));
}

#[test]
fn png_conversion_keeps_source_stem_and_truthful_extension() {
    let temp = tempfile::tempdir().unwrap();
    let storage = LocalStorage::open(temp.path()).unwrap();
    let store = storage.attachment_store().unwrap();
    let id = store
        .save_png_named(b"\x89PNG\r\n\x1a\nsynthetic", Some("现场照片.JPG"))
        .unwrap();
    assert_eq!(
        store.path_for(&id).unwrap().file_name().unwrap(),
        "现场照片.png"
    );
    assert_eq!(store.metadata().unwrap()[&id].name, "现场照片.png");
    assert!(store.save_png_named(b"invalid", Some("照片.jpg")).is_err());
}

#[test]
fn originals_collisions_and_reopen_preserve_task_sync_and_upgrade_backup_restores() {
    use pometodo_core::{backup, models::TodoDraft};
    let temp = tempfile::tempdir().unwrap();
    let profile = temp.path().join("legacy");
    fs::create_dir(&profile).unwrap();
    let mut repo = TodoRepository::open(&profile.join("pometodo.sqlite")).unwrap();
    let store = AttachmentStore::open(&profile.join("attachments")).unwrap();
    let mut ids = Vec::new();
    for (name, data) in [
        ("合同.pdf", b"one".as_slice()),
        ("合同.pdf", b"two".as_slice()),
        ("合同 (2).pdf", b"natural two".as_slice()),
    ] {
        ids.push(store.save_file_with_meta(data, name).unwrap());
    }
    repo.create(TodoDraft {
        repeat: None,
        title: "虚构验收任务".into(),
        customer_name: String::new(),
        category: String::new(),
        note: String::new(),
        received_at: "2026-10-16T00:00:00Z".into(),
        due_at: None,
        reminder_at: None,
        start_at: None,
        steps: None,
        completed_step_id: None,
        attachment_paths: ids.clone(),
    })
    .unwrap();
    let before = serde_json::to_value(repo.list_for_sync(None).unwrap()).unwrap();
    drop(repo);
    drop(store);
    let mut storage = LocalStorage::open(&profile).unwrap();
    assert_eq!(
        serde_json::to_value(storage.repo.list_for_sync(None).unwrap()).unwrap(),
        before
    );
    let folder = &storage.locations.screenshot_directory;
    assert!(folder.join("合同.pdf").is_file());
    assert!(folder.join("合同 (2).pdf").is_file());
    assert!(folder.join("合同 (3).pdf").is_file());
    let upgrade_zip = fs::read_dir(storage.backup_directory())
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "zip"))
        .unwrap();
    let mut restored = LocalStorage::open(&temp.path().join("restored")).unwrap();
    backup::import_backup(&mut restored, backup::prepare_backup(&upgrade_zip).unwrap()).unwrap();
    let restored_ids = &restored.repo.list().unwrap()[0].attachment_paths;
    for (id, expected) in restored_ids.iter().zip([
        b"one".as_slice(),
        b"two".as_slice(),
        b"natural two".as_slice(),
    ]) {
        assert_eq!(
            restored.attachment_store().unwrap().read_bytes(id).unwrap(),
            expected
        );
    }
    storage
        .change_directory("storage", &temp.path().join("moved"))
        .unwrap();
    drop(storage);
    let reopened = LocalStorage::open(&profile).unwrap();
    assert_eq!(
        serde_json::to_value(reopened.repo.list_for_sync(None).unwrap()).unwrap(),
        before
    );
    assert!(reopened
        .locations
        .screenshot_directory
        .join("合同 (3).pdf")
        .is_file());
}

#[test]
fn migration_keeps_original_metadata_for_files_already_missing_locally() {
    let temp = tempfile::tempdir().unwrap();
    drop(TodoRepository::open(&temp.path().join("pometodo.sqlite")).unwrap());
    let store = AttachmentStore::open(&temp.path().join("attachments")).unwrap();
    let id = store
        .save_file_with_meta(b"gone", "云端还有名称.pdf")
        .unwrap();
    fs::remove_file(store.path_for(&id).unwrap()).unwrap();
    drop(store);
    let storage = LocalStorage::open(temp.path()).unwrap();
    let store = storage.attachment_store().unwrap();
    assert!(store.path_for(&id).is_err());
    assert_eq!(store.metadata().unwrap()[&id].name, "云端还有名称.pdf");
    assert_eq!(store.metadata().unwrap()[&id].size, 4);
}
