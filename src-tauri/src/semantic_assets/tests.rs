//! `semantic_assets` 的单元测试：清单校验、URL 白名单、原子落盘与并发闸门。
//!
//! 网络那一段全部走本机回环（与 `updates/tests.rs` 的 `real_http_download_...` 同一套做法），
//! 不打官方服务器；要验真渠道那份清单请跑文件末尾那条 `#[ignore]`。

use super::*;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// 会碰进程级全局（闸门、失败原因）的测试共用这把锁：Rust 默认并行跑测试，
/// 不串行就会互相看见对方的状态，变成偶尔红的假失败。
static GLOBAL_STATE: Mutex<()> = Mutex::new(());

fn sha(text: &[u8]) -> String {
    format!("{:x}", Sha256::digest(text))
}

fn asset_url(name: &str) -> String {
    format!("https://community-no-update.invalid{DOWNLOAD_PATH}semantic/{MODEL_ID}/{name}")
}

fn entry(name: &str, bytes: &[u8]) -> FileEntry {
    FileEntry {
        name: name.to_string(),
        url: asset_url(name),
        sha256: sha(bytes),
        byte_length: bytes.len() as u64,
    }
}

fn valid_files() -> Vec<FileEntry> {
    vec![
        entry(ONNX_FILE, b"model-bytes"),
        entry(DYLIB_FILE, b"dll-bytes"),
        entry(TOKENIZER_FILE, b"tokenizer-bytes"),
    ]
}

fn manifest_body(files: &[FileEntry], product: &str, model: &str, ok: bool) -> String {
    let items: Vec<String> = files
        .iter()
        .map(|file| {
            format!(
                "{{\"name\":\"{}\",\"url\":\"{}\",\"sha256\":\"{}\",\"byteLength\":{}}}",
                file.name, file.url, file.sha256, file.byte_length
            )
        })
        .collect();
    format!(
        "{{\"ok\":{},\"product\":\"{product}\",\"model\":\"{model}\",\"files\":[{}]}}",
        ok,
        items.join(",")
    )
}

/// 一份完全合格的清单（顺序故意打乱：校验必须按角色取，不能按下标取）。
fn valid_body() -> String {
    manifest_body(&valid_files(), "pometodo", MODEL_ID, true)
}

/// 本机回环服务器上的一份应答。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Case {
    Ok,
    /// 声明的大小对、正文被截断。
    Truncated,
    /// 大小对、但正文不是清单那一份。
    WrongBytes,
    /// 不带 `Content-Length`、正文比清单声明的还长：必须在读流里中止。
    OverSized,
    /// 带 `Content-Length` 但与清单不符。
    WrongLength,
}

/// 起一个只在本机回环上应答的一次性服务器：按请求路径在 `bodies` 里找正文。
/// `hits` 记录被请求了几次（用来证明「已经在那儿的文件根本没有再敲服务器的门」）。
fn serve(case: Case, bodies: HashMap<&'static str, Vec<u8>>, hits: Arc<AtomicUsize>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            hits.fetch_add(1, Ordering::AcqRel);
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                let mut byte = [0u8; 1];
                match stream.read(&mut byte) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => request.push(byte[0]),
                }
                if request.len() > 16384 {
                    break;
                }
            }
            let requested = String::from_utf8_lossy(&request)
                .split_whitespace()
                .nth(1)
                .unwrap_or_default()
                .trim_start_matches('/')
                .to_string();
            let Some(full) = bodies
                .iter()
                .find(|(name, _)| **name == requested)
                .map(|(_, bytes)| bytes.clone())
            else {
                let _ = stream.write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
                continue;
            };
            let body = match case {
                Case::Ok | Case::WrongBytes | Case::WrongLength => full.clone(),
                Case::Truncated => full[..full.len() / 2].to_vec(),
                Case::OverSized => [full.as_slice(), b"extra-bytes-beyond-the-manifest"].concat(),
            };
            let head = match case {
                Case::OverSized => "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_string(),
                Case::Truncated => format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    full.len()
                ),
                Case::WrongLength => format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    full.len() + 7
                ),
                _ => format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                ),
            };
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    });
    base
}

fn loopback_client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap()
}

/// 把清单里那条的下载地址换成本机回环。只有这条私有测试会绕过生产 URL 校验，
/// 口径与 `updates/tests.rs` 里 `manifest.download_url = url` 完全一致。
fn point_at(target: &mut FileEntry, base: &str) {
    target.url = format!("{base}{}", target.name);
}

