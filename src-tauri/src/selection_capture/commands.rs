use super::{allowed_action, require_session, windows, SelectionState};
use pometodo_core::{
    models::{TodoDraft, TodoTask},
    selection_capture::{SelectionAction, SelectionCapturePreferences},
};
use std::sync::atomic::Ordering;
use tauri::{Manager, WebviewWindow};

fn require_window(window: &WebviewWindow, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&window.label()) {
        Ok(())
    } else {
        Err("此窗口不能执行划词操作".into())
    }
}
fn require_mode(app: &tauri::AppHandle, expected: &str) -> Result<(), String> {
    if *app
        .state::<SelectionState>()
        .mode
        .lock()
        .map_err(|_| "划词状态不可用")?
        != expected
    {
        return Err("划词操作已变化，请重新打开".into());
    }
    Ok(())
}
// Validate and apply in the UI dispatch itself; a queued old selection must not reopen a window.
pub(super) fn on_ui<T:Send+'static>(app: &tauri::AppHandle, action: impl FnOnce(tauri::AppHandle) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let handle = app.clone();
    app.run_on_main_thread(move || { let _ = tx.send(action(handle)); }).map_err(|_| "窗口状态不可用")?;
    rx.recv().map_err(|_| "窗口状态不可用")?
}
#[tauri::command]
pub fn pometodo_selection_snapshot(
    app: tauri::AppHandle,
    window: WebviewWindow,
) -> Result<super::Snapshot, String> {
    require_window(&window, &["main", windows::TOOLBAR, windows::CARD])?;
    let result = super::snapshot(&app);
    if window.label() != "main" {
        let mut info = super::protocol::TraceInfo::new(super::protocol::TraceCode::ViewSnapshot, result.as_ref().ok().and_then(|s|s.capture.as_ref().map(|c|c.id)).unwrap_or(0));
        info.stage = if window.label() == windows::TOOLBAR {1} else {2};
        info.result = if result.is_ok() {1} else {-1};
        super::journal::record(&app, info);
    }
    result
}
#[tauri::command]
pub async fn pometodo_selection_preferences(
    app: tauri::AppHandle,
    window: WebviewWindow,
    preferences: Option<SelectionCapturePreferences>,
) -> Result<super::Snapshot, String> {
    require_window(&window, &["main"])?;
    if let Some(preferences) = preferences {
        crate::commands::with_storage(app.clone(), move |storage| {
            storage.repo.set_selection_capture_preferences(preferences)
        })
        .await?;
        super::refresh(&app)?;
    }
    super::snapshot(&app)
}
#[tauri::command]
pub fn pometodo_selection_open(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    action: SelectionAction,
) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR, windows::CARD])?;
    require_session(&app, epoch, id)?;
    if !allowed_action(&app, action) {
        return Err("这个划词按钮已隐藏".into());
    }
    if action == SelectionAction::Copy {
        return copy(&app, epoch, id);
    }
    if action == SelectionAction::ReadAloud {
        start_speech(&app,epoch,id,false)?;
        return Ok(());
    }
    let state = app.state::<SelectionState>();
    if state.busy.load(Ordering::SeqCst) {
        return Err("正在处理，请稍候".into());
    }
    *state.mode.lock().map_err(|_| "划词状态不可用")? = match action {
        SelectionAction::Generate => "generate",
        SelectionAction::Append => "append",
        SelectionAction::Translate => "translate",
        SelectionAction::ReadAloud => "readAloud",
        _ => "quiet",
    }
    .into();
    super::pause(&app, true);
    if let Some(w) = app.get_webview_window(windows::TOOLBAR) {
        let _ = w.hide();
    }
    windows::present(&app, windows::CARD, 438.0, 320.0, true)?;
    super::changed(&app);
    Ok(())
}
fn copy(app: &tauri::AppHandle, epoch: u64, id: u64) -> Result<(), String> {
    let capture = require_session(app, epoch, id)?;
    let _guard = super::clipboard_gate::acquire()?;
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_text(capture.text))
        .map_err(|_| "复制未完成，请重试".to_string())?;
    drop(_guard);
    // Only the copied selection may close. A late clipboard result must not
    // dismiss a newer toolbar, card or success receipt. Audio keeps playing.
    let _=on_ui(app,move|app|{
        if require_session(&app,epoch,id).is_ok()&&require_mode(&app,"toolbar").is_ok(){super::clear_ui(&app);}
        Ok(())
    });
    Ok(())
}
#[tauri::command]
pub fn pometodo_selection_copy(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    text: Option<String>,
) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR, windows::CARD])?;
    require_session(&app, epoch, id)?;
    if let Some(text) = text {
        require_window(&window, &[windows::CARD])?;
        if text.is_empty() || text.chars().count() > 20000 {
            return Err("复制内容无效或过长".into());
        }
        let _guard = super::clipboard_gate::acquire()?;
        arboard::Clipboard::new()
            .and_then(|mut c| c.set_text(text))
            .map_err(|_| "复制未完成，请重试".into())
    } else {
        copy(&app, epoch, id)
    }
}
#[tauri::command]
pub fn pometodo_selection_dismiss(
    app: tauri::AppHandle,
    window: WebviewWindow,
    escape: bool,
) -> Result<bool, String> {
    require_window(&window, &[windows::TOOLBAR, windows::CARD])?;
    let state = app.state::<SelectionState>();
    if state.busy.load(Ordering::SeqCst) {
        return Ok(false);
    }
    if escape && state.pinned.load(Ordering::SeqCst) {
        return Ok(false);
    }
    super::clear(&app);
    Ok(true)
}
#[tauri::command]
pub fn pometodo_selection_pin(
    app: tauri::AppHandle,
    window: WebviewWindow,
    pinned: bool,
) -> Result<(), String> {
    require_window(&window, &[windows::CARD])?;
    window
        .set_always_on_top(pinned)
        .map_err(|_| "置顶状态修改失败")?;
    app.state::<SelectionState>()
        .pinned
        .store(pinned, Ordering::SeqCst);
    super::changed(&app);
    Ok(())
}
#[tauri::command]
pub fn pometodo_selection_resize(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR, windows::CARD])?;
    if !width.is_finite() || width < 25.0 || !height.is_finite() || height < 25.0 || height > 10_000.0 {
        return Err("浮窗尺寸无效".into());
    }
    let label = window.label().to_owned();
    on_ui(&app, move |app| {
    require_session(&app, epoch, id)?;
    let window = app.get_webview_window(&label).ok_or("划词浮窗未准备好")?;
    let mode = app
        .state::<SelectionState>()
        .mode
        .lock()
        .map_err(|_| "划词状态不可用")?
        .clone();
    if (window.label() == windows::TOOLBAR && mode != "toolbar")
        || (window.label() == windows::CARD
            && !["generate", "append", "translate", "readAloud"].contains(&mode.as_str()))
        || (window.label() == windows::CARD && !window.is_visible().unwrap_or(false))
    {
        return Err("划词浮窗已收起".into());
    }
    super::journal::record(&app, super::protocol::TraceInfo::new(super::protocol::TraceCode::ViewMeasured, id));
    if label == windows::TOOLBAR {
        windows::prepare(&app, &label, width, height)?;
        app.state::<SelectionState>().measured_id.store(id, Ordering::SeqCst);
        Ok(())
    } else { windows::present(&app, &label, width, height, false) }
    })
}
#[tauri::command]
pub fn pometodo_selection_present(app: tauri::AppHandle, window: WebviewWindow, epoch: u64, id: u64) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR])?;
    on_ui(&app, move |app| {
        require_session(&app, epoch, id)?;
        require_mode(&app, "toolbar")?;
        let state = app.state::<SelectionState>();
        if state.measured_id.load(Ordering::SeqCst) != id || state.last_id.load(Ordering::SeqCst) != id {
            return Err("选区已失效".into());
        }
        if windows::show_toolbar(&app)? {
            super::journal::record(&app, super::protocol::TraceInfo::new(super::protocol::TraceCode::WindowShown, id));
        }
        Ok(())
    })
}
#[tauri::command]
pub fn pometodo_selection_receipt_present(app:tauri::AppHandle,window:WebviewWindow,id:u64,width:f64,height:f64)->Result<(),String>{
    require_window(&window,&[windows::TOOLBAR])?;
    if !width.is_finite()||!height.is_finite()||width<1.0||height<1.0||width>1000.0||height>1000.0{return Err("浮窗尺寸无效".into());}
    on_ui(&app,move|app|{
        let receipt=app.state::<SelectionState>().receipts.lock().map_err(|_|"划词状态不可用")?.snapshot().filter(|p|p.id==id).ok_or("提示已失效")?;
        windows::prepare_receipt(&app,receipt.anchor,width,height)?;windows::show_toolbar(&app)?;Ok(())
    })
}
#[tauri::command]
pub fn pometodo_selection_receipt_dismiss(app:tauri::AppHandle,window:WebviewWindow,id:u64)->Result<(),String>{
    require_window(&window,&[windows::TOOLBAR])?;
    on_ui(&app,move|app|{
        let matched=app.state::<SelectionState>().receipts.lock().map_err(|_|"划词状态不可用")?.dismiss(id);
        if matched {if let Some(window)=app.get_webview_window(windows::TOOLBAR){let _=window.hide();}super::changed(&app);}
        Ok(())
    })
}
#[tauri::command]
pub async fn pometodo_selection_exclude(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR])?;
    let capture = require_session(&app, epoch, id)?;
    crate::commands::with_storage(app.clone(), move |storage| {
        let mut p = storage.repo.selection_capture_preferences()?;
        p.excluded_apps.push(capture.app);
        storage.repo.set_selection_capture_preferences(p)
    })
    .await?;
    super::clear(&app);
    super::refresh(&app)
}
#[tauri::command]
pub fn pometodo_selection_settings(
    app: tauri::AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    require_window(&window, &[windows::TOOLBAR])?;
    super::clear(&app);
    crate::window_geometry::show_main_window(&app)?;
    use tauri::Emitter;
    app.emit_to("main", "pometodo-selection-open-settings", ())
        .map_err(|_| "未能打开划词设置".into())
}

