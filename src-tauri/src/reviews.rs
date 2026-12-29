use super::Reader;
use std::{fs, io::{ErrorKind,Write}, path::{Path,PathBuf}};
use tauri::State;

pub(super) fn side(source:&Path)->PathBuf {
    let mut p=source.as_os_str().to_owned();
    p.push(".review.json");
    p.into()
}

fn read(path:&Path)->Result<Option<String>,String>{
    match fs::symlink_metadata(path) {
        Err(e) if e.kind()==ErrorKind::NotFound => Ok(None),
        Ok(m) if m.is_file()=>fs::read_to_string(path).map(Some).map_err(|_|"read".into()),
        _=>Err("read".into())
    }
}

fn check_target(path:&Path, expected:&Option<String>)->Result<(),String>{
    if &read(path)? != expected {return Err("changed".into())}
    if expected.is_some() && fs::symlink_metadata(path).map_err(|_|"read")?.permissions().readonly() {
        return Err("write".into())
    }
    Ok(())
}

// Serialize cooperating Windows processes across the final check and replacement.
// Ownership must stay on the calling thread until ReleaseMutex.
fn save(source:&Path, expected:Option<String>, next:String)->Result<(),String>{
    use windows_sys::Win32::{Foundation::{CloseHandle,WAIT_OBJECT_0,WAIT_ABANDONED},
        System::Threading::{CreateMutexW,WaitForSingleObject,ReleaseMutex}};
    use std::hash::{Hash,Hasher};
    let mut hash=std::collections::hash_map::DefaultHasher::new();
    source.to_string_lossy().to_lowercase().hash(&mut hash);
    let name:Vec<u16>=format!("Local\\Foliette.Reviews.{:016x}\0",hash.finish()).encode_utf16().collect();
    unsafe {
        let handle=CreateMutexW(std::ptr::null(),0,name.as_ptr());
        if handle.is_null(){return Err("write".into())}
        let acquired=matches!(WaitForSingleObject(handle,3000),WAIT_OBJECT_0|WAIT_ABANDONED);
        let result=if acquired {
            let result=save_locked(source,expected,next);
            ReleaseMutex(handle);
            result
        } else {Err("write".into())};
        CloseHandle(handle);
        result
    }
}

fn save_locked(source:&Path, expected:Option<String>, next:String)->Result<(),String>{
    let path=side(source);
    if !source.is_file() {return Err("changed".into())}
    check_target(&path,&expected)?;
    let data:serde_json::Value=serde_json::from_str(&next).map_err(|_|"invalid")?;
    if data["version"]!=1 {return Err("invalid".into())}
    let items=data["items"].as_array().ok_or("invalid")?;
    if items.is_empty(){
        if expected.is_some(){check_target(&path,&expected)?;fs::remove_file(path).map_err(|_|"write")?;}
        return Ok(())
    }
    let tmp=path.with_extension(format!("json.{}.tmp",std::process::id()));
    let mut f=fs::File::create_new(&tmp).map_err(|_|"write")?;
    let result=(||{
        f.write_all(next.as_bytes()).and_then(|_|f.sync_all()).map_err(|_|"write")?;
        drop(f);
        check_target(&path,&expected)?;
        if expected.is_none() {
            // Do not replace a file created concurrently by another program.
            use windows_sys::Win32::Storage::FileSystem::MoveFileW;
            use std::os::windows::ffi::OsStrExt;
            let wide=|p:&Path|p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
            if unsafe { MoveFileW(wide(&tmp).as_ptr(),wide(&path).as_ptr()) } == 0 {
                return Err(if path.exists() {"changed"} else {"write"}.into())
            }
            Ok(())
        } else {fs::rename(&tmp,&path).map_err(|_|"write".into())}
    })();
    if result.is_err(){let _=fs::remove_file(tmp);}
    result
}