fn model_home(app_data: &Path) -> std::path::PathBuf {
    model_dir(app_data)
}

fn bodies_of(files: &[FileEntry]) -> HashMap<&'static str, Vec<u8>> {
    // 服务器只认这三个名字，所以键取自 `REQUIRED_FILES`。
    let wanted: HashMap<String, Vec<u8>> = files
        .iter()
        .map(|file| {
            let bytes = match file.name.as_str() {
                ONNX_FILE => b"model-bytes".to_vec(),
                TOKENIZER_FILE => b"tokenizer-bytes".to_vec(),
                _ => b"dll-bytes".to_vec(),
            };
            (file.name.clone(), bytes)
        })
        .collect();
    REQUIRED_FILES
        .iter()
        .filter_map(|name| wanted.get(*name).cloned().map(|bytes| (*name, bytes)))
        .collect()
}

#[test]
fn manifest_accepts_our_own_three_files_and_pins_download_order() {
    let plan = parse_manifest(&valid_body()).expect("合格清单被拒了");
    assert_eq!(plan.len(), 3);
    // dll 必须排在最前：模型目录「看起来齐了」的那一刻 dll 已经在位（见模块头那条顺序约束）。
    assert_eq!(
        plan.iter().map(|file| file.name.as_str()).collect::<Vec<_>>(),
        vec![DYLIB_FILE, ONNX_FILE, TOKENIZER_FILE]
    );
    assert!(allowed_asset_url(&asset_url(ONNX_FILE), ONNX_FILE));
    assert_eq!(
        manifest_url(),
        format!("https://community-no-update.invalid{DOWNLOAD_PATH}semantic/{MODEL_ID}/manifest.json")
    );
    // BOM 与 Windows 上常见的行尾空白都不该把清单读坏。
    assert!(parse_manifest(&format!("\u{feff}{}", valid_body())).is_ok());
}

#[test]
fn manifest_rejects_cross_channel_foreign_and_malformed_entries() {
    let oversized_body = {
        let mut text = valid_body();
        text.push_str(&" ".repeat(MAX_MANIFEST_BYTES));
        text
    };
    let other_channel = {
        let mut files = valid_files();
        let other = if DOWNLOAD_PATH.starts_with("/downloads/pometodo/byok/") {
            "/downloads/pometodo/releases/"
        } else {
            "/downloads/pometodo/byok/releases/"
        };
        for file in files.iter_mut() {
            file.url = format!("https://community-no-update.invalid{other}semantic/{MODEL_ID}/{}", file.name);
        }
        manifest_body(&files, "pometodo", MODEL_ID, true)
    };
    let name_mismatch = {
        let mut files = valid_files();
        files[0].url = asset_url("something-else.onnx");
        manifest_body(&files, "pometodo", MODEL_ID, true)
    };
    let missing_field = r#"{"ok":true,"product":"pometodo","model":"x"}"#;
    let cases = [
        // 少一件／多一件／同一件两次。
        manifest_body(&valid_files()[..2], "pometodo", MODEL_ID, true),
        {
            let mut files = valid_files();
            files.push(entry("evil.bin", b"e"));
            manifest_body(&files, "pometodo", MODEL_ID, true)
        },
        {
            let files = vec![
                entry(ONNX_FILE, b"m"),
                entry(ONNX_FILE, b"m"),
                entry(DYLIB_FILE, b"d"),
            ];
            manifest_body(&files, "pometodo", MODEL_ID, true)
        },
        // 产品／模型 id／ok 位不对。
        manifest_body(&valid_files(), "pometype", MODEL_ID, true),
        manifest_body(&valid_files(), "pometodo", "some-other-model-v9", true),
        manifest_body(&valid_files(), "pometodo", MODEL_ID, false),
        // sha 不是 64 位十六进制。
        {
            let mut files = valid_files();
            files[0].sha256 = "bad".into();
            manifest_body(&files, "pometodo", MODEL_ID, true)
        },
        {
            let mut files = valid_files();
            files[0].sha256 = format!("{}z", &sha(b"model-bytes")[..63]);
            manifest_body(&files, "pometodo", MODEL_ID, true)
        },
        // 大小越界：0、以及每件各自的上限之外。
        {
            let mut files = valid_files();
            files[0].byte_length = 0;
            manifest_body(&files, "pometodo", MODEL_ID, true)
        },
        over_cap(ONNX_FILE, MAX_MODEL_BYTES),
        over_cap(TOKENIZER_FILE, MAX_TOKENIZER_BYTES),
        over_cap(DYLIB_FILE, MAX_DYLIB_BYTES),
        // 清单本身超长／根本不是 JSON／缺必需字段。
        oversized_body,
        "not json at all".to_string(),
        String::new(),
        missing_field.to_string(),
        // 文件名与路径最后一段不符：想借合法名字往别的路径下东西。
        name_mismatch,
        // 另一个渠道的路径（official／byok 各走各的目录）。
        other_channel,
    ];
    for body in cases {
        assert!(
            parse_manifest(&body).is_err(),
            "接受了畸形清单：{body}"
        );
    }
    // 各件正好落在自己的上限内仍然合格：上限不是按体积一刀切地拒绝。
    for (name, cap) in [
        (ONNX_FILE, MAX_MODEL_BYTES),
        (TOKENIZER_FILE, MAX_TOKENIZER_BYTES),
        (DYLIB_FILE, MAX_DYLIB_BYTES),
    ] {
        let mut files = valid_files();
        let target = files.iter_mut().find(|item| item.name == name).unwrap();
        target.byte_length = cap;
        assert!(
            parse_manifest(&manifest_body(&files, "pometodo", MODEL_ID, true)).is_ok(),
            "{name} 等于自己的上限 {cap} 时被误拒"
        );
    }
}

