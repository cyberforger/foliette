use super::{Reader,folders};
use std::{fs,path::PathBuf};
use tauri::State;
use windows_sys::Win32::{Foundation::POINT,UI::WindowsAndMessaging::{GetAncestor,GetCursorPos,WindowFromPoint,GA_ROOT}};

pub fn absolute(link:&str)->Result<PathBuf,String>{
    let path=PathBuf::from(link);
    if !path.is_absolute() || !link.as_bytes().get(1).is_some_and(|b|*b==b':') || link[2..].contains(':'){
        return Err("outside".into())
    }
    Ok(path)
}

#[tauri::command]
pub fn window_id(window:tauri::Window)->Result<(String,bool,String,String),String>{
    Ok((format!("{}",window.hwnd().map_err(|_|"missing")?.0 as usize),std::env::args_os().nth(1).is_some(),std::env::var("FOLIETTE_TRANSFER").unwrap_or_default(),std::env::args().nth(2).unwrap_or_default().trim_start_matches('#').to_owned()))
}

#[tauri::command]
pub fn window_under_cursor()->String{
    unsafe{
        let mut point=POINT{x:0,y:0};
        if GetCursorPos(&mut point)==0{return String::new()}
        format!("{}",GetAncestor(WindowFromPoint(point),GA_ROOT) as usize)
    }
}

#[tauri::command]
pub fn new_window(token:Option<String>)->Result<(),String>{
    let exe=std::env::current_exe().map_err(|_|"missing")?;
    std::process::Command::new(exe).arg("--empty").env("FOLIETTE_TRANSFER",token.unwrap_or_default()).spawn().map_err(|_|"missing")?;
    Ok(())
}

#[tauri::command]
pub fn reset_doc(window:tauri::Window,state:State<'_,Reader>){
    *state.current.lock().unwrap()=None;
    *state.watcher.lock().unwrap()=None;
    let _=window.set_title("Foliette");
}

#[tauri::command]
pub fn resume_folder(state:State<'_,Reader>,link:String)->Result<String,String>{
    folders::select(&state,absolute(&link)?)
}

#[tauri::command]
pub async fn available(paths:Vec<String>)->Result<Vec<bool>,String>{
    tauri::async_runtime::spawn_blocking(move||paths.iter().map(|p|absolute(p).is_ok_and(|p|p.exists())).collect()).await.map_err(|_|"read".into())
}

type Hits=Vec<(String,usize,String)>;
fn search(root:PathBuf,query:&str,names:bool)->Result<Hits,String>{
    let mut entries=vec![];
    folders::scan(&root,&root,false,&mut entries).map_err(|_|"read")?;
    entries.sort();
    let mut hits=vec![];
    let term=query.to_lowercase();
    for (file,dir) in entries{
        if dir{continue}
        if names{
            if file.rsplit('\\').next().unwrap_or("").to_lowercase().contains(&term){
                hits.push((file,0,String::new()));
            }
        }else if !term.is_empty(){
            let Ok(path)=root.join(&file).canonicalize() else {continue};
            if !path.starts_with(&root){continue}
            let Ok(raw)=fs::read_to_string(path) else {continue};
            for (i,line) in raw.lines().enumerate(){
                let lower=line.to_lowercase();
                if let Some(pos)=lower.find(&term){
                    let start=lower[..pos].chars().count().saturating_sub(36);
                    hits.push((file.clone(),i+1,line.chars().skip(start).take(150).collect()));
                    if hits.len()>=501{break}
                }
            }
        }
        if hits.len()>=501{break}
    }
    Ok(hits)
}

#[tauri::command]
pub async fn search_folder(state:State<'_,Reader>,query:String,names:bool)->Result<Hits,String>{
    let root=state.folder.lock().unwrap().clone().ok_or("missing")?;
    tauri::async_runtime::spawn_blocking(move||search(root,&query,names)).await.map_err(|_|"read".to_owned())?
}

#[test]
fn search_modes(){
    let root=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures").canonicalize().unwrap();
    assert!(search(root.clone(),"互链",true).unwrap().iter().any(|(p,n,_)|p=="互链 样本.md"&&*n==0));
    assert_eq!(search(root,"第一段重复文字",false).unwrap().iter().filter(|(p,_,_)|p=="互链 样本.md").count(),2);
    assert!(absolute("../outside").is_err());
}