// Never accept a caller-supplied destination.
#[tauri::command]
pub fn reviews(state:State<'_,Reader>,document:String,expected:Option<String>,next:Option<String>)->Result<Option<String>,String>{
    let guard=state.current.lock().unwrap();
    let source=guard.as_deref().ok_or("missing")?;
    if source.to_string_lossy().trim_start_matches(r"\\?\")!=document{return Err("changed".into())}
    match next {
        None=>read(&side(source)),
        Some(value)=>{ save(source,expected,value)?; Ok(None) }
    }
}

#[test]
fn lifecycle(){
    let dir=std::env::temp_dir().join(format!("foliette-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    fs::create_dir(&dir).unwrap();
    let doc=dir.join("中文 测试.md");
    let file=side(&doc);
    fs::write(&doc,"正文").unwrap();
    assert_eq!(read(&file).unwrap(),None);
    let json=r#"{"version":1,"items":[{"id":"test","body":"意见"}]}"#.to_owned();
    save(&doc,None,json.clone()).unwrap();
    assert_eq!(read(&file).unwrap(),Some(json.clone()));
    let updated=json.replace("意见","更新");
    save(&doc,Some(json.clone()),updated.clone()).unwrap();
    let empty=r#"{"version":1,"items":[]}"#.to_owned();
    assert!(save(&doc,Some(json),empty.clone()).is_err());
    assert_eq!(read(&file).unwrap(),Some(updated.clone()));
    let mut permissions = fs::metadata(&file).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&file, permissions.clone()).unwrap();
    assert!(save(&doc, Some(updated.clone()), empty.clone()).is_err());
    assert!(save(&doc, Some(updated.clone()), updated.clone()).is_err());
    assert_eq!(read(&file).unwrap(), Some(updated.clone()));
    permissions.set_readonly(false);
    fs::set_permissions(&file, permissions).unwrap();

    let moved=dir.join("新名.md");
    fs::rename(&doc,&moved).unwrap();
    assert_eq!(read(&side(&moved)).unwrap(),None);
    fs::rename(&file,side(&moved)).unwrap();
    assert_eq!(read(&side(&moved)).unwrap(),Some(updated.clone()));
    let doc=moved;
    let file=side(&doc);
    let resolved=r#"{"version":1,"items":[{"kind":"comment","resolved":true},{"kind":"highlight","color":"blue"}]}"#.to_owned();
    save(&doc,Some(updated),resolved.clone()).unwrap();
    assert_eq!(read(&file).unwrap(),Some(resolved.clone()));
    let highlight=r#"{"version":1,"items":[{"kind":"highlight","color":"blue"}]}"#.to_owned();
    save(&doc,Some(resolved),highlight.clone()).unwrap();
    assert_eq!(read(&file).unwrap(),Some(highlight.clone()));
    save(&doc,Some(highlight),empty).unwrap();
    assert!(!file.exists());
    assert_eq!(fs::read_to_string(&doc).unwrap(),"正文");
    fs::remove_file(doc).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn competing_saves(){
    const CHILD:&str="FOLIETTE_TEST_RACE_DOC";
    if let Some(path)=std::env::var_os(CHILD){
        let doc=PathBuf::from(path);
        let mine=std::process::id();
        let base=r#"{"version":1,"items":[{"id":0}]}"#.to_string();
        let next=base.replace(":0",&format!(":{mine}"));
        fs::write(doc.with_extension(mine.to_string()),"").unwrap();
        for _ in 0..500 {
            if doc.with_extension("go").exists(){break}
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        match save(&doc,Some(base),next){
            Ok(())=>fs::write(doc.with_extension(format!("{mine}.won")),"").unwrap(),
            Err(e)=>assert_eq!(e,"changed")
        }
        return
    }
    let dir=std::env::temp_dir().join(format!("foliette-race-{}",std::process::id()));
    fs::create_dir(&dir).unwrap();
    let doc=dir.join("race.md");
    fs::write(&doc,"source").unwrap();
    fs::write(side(&doc),r#"{"version":1,"items":[{"id":0}]}"#).unwrap();
    let mut children:Vec<_>=(0..2).map(|_|std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact","reviews::competing_saves"]).env(CHILD,&doc).spawn().unwrap()).collect();
    for _ in 0..500 {
        if children.iter().all(|c|doc.with_extension(c.id().to_string()).exists()){break}
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    fs::write(doc.with_extension("go"),"").unwrap();
    for c in &mut children {assert!(c.wait().unwrap().success())}
    let winners:Vec<_>=children.iter().filter(|c|doc.with_extension(format!("{}.won",c.id())).exists()).collect();
    assert_eq!(winners.len(),1);
    assert!(fs::read_to_string(side(&doc)).unwrap().contains(&winners[0].id().to_string()));
    assert_eq!(fs::read_to_string(&doc).unwrap(),"source");
    for entry in fs::read_dir(&dir).unwrap(){fs::remove_file(entry.unwrap().path()).unwrap()}
    fs::remove_dir(dir).unwrap();
}
