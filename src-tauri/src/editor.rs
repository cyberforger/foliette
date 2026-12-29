use super::{choose,extension,folders,Reader};
use std::{path::{Path,PathBuf},fs};
use tauri::{Manager,State};
use windows_sys::Win32::UI::Shell::{OPENASINFO,OAIF_EXEC,SHOpenWithDialog};

fn settings(window:&tauri::Window)->Result<PathBuf,String>{
    Ok(window.path().app_config_dir().map_err(|_|"read")?.join("editor-path.txt"))
}

fn configured(path:&Path)->Result<Option<String>,String>{
    match fs::read_to_string(path) {
        Ok(s)=>Ok(Some(s)),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Err(_)=>Err("read".into())
    }
}

#[tauri::command]
pub async fn editor_preference(window:tauri::Window,action:String)->Result<Option<String>,String>{
    let path=settings(&window)?;
    let owner=window.hwnd().map_err(|_|"picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move||{
        match action.as_str(){
            "pick"=>if let Some(editor)=choose(owner,"editor")?{
                if !editor.is_absolute()||!editor.is_file()||extension(&editor)!="exe"{return Err("format".into())}
                fs::create_dir_all(path.parent().unwrap()).map_err(|_|"write")?;
                fs::write(&path,editor.to_string_lossy().as_bytes()).map_err(|_|"write")?;
            },
            "clear" if path.is_file()=>fs::remove_file(&path).map_err(|_|"write")?,
            _=>{}
        }
        configured(&path)
    }).await.map_err(|_|"read".to_owned())?
}

fn arguments(exe:&Path,doc:&str,line:Option<u32>)->Vec<String>{
    let name=exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    if let Some(n)=line.filter(|&n|n>0){
        if matches!(name.as_str(),"code.exe"|"code - insiders.exe"|"cursor.exe"|"vscodium.exe"){
            return vec!["--goto".into(),format!("{doc}:{n}:1")]
        }
    }
    vec![doc.into()]
}

#[tauri::command]
pub async fn edit_source(window:tauri::Window,state:State<'_,Reader>,link:Option<String>,line:Option<u32>)->Result<(),String>{
    let path=match link{Some(p)=>folders::resolve(&state,&p)?,None=>state.current.lock().unwrap().clone().ok_or("missing")?};
    if !path.is_file() || !matches!(extension(&path).as_str(),"md"|"markdown"|"mdx"){return Err("format".into())}
    let pref=settings(&window)?;
    let owner=window.hwnd().map_err(|_|"picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move||{
        let name=path.to_string_lossy();
        let doc=name.trim_start_matches(r"\\?\");
        if let Some(program)=configured(&pref)?{
            let exe=Path::new(&program);
            if !exe.is_absolute()||!exe.is_file()||extension(exe)!="exe"{return Err("missing".into())}
            std::process::Command::new(exe).args(arguments(exe,doc,line)).spawn().map_err(|_|"missing")?;
        }else{
            let wide:Vec<_>=doc.encode_utf16().chain([0]).collect();
            let info=OPENASINFO{pcszFile:wide.as_ptr(),pcszClass:std::ptr::null(),oaifInFlags:OAIF_EXEC};
            let hr=unsafe{SHOpenWithDialog(owner as _,&info)};
            if hr<0&&hr as u32!=0x800704c7{return Err("picker".into())}
        }
        Ok(())
    }).await.map_err(|_|"picker".to_owned())?
}

#[test]
fn location_arguments(){
    let doc=r"D:\my notes\航行.md";
    for exe in ["Code.exe", "Code - Insiders.exe", "Cursor.exe", "VSCodium.exe"] {
        assert_eq!(arguments(Path::new(exe),doc,Some(21)),vec!["--goto",r"D:\my notes\航行.md:21:1"]);
        assert_eq!(arguments(Path::new(exe),doc,Some(0)),vec![doc]);
    }
    assert_eq!(arguments(Path::new("Code.exe"),doc,None),vec![doc]);
    assert_eq!(arguments(Path::new("other.exe"),doc,Some(7)),vec![doc]);
}