struct Busy(tauri::AppHandle);
impl Drop for Busy {
    fn drop(&mut self) {
        self.0
            .state::<SelectionState>()
            .busy
            .store(false, Ordering::SeqCst);
    }
}
fn begin(app: &tauri::AppHandle) -> Result<Busy, String> {
    app.state::<SelectionState>()
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "正在处理，请勿重复操作")?;
    Ok(Busy(app.clone()))
}
#[tauri::command]
pub async fn pometodo_selection_recognize(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
) -> Result<Vec<serde_json::Value>, String> {
    require_window(&window, &[windows::CARD])?;
    let capture = require_session(&app, epoch, id)?;
    let _busy = begin(&app)?;
    require_mode(&app, "generate")?;
    let result = crate::clipboard::recognize_capture_text(app.clone(), capture.text).await?;
    require_session(&app, epoch, id)?;
    Ok(result)
}
#[tauri::command]
pub async fn pometodo_selection_save(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    drafts: Vec<TodoDraft>,
) -> Result<Vec<TodoTask>, String> {
    require_window(&window, &[windows::CARD])?;
    let capture=require_session(&app, epoch, id)?;
    let _busy = begin(&app)?;
    require_mode(&app, "generate")?;
    if drafts.is_empty() || drafts.len() > 20 {
        return Err("一次可保存1至20条待办".into());
    }
    let saved = crate::commands::with_mutation(app.clone(), move |storage| {
        for draft in &drafts {
            crate::commands::validate_attachments(storage, draft)?;
        }
        storage.repo.create_many(drafts)
    })
    .await?;
    finish_saved(&app,epoch,id,capture.rect,super::receipt::Kind::Create,saved.len());
    Ok(saved)
}
#[tauri::command]
pub async fn pometodo_selection_append(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    task_id: String,
) -> Result<TodoTask, String> {
    require_window(&window, &[windows::CARD])?;
    let capture = require_session(&app, epoch, id)?;
    let _busy = begin(&app)?;
    require_mode(&app, "append")?;
    let saved = crate::commands::with_mutation(app.clone(), move |storage| {
        storage.repo.append_note(&task_id, &capture.text)
    })
    .await?;
    finish_saved(&app,epoch,id,capture.rect,super::receipt::Kind::Append,1);
    Ok(saved)
}
fn finish_saved(app:&tauri::AppHandle,epoch:u64,id:u64,anchor:[i32;4],kind:super::receipt::Kind,count:usize){
    // Display errors must never turn an already committed write into a failed save.
    let _=on_ui(app,move|app|{
        if require_session(&app,epoch,id).is_err(){return Ok(());}
        super::clear_ui(&app);
        let receipt=app.state::<SelectionState>().receipts.lock().ok().and_then(|mut r|r.publish(kind,count,anchor));
        if let Some(receipt)=receipt {
            if windows::prepare_receipt(&app,anchor,438.0,80.0).is_ok(){super::changed(&app);}else{if let Ok(mut r)=app.state::<SelectionState>().receipts.lock(){r.dismiss(receipt.id);}}
        }
        Ok(())
    });
    use tauri::Emitter;
    let _=app.emit_to("floating","pometodo-task-action-feedback",serde_json::json!({"action":kind.floating_action()}));
}
async fn utility(
    app: tauri::AppHandle,
    path: &'static str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let root =
        crate::commands::with_storage(app, |storage| Ok(storage.profile_directory.clone())).await?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(feature = "official-services")]
        {
            crate::official::selection_tool(&root, path, body)
        }
        #[cfg(not(feature = "official-services"))]
        {
            let _ = (root, path, body);
            Err("请使用官方服务版本的免费翻译和朗读".into())
        }
    })
    .await
    .map_err(|_| "快捷服务未完成".to_string())?
}
#[tauri::command]
pub async fn pometodo_selection_translate(
    app: tauri::AppHandle,
    window: WebviewWindow,
    epoch: u64,
    id: u64,
    target_language: String,
) -> Result<serde_json::Value, String> {
    require_window(&window, &[windows::CARD])?;
    let c = require_session(&app, epoch, id)?;
    require_mode(&app, "translate")?;
    if c.text.encode_utf16().count() > 5000 {
        return Err("一次可翻译5000字以内，请缩小选区".into());
    }
    if ![
        "zh-CN", "en-US", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES", "ru-RU",
    ]
    .contains(&target_language.as_str())
    {
        return Err("目标语言无效".into());
    }
    let result=utility(app.clone(),"selection/translate",serde_json::json!({"requestId":uuid::Uuid::new_v4().to_string(),"text":c.text,"targetLanguage":target_language})).await?;
    require_session(&app, epoch, id)?;
    require_mode(&app,"translate")?;
    let text=result.get("targetText").and_then(|v|v.as_str()).filter(|t|!t.is_empty()&&t.encode_utf16().count()<=20000).ok_or("未能取得译文")?.to_owned();
    on_ui(&app,move|app|{require_session(&app,epoch,id)?;require_mode(&app,"translate")?;app.state::<SelectionState>().speeches.lock().map_err(|_|"朗读状态不可用")?.translation=Some(super::speech::Translation{epoch,id,text,language:target_language});Ok(())})?;
    Ok(result)
}
fn start_speech(app:&tauri::AppHandle,epoch:u64,id:u64,translated:bool)->Result<super::speech::Speech,String>{
    on_ui(app,move|app|start_speech_ui(&app,epoch,id,translated))
}
fn start_speech_ui(app:&tauri::AppHandle,epoch:u64,id:u64,translated:bool)->Result<super::speech::Speech,String>{
    let capture=require_session(app,epoch,id)?;
    if !translated&&!allowed_action(app,SelectionAction::ReadAloud){return Err("这个划词按钮已隐藏".into());}
    if translated{require_mode(app,"translate")?;}
    let state=app.state::<SelectionState>();
    let enabled=state.preferences.lock().map_err(|_|"划词设置不可用")?.enabled;
    let mut speeches=state.speeches.lock().map_err(|_|"朗读状态不可用")?;
    if state.epoch.load(Ordering::SeqCst)!=epoch||!enabled{return Err("选区已失效，请重新划选".into());}
    let (text,language)=if translated {
        let t=speeches.translation.as_ref().filter(|t|t.epoch==epoch&&t.id==id).ok_or("请先完成翻译")?;
        if !["zh-CN","en-US"].contains(&t.language.as_str()){return Err("当前朗读仅支持中文和英语译文".into());}
        (t.text.clone(),t.language.clone())
    }else{let language=if capture.text.chars().any(|c|('\u{3400}'..='\u{9fff}').contains(&c)){"zh-CN"}else{"en-US"};(capture.text,language.into())};
    let mut result=speeches.start(epoch,id,translated,text,&language);result.anchor=capture.rect;speeches.active=Some(result.clone());drop(speeches);super::changed(app);Ok(result)
}
#[tauri::command]
pub fn pometodo_selection_speech_start(app:tauri::AppHandle,window:WebviewWindow,epoch:u64,id:u64,translated:bool)->Result<super::speech::Speech,String>{
    require_window(&window,if translated{&[windows::CARD]}else{&[windows::TOOLBAR]})?;
    start_speech(&app,epoch,id,translated)
}
#[tauri::command]
pub fn pometodo_selection_speech_control(app:tauri::AppHandle,window:WebviewWindow,id:u64,action:String)->Result<(),String>{
    require_window(&window,&[windows::TOOLBAR,windows::CARD])?;
    on_ui(&app,move|app|{
    let state=app.state::<SelectionState>();let mut speeches=state.speeches.lock().map_err(|_|"朗读状态不可用")?;
    if action=="stop" {speeches.finish(id);}else if action=="resume"{speeches.resume(id)?;}else{
        let s=speeches.active.as_mut().filter(|s|s.id==id).ok_or("朗读已结束")?;
        s.paused=match action.as_str(){"pause"=>true,_=>return Err("朗读操作无效".into())};
    }
    drop(speeches);hide_idle_speech_host(&app);super::changed(&app);Ok(())
    })
}
#[tauri::command]
pub fn pometodo_selection_speech_status(app:tauri::AppHandle,window:WebviewWindow,id:u64,phase:String)->Result<(),String>{
    require_window(&window,&[windows::TOOLBAR])?;
    on_ui(&app,move|app|{
    let state=app.state::<SelectionState>();let mut speeches=state.speeches.lock().map_err(|_|"朗读状态不可用")?;
    if phase=="ended"{speeches.finish(id);}else{
        let Some(s)=speeches.active.as_mut().filter(|s|s.id==id)else{return Ok(())};
        if !["loading","playing","paused","error"].contains(&phase.as_str()){return Err("朗读状态无效".into());}
        s.phase=phase.clone();if phase=="paused"||phase=="error"{s.paused=true;}
    }
    drop(speeches);hide_idle_speech_host(&app);super::changed(&app);Ok(())
    })
}
fn hide_idle_speech_host(app:&tauri::AppHandle){
    let state=app.state::<SelectionState>();
    let audio=state.speeches.lock().ok().is_some_and(|s|s.active.is_some());
    let capture=state.capture.lock().ok().is_some_and(|c|c.is_some());
    let receipt=state.receipts.lock().ok().is_some_and(|r|r.snapshot().is_some());
    if !audio&&!capture&&!receipt{if let Some(window)=app.get_webview_window(windows::TOOLBAR){let _=window.hide();}}
}
#[tauri::command]
pub fn pometodo_selection_speech_present(app:tauri::AppHandle,window:WebviewWindow,id:u64,width:f64,height:f64)->Result<(),String>{
    require_window(&window,&[windows::TOOLBAR])?;
    if !width.is_finite()||!height.is_finite()||width<25.0||width>500.0||height<25.0||height>180.0{return Err("浮窗尺寸无效".into());}
    on_ui(&app,move|app|{
        let state=app.state::<SelectionState>();
        let speech=state.speeches.lock().map_err(|_|"朗读状态不可用")?.get(id)?;
        if state.capture.lock().map_err(|_|"选区暂不可用")?.is_some()||state.receipts.lock().map_err(|_|"划词状态不可用")?.snapshot().is_some(){return Err("已有新的划词操作".into());}
        windows::prepare_speech(&app,speech.anchor,width,height)?;windows::show_toolbar(&app)?;Ok(())
    })
}
#[tauri::command]
pub async fn pometodo_selection_speech(
    app: tauri::AppHandle,
    window: WebviewWindow,
    id: u64,
    text: String,
    request_id: String,
) -> Result<serde_json::Value, String> {
    require_window(&window, &[windows::TOOLBAR])?;
    let c=app.state::<SelectionState>().speeches.lock().map_err(|_|"朗读状态不可用")?.get(id)?;
    if text.is_empty()
        || text.encode_utf16().count() > 500
        || !c.text.contains(&text)
        || uuid::Uuid::parse_str(&request_id).is_err()
    {
        return Err("朗读内容无效或过长".into());
    }
    let result = utility(
        app.clone(),
        "selection/tts",
        serde_json::json!({"requestId":request_id,"text":text,"voice":c.voice,"speedPercent":0}),
    )
    .await?;
    app.state::<SelectionState>().speeches.lock().map_err(|_|"朗读状态不可用")?.get(id)?;
    Ok(result)
}
