#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod updates;
mod reviews;
mod folders;
mod editor;
mod workspace;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{fs, os::windows::ffi::OsStringExt, path::{Path, PathBuf}, sync::Mutex};
use tauri::{DragDropEvent, Emitter, Manager, State, WindowEvent};
use windows_sys::Win32::UI::{Controls::Dialogs::*, Shell::ShellExecuteW};

#[derive(Default)]
struct Reader {
    visited: Mutex<std::collections::HashMap<String,PathBuf>>,
    style: Mutex<Option<notify::RecommendedWatcher>>,
    folder: Mutex<Option<PathBuf>>,
    watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pending: Mutex<Option<PathBuf>>,
    current: Mutex<Option<PathBuf>>,
}

fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_ascii_lowercase()
}

fn choose(owner: isize,kind:&str) -> Result<Option<PathBuf>, String> {
    let filter: Vec<_> = (match kind {"css"=>"CSS\0*.css\0\0","editor"=>"EXE\0*.exe\0\0",_=>"Markdown\0*.md;*.markdown;*.mdx\0\0"}).encode_utf16().collect();
    let mut buf = vec![0u16; 32768];
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner as _, lpstrFilter: filter.as_ptr(),
        lpstrFile: buf.as_mut_ptr(), nMaxFile: buf.len() as u32,
        // Only open_doc in an installed build should report successful document opens.
        Flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER | OFN_DONTADDTORECENT,
        ..Default::default()
    };
    // Both UTF-16 buffers live until the modal picker returns.
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 { Ok(None) } else { Err("picker".into()) };
    }
    let end = buf.iter().position(|&c| c == 0).ok_or("picker")?;
    Ok(Some(std::ffi::OsString::from_wide(&buf[..end]).into()))
}

// Only direct user opens should reorder the Windows recent list.
#[cfg(any(feature = "installed", test))]
fn notify_recent(mode: &str) -> bool {
    matches!(mode, "pending" | "pick" | "tree" | "link" | "recent")
}

#[tauri::command]
async fn open_doc(window: tauri::Window, mode: String, link: String) -> Result<Option<(String,String)>, String> {
    let owner = window.hwnd().map_err(|_| "picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<Reader>();
        let file = match mode.as_str() {
            "resume" | "recent" => Some(workspace::absolute(&link)?),
            "history" => Some(state.visited.lock().unwrap().get(&link).cloned().ok_or("missing")?),
            "tree" => Some(folders::resolve(&state,&link)?),
            "pick" => choose(owner,"markdown")?,
            "pending" => state.pending.lock().unwrap().take(),
            "link" => Some(local_path(&state,&link)?),
            _ => return Err("missing".into())
        };
        let Some(file) = file else { return Ok(None) };
        if mode=="pending" && file.is_dir() {
            return Ok(Some((String::new(),folders::select(&state,file)?)))
        }
        if !matches!(extension(&file).as_str(),"md"|"markdown"|"mdx") { return Err("format".into()); }
        let path = file.canonicalize().map_err(|_| "missing")?;
        if !path.is_file() || !matches!(extension(&path).as_str(),"md"|"markdown"|"mdx") { return Err("missing".into()); }
        let text = fs::read_to_string(&path).map_err(|_| "read")?;
        window.set_title(&format!("{} · Foliette",file.file_name().unwrap_or_default().to_string_lossy())).ok();
        let name = path.to_string_lossy().trim_start_matches(r"\\?\").to_string();
        *state.watcher.lock().unwrap() = None;
        #[cfg(feature = "installed")]
        if notify_recent(&mode) {
            use windows_sys::Win32::UI::Shell::{SHAddToRecentDocs, SHARD_PATHW};
            let wide: Vec<_> = name.encode_utf16().chain([0]).collect();
            // SHARD_PATHW reads a NUL-terminated path synchronously.
            unsafe { SHAddToRecentDocs(SHARD_PATHW as u32, wide.as_ptr().cast()) }
        }
        state.visited.lock().unwrap().insert(name.clone(), path.clone());
        *state.current.lock().unwrap() = Some(path);
        Ok(Some((name,text)))
    }).await.map_err(|_| "read".to_string())?
}