/// 某一件的 `byteLength` 报得比它自己的上限还大。
fn over_cap(name: &str, cap: u64) -> String {
    let mut files = valid_files();
    let target = files.iter_mut().find(|item| item.name == name).unwrap();
    target.byte_length = cap + 1;
    manifest_body(&files, "pometodo", MODEL_ID, true)
}

#[test]
fn executable_is_refused_on_both_sides_of_the_rule() {
    // 1) 模型清单里塞一个 `.exe` 名字 → 必需三件套之外，直接拒。
    let mut files = valid_files();
    files[2].name = "setup.exe".into();
    files[2].url = asset_url("setup.exe");
    assert!(parse_manifest(&manifest_body(&files, "pometodo", MODEL_ID, true)).is_err());
    // 2) 模型地址指到安装包也不收：三条名字是白名单，`.exe` 不在其中。
    assert!(!allowed_asset_url(
        &format!("https://community-no-update.invalid{DOWNLOAD_PATH}0.2.0/PomeTodo-setup.exe"),
        ONNX_FILE
    ));
    // 3) 安装包那一条本次一个字都没改：它的「路径必须以 `.exe` 结尾」与
    //    「installer_type 必须是 nsis」两道仍在原处，且由 `updates/tests.rs` 逐字钉住。
    let updates = include_str!("../updates.rs");
    assert!(updates.contains(r#"url.path().ends_with(".exe")"#));
    assert!(updates.contains(r#"manifest.installer_type != "nsis""#));
}

#[test]
fn url_rules_reject_every_unsafe_shape() {
    for url in [
        "http://community-no-update.invalid/downloads/pometodo/releases/semantic/x/model.onnx",
        "https://evil.example/downloads/pometodo/releases/semantic/x/model.onnx",
        "https://community-no-update.invalid:8443/downloads/pometodo/releases/semantic/x/model.onnx",
        "https://user:password@community-no-update.invalid/downloads/pometodo/releases/semantic/x/model.onnx",
        "https://community-no-update.invalid/downloads/pometodo/releases/semantic/x/model.onnx?redirect=evil",
        "https://community-no-update.invalid/downloads/pometodo/releases/semantic/x/model.onnx#cut",
        "https://community-no-update.invalid/downloads/pometodo/releases/semantic/x/a%2fonnx",
        "https://community-no-update.invalid/downloads/pometodo/releases/semantic/../evil/model.onnx",
        "https://community-no-update.invalid/downloads/pometype/releases/semantic/x/model.onnx",
        "https://community-no-update.invalid/downloads/pometodo/releases/model.onnx",
        // 同站但换到别的模型目录：只有本模型 id 那一段路径可用。
        "https://community-no-update.invalid/downloads/pometodo/releases/semantic/other-v2/model.onnx",
    ] {
        assert!(!allowed_asset_url(url, "model.onnx"), "放行了不安全 URL：{url}");
    }
}

#[test]
fn hash_mismatch_or_truncated_or_oversized_leaves_no_partial_file() {
    for case in [
        Case::WrongBytes,
        Case::Truncated,
        Case::OverSized,
        Case::WrongLength,
    ] {
        let hits = Arc::new(AtomicUsize::new(0));
        let mut bodies = HashMap::new();
        bodies.insert(ONNX_FILE, b"model-bytes".to_vec());
        let base = serve(case, bodies, Arc::clone(&hits));
        let folder = tempfile::tempdir().unwrap();
        let dir = model_home(folder.path());
        std::fs::create_dir_all(&dir).unwrap();
        let mut target = entry(ONNX_FILE, b"model-bytes");
        if case == Case::WrongBytes {
            // 清单要的是另一份内容：sha 与服务器吐的对不上。
            target.sha256 = sha(b"absolutely different bytes");
        }
        point_at(&mut target, &base);
        let outcome = run_plan(&loopback_client(), &[target], &dir);
        assert!(outcome.is_err(), "{case:?} 被当成了成功");
        assert_eq!(hits.load(Ordering::Acquire), 1, "{case:?} 请求次数不符");
        assert!(!dir.join(ONNX_FILE).exists(), "{case:?} 留下了正式文件");
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|item| item.file_name())
            .collect();
        assert!(leftovers.is_empty(), "{case:?} 留下了半成品：{leftovers:?}");
    }
}

#[test]
fn verified_files_are_never_downloaded_again() {
    let hits = Arc::new(AtomicUsize::new(0));
    let base = serve(Case::Ok, HashMap::new(), Arc::clone(&hits));
    let folder = tempfile::tempdir().unwrap();
    let dir = model_home(folder.path());
    std::fs::create_dir_all(&dir).unwrap();
    let mut plan = valid_files();
    for file in plan.iter_mut() {
        std::fs::write(dir.join(&file.name), name_to_bytes(&file.name)).unwrap();
        point_at(file, &base);
    }
    assert_eq!(
        run_plan(&loopback_client(), &plan, &dir).unwrap(),
        0,
        "三件都在且都合格却仍重下"
    );
    assert_eq!(
        hits.load(Ordering::Acquire),
        0,
        "已就绪的文件仍去敲了服务器的门"
    );
    // 落点必须就是 `resolve_home` 认的那个目录，否则下完也读不到。
    assert_eq!(resolve_home(Some(folder.path())), Some(dir));
}

#[test]
fn only_the_missing_or_wrong_pieces_are_redownloaded() {
    let hits = Arc::new(AtomicUsize::new(0));
    let files = valid_files();
    let base = serve(Case::Ok, bodies_of(&files), Arc::clone(&hits));
    let folder = tempfile::tempdir().unwrap();
    let dir = model_home(folder.path());
    std::fs::create_dir_all(&dir).unwrap();
    // dll 与 model 原样摆好（跳过），tokenizer 放一份错的（补下替换）。
    std::fs::write(dir.join(DYLIB_FILE), b"dll-bytes").unwrap();
    std::fs::write(dir.join(ONNX_FILE), b"model-bytes").unwrap();
    std::fs::write(dir.join(TOKENIZER_FILE), b"stale garbage").unwrap();
    let mut plan = valid_files();
    for file in plan.iter_mut() {
        point_at(file, &base);
    }
    assert_eq!(run_plan(&loopback_client(), &plan, &dir).unwrap(), 1);
    assert_eq!(hits.load(Ordering::Acquire), 1, "只缺一件就不该敲两次门");
    assert_eq!(
        std::fs::read(dir.join(TOKENIZER_FILE)).unwrap(),
        b"tokenizer-bytes"
    );
    assert_eq!(resolve_home(Some(folder.path())), Some(dir));
}

#[test]
fn good_bytes_land_atomically_and_a_stale_part_is_replaced() {
    let hits = Arc::new(AtomicUsize::new(0));
    let base = serve(Case::Ok, bodies_of(&valid_files()), Arc::clone(&hits));
    let folder = tempfile::tempdir().unwrap();
    let dir = model_home(folder.path());
    std::fs::create_dir_all(&dir).unwrap();
    // 上一轮崩在这里留下的半成品：必须被删掉重下，绝不拿它去 rename。
    std::fs::write(dir.join(format!("{ONNX_FILE}.part")), b"half a file").unwrap();
    let mut target = entry(ONNX_FILE, b"model-bytes");
    point_at(&mut target, &base);
    assert_eq!(run_plan(&loopback_client(), &[target], &dir).unwrap(), 1);
    assert_eq!(std::fs::read(dir.join(ONNX_FILE)).unwrap(), b"model-bytes");
    assert!(!dir.join(format!("{ONNX_FILE}.part")).exists());
    assert_eq!(hits.load(Ordering::Acquire), 1);
    // 校验没过的那一份绝不会占用正式名字：目录里只有一个文件，就是刚下好的这份。
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
}

#[test]
fn concurrent_prepares_are_serialised_behind_one_gate() {
    let _serial = GLOBAL_STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    // 闸门语义：并发进来八次只许有一个真的开始下，其余立刻拿到「正在准备中」那份结果。
    let gate = Arc::new(std::sync::Barrier::new(8));
    let claimed: Vec<Option<()>> = (0..8)
        .map(|_| {
            let gate = Arc::clone(&gate);
            std::thread::spawn(move || {
                gate.wait();
                claim_run().map(|guard| {
                    std::thread::sleep(Duration::from_millis(60));
                    drop(guard);
                })
            })
        })
        .collect::<Vec<_>>()
        .into_iter()
        .map(|handle| handle.join().unwrap().map(|_| ()))
        .collect();
    assert_eq!(
        claimed.iter().filter(|claim| claim.is_some()).count(),
        1,
        "同时开始下载的不止一份"
    );
    // 闸门放开后下一次还能进来：一次失败不该把这台机器永久锁死。
    let holding = claim_run();
    assert!(holding.is_some());
    if std::env::var_os("POMETODO_SEMANTIC_HOME").is_none() {
        // 握着闸门期间「正在准备中」能被状态命令看到，而且这时不把旧的失败原因摆出去。
        set_last_failure(Some("上一次没下下来".into()));
        let snapshot = report(None);
        assert_eq!(snapshot.prepare_state, "preparing");
        assert_eq!(snapshot.prepare_reason, None);
        assert!(!snapshot.model_ready);
    }
    drop(holding);
    set_last_failure(None);
    if std::env::var_os("POMETODO_SEMANTIC_HOME").is_none() {
        assert_eq!(report(None).prepare_state, "none");
        set_last_failure(Some("网络不通".into()));
        let failed = report(None);
        assert_eq!(failed.prepare_state, "failed");
        assert_eq!(failed.prepare_reason.as_deref(), Some("网络不通"));
        set_last_failure(None);
    }
    assert!(claim_first_attempt(), "第一次准备应当被放行");
    assert!(!claim_first_attempt(), "一个进程只自动准备一次的闸没关上");
}

#[test]
fn offline_and_broken_server_never_look_ready() {
    let _serial = GLOBAL_STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    // 断网／超时／404 全都只是「没有模型」：不 panic、不谎报就绪，与今天的退路一致。
    let folder = tempfile::tempdir().unwrap();
    let snapshot = report(Some(folder.path()));
    assert!(!snapshot.model_ready);
    if std::env::var_os("POMETODO_SEMANTIC_HOME").is_none() {
        assert_eq!(snapshot.prepare_state, "none");
    }
    // 一个已经没人听的端口（连接直接被拒）。
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let dead = format!("http://{}/", listener.local_addr().unwrap());
    drop(listener);
    let dir = model_home(folder.path());
    std::fs::create_dir_all(&dir).unwrap();
    let mut target = entry(ONNX_FILE, b"model-bytes");
    point_at(&mut target, &dead);
    assert!(run_plan(&loopback_client(), &[target], &dir).is_err());
    assert!(!dir.join(ONNX_FILE).exists());
    assert_eq!(resolve_home(Some(folder.path())), None);
}

fn name_to_bytes(name: &str) -> Vec<u8> {
    match name {
        ONNX_FILE => b"model-bytes".to_vec(),
        TOKENIZER_FILE => b"tokenizer-bytes".to_vec(),
        _ => b"dll-bytes".to_vec(),
    }
}

/// 真渠道那一段不在自动测试里跑（不许打生产服务器）。开发侧要验通不通就手动跑：
/// `cargo test --manifest-path src-tauri/Cargo.toml --lib --offline --locked -- --ignored`
#[test]
#[ignore = "会访问官方下载渠道，只在开发侧手动核对清单时用"]
fn live_channel_manifest_matches_the_three_pinned_files() {
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let mut response = http.get(manifest_url()).send().expect("模型清单取不到");
    assert!(response.status().is_success(), "清单服务回了 {}", response.status());
    let mut text = String::new();
    response.read_to_string(&mut text).expect("清单读不完");
    let plan = parse_manifest(&text).expect("清单不合格");
    for file in plan {
        println!("{} {} 字节 sha {}", file.name, file.byte_length, file.sha256);
    }
}