#[tauri::command]
async fn image_data(state: State<'_,Reader>, link: String) -> Result<String,String> {
    let path=local_path(&state,&link)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mime = match extension(&path).as_str() {
            "jpg"|"jpeg"=>"jpeg","svg"=>"svg+xml","png"=>"png","gif"=>"gif","webp"=>"webp","avif"=>"avif",
            _=>return Err("format".into())
        };
        let bytes = fs::read(path).map_err(|_|"read")?;
        Ok(format!("data:image/{};base64,{}", mime, STANDARD.encode(bytes)))
    }).await.map_err(|_| "read".to_string())?
}

#[tauri::command]
fn external(link: String) -> Result<(),String> {
    let url = tauri::Url::parse(&link).map_err(|_| "missing")?;
    if !matches!(url.scheme(),"https"|"http") || url.host().is_none() { return Err("format".into()); }
    let url: Vec<_> = url.as_str().encode_utf16().chain([0]).collect();
    let null = std::ptr::null();
    let result = unsafe { ShellExecuteW(std::ptr::null_mut(),null,url.as_ptr(),null,null,1) };
    if result as isize <= 32 { return Err("missing".into()); }
    Ok(())
}

fn main() {
    let reader = Reader::default();
    *reader.pending.lock().unwrap() = std::env::args_os().nth(1).filter(|a|a!="--empty").map(PathBuf::from);
    let builder=tauri::Builder::default().manage(reader);
    #[cfg(feature="installed")]
    let builder=builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .on_window_event(|w,event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop{paths,..}) = event {
                *w.state::<Reader>().pending.lock().unwrap() = paths.first().cloned();
                w.emit("document-drop",()).ok();
            }
        })
        .invoke_handler(tauri::generate_handler![updates::update_enabled,updates::manual_update,editor::edit_source,editor::editor_preference,choose_css,watch_css,read_css,save_png,workspace::window_id,workspace::window_under_cursor,workspace::new_window,workspace::reset_doc,workspace::resume_folder,workspace::search_folder,workspace::available,local_link,folders::pick_folder,folders::list_folder,folders::reveal,watch_doc,refresh_doc,open_doc,image_data,external,reviews::reviews])
        .run(tauri::generate_context!()).expect("Foliette");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_recent_policy_without_shell_calls() {
        for mode in ["pending","pick","tree","link","recent"] {
            assert!(notify_recent(mode), "{mode}");
        }
        for mode in ["resume","history","unknown"] {
            assert!(!notify_recent(mode), "{mode}");
        }
    }

    #[test]
    fn document_relative_paths() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures").canonicalize().unwrap();
        let base = dir.join("互链 样本.md");
        let state=Reader::default();
        *state.current.lock().unwrap()=Some(base);
        assert_eq!(local_path(&state, "定位.svg").unwrap(), dir.join("定位.svg"));
        assert_eq!(local_path(&state, "雾港夜航 修正.md").unwrap(), dir.join("雾港夜航 修正.md"));
        for invalid in [r"..\..\package.json", r"C:\Windows\win.ini", r"\\server\share", "missing.md"] {
            assert!(local_path(&state, invalid).is_err());
        }
    }

    #[test]
    fn unsupported_protocols_are_rejected() {
        for link in ["file:///D:/data", "javascript:void(0)", "shell:AppsFolder"] {
            assert!(external(link.into()).is_err());
        }
    }
}


fn watch_pair(path: &Path, changed: impl Fn(bool) + Send + 'static)
    -> notify::Result<notify::RecommendedWatcher> {
    use notify::{Watcher, RecursiveMode};
    let source = path.file_name().unwrap().to_owned();
    let side = reviews::side(path).file_name().unwrap().to_owned();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { changed(true); changed(false); return };
        if event.kind.is_access() { return }
        let all = event.need_rescan() || event.paths.is_empty();
        for (name, body) in [(&source, true), (&side, false)] {
            if all || event.paths.iter().filter_map(|p| p.file_name())
                .any(|n| n.eq_ignore_ascii_case(name)) {
                changed(body);
            }
        }
    })?;
    watcher.watch(path.parent().unwrap(), RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

#[tauri::command]
fn watch_doc(window: tauri::Window, state: State<'_, Reader>) -> Result<(), String> {
    let path = state.current.lock().unwrap().clone().ok_or("missing")?;
    let app = window.app_handle().clone();
    let watcher = watch_pair(&path, move |body| {
        let _ = app.emit("document-change", body);
    }).map_err(|_| "watch")?;
    *state.watcher.lock().unwrap() = Some(watcher);
    Ok(())
}

#[tauri::command]
async fn refresh_doc(state: State<'_, Reader>) -> Result<String, String> {
    let path = state.current.lock().unwrap().clone().ok_or("missing")?;
    tauri::async_runtime::spawn_blocking(move || fs::read_to_string(path))
        .await.map_err(|_| "read")?.map_err(|_| "read".into())
}

#[test]
fn directory_tracks_both_files() {
    use std::{sync::mpsc, time::Duration};
    let dir = std::env::temp_dir().join(format!("foliette-watch-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("sample.md");
    fs::write(&path, "one").unwrap();
    let (tx, rx) = mpsc::channel();
    let watcher = watch_pair(&path, move |body| { let _ = tx.send(body); }).unwrap();
    let expect = |body| {
        while rx.recv_timeout(Duration::from_secs(3)).unwrap() != body {}
    };
    fs::write(&path, "two").unwrap();
    expect(true);
    fs::write(reviews::side(&path), "{}").unwrap();
    expect(false);
    fs::write(dir.join("tmp"), "three").unwrap();
    fs::rename(dir.join("tmp"), &path).unwrap();
    expect(true);
    fs::remove_file(reviews::side(&path)).unwrap();
    expect(false);
    drop(watcher);
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

// Keep relative links inside the selected workspace or the document's directory.
fn local_path(state:&Reader, link:&str)->Result<PathBuf,String>{
    let base=state.current.lock().unwrap().clone().ok_or("missing")?;
    let dir=base.parent().ok_or("missing")?;
    let folder=state.folder.lock().unwrap();
    let scope=folder.as_deref().filter(|p|base.starts_with(p)).unwrap_or(dir);
    if link.is_empty() || Path::new(link).has_root() || link.contains(':'){return Err("outside".into())}
    let path=dir.join(link).canonicalize().map_err(|_|"missing")?;
    if !path.starts_with(scope){return Err("outside".into())}
    Ok(path)
}

fn link_kind(path:&Path)->Result<&'static str,String>{
    if path.is_dir(){return Ok("folder")}
    if !path.is_file(){return Err("missing".into())}
    match extension(path).as_str(){
        "md"|"markdown"|"mdx"=>Ok("markdown"),
        "png"|"jpg"|"jpeg"|"svg"|"webp"|"gif"|"avif"=>Ok("image"),
        "pdf"|"doc"|"docx"|"ppt"|"pptx"|"xls"|"xlsx"|"odt"|"ods"|"odp"|"txt"|"rtf"=>Ok("document"),
        _=>Err("unsupported".into())
    }
}

#[tauri::command]
async fn local_link(state:State<'_,Reader>,link:String,preview:bool)->Result<String,String>{
    let path=local_path(&state,&link)?;
    tauri::async_runtime::spawn_blocking(move ||{
        let kind=link_kind(&path)?;
        if preview {
            if kind!="markdown" {return Err("unsupported".into())}
            use std::io::Read;
            let mut data=Vec::new();
            fs::File::open(path).and_then(|f|f.take(512*1024).read_to_end(&mut data)).map_err(|_|"read")?;
            return Ok(String::from_utf8_lossy(&data).into_owned())
        }
        if matches!(kind,"document"|"folder"){
            let name=path.to_string_lossy();
            let wide:Vec<_>=name.trim_start_matches(r"\\?\").encode_utf16().chain([0]).collect();
            let null=std::ptr::null();
            let result=unsafe{ShellExecuteW(std::ptr::null_mut(),null,wide.as_ptr(),null,null,1)};
            if result as isize<=32{return Err("missing".into())}
        }
        Ok(kind.to_owned())
    }).await.map_err(|_|"read".to_owned())?
}

#[test]
fn link_scope(){
    let state=Reader::default();
    let root=Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests").canonicalize().unwrap();
    *state.current.lock().unwrap()=Some(root.join("fixtures/互链 样本.md"));
    assert_eq!(link_kind(&local_path(&state,"定位.svg").unwrap()).unwrap(),"image");
    assert!(local_path(&state,"../reader.py").is_err());
    *state.folder.lock().unwrap()=Some(root);
    assert!(link_kind(&local_path(&state,"../reader.py").unwrap()).is_err());
    assert_eq!(link_kind(&local_path(&state,"..").unwrap()).unwrap(),"folder");
    assert!(local_path(&state,"../../package.json").is_err());
}

#[tauri::command]
async fn save_png(window:tauri::Window, data:String)->Result<bool,String>{
    let owner=window.hwnd().map_err(|_|"picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move||{
        let bytes=STANDARD.decode(data).map_err(|_|"format")?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n"){return Err("format".into())}
        let filter:Vec<_>="PNG\0*.png\0\0".encode_utf16().collect();
        let ext:Vec<_>="png\0".encode_utf16().collect();
        let mut buf=vec![0u16;32768];
        let mut dlg=OPENFILENAMEW{
            lStructSize:std::mem::size_of::<OPENFILENAMEW>() as u32,
            hwndOwner:owner as _,lpstrFilter:filter.as_ptr(),lpstrDefExt:ext.as_ptr(),
            lpstrFile:buf.as_mut_ptr(),nMaxFile:buf.len() as u32,
            Flags:OFN_PATHMUSTEXIST|OFN_OVERWRITEPROMPT|OFN_NOCHANGEDIR|OFN_EXPLORER,
            ..Default::default()
        };
        if unsafe{GetSaveFileNameW(&mut dlg)}==0{return Ok(false)}
        let end=buf.iter().position(|&c|c==0).ok_or("picker")?;
        let path=PathBuf::from(std::ffi::OsString::from_wide(&buf[..end]));
        if extension(&path)!="png"{return Err("format".into())}
        fs::write(path,bytes).map_err(|_|"write")?;
        Ok(true)
    }).await.map_err(|_|"write".to_owned())?
}

#[tauri::command]
async fn choose_css(window:tauri::Window)->Result<Option<String>,String>{
    let owner=window.hwnd().map_err(|_|"picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move ||{
        Ok(choose(owner,"css")?.map(|p|p.to_string_lossy().into_owned()))
    }).await.map_err(|_|"picker".to_owned())?
}
fn css_path(link:&str)->Result<PathBuf,String>{
    let path=workspace::absolute(link)?;
    if extension(&path)!="css"{return Err("format".into())}
    Ok(path)
}
#[tauri::command]
fn watch_css(window:tauri::Window,state:State<'_,Reader>,link:String)->Result<(),String>{
    let mut old=state.style.lock().unwrap();
    *old=None;
    if !link.is_empty(){
        let path=css_path(&link)?;
        *old=Some(watch_pair(&path,move|source|{
            if source{let _=window.emit("style-change",());}
        }).map_err(|_|"read")?);
    }
    Ok(())
}
#[tauri::command]
async fn read_css(link:String)->Result<String,String>{
    let path=css_path(&link)?;
    tauri::async_runtime::spawn_blocking(move||{
        let meta=fs::symlink_metadata(&path).map_err(|_|"read")?;
        if !meta.is_file()||meta.len()>2*1024*1024{return Err("read".into())}
        fs::read_to_string(path).map_err(|_|"read".into())
    }).await.map_err(|_|"read".to_owned())?
}
