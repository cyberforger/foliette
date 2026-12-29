use super::{extension, Reader};
use std::{fs, os::windows::fs::MetadataExt, path::{Path, PathBuf}};
use windows::Win32::{Foundation::HWND,System::Com::*,UI::Shell::*};
use tauri::Manager;

pub fn select(state:&Reader, dir:PathBuf)->Result<String,String>{
    let root=dir.canonicalize().map_err(|_|"missing")?;
    if !root.is_dir(){return Err("missing".into())}
    let label=root.to_string_lossy().trim_start_matches(r"\\?\").to_owned();
    *state.folder.lock().unwrap()=Some(root);
    Ok(label)
}

fn picker(owner:isize)->windows::core::Result<Option<PathBuf>>{
    unsafe {
        CoInitializeEx(None,COINIT_APARTMENTTHREADED).ok()?;
        let result=(||{
            let dialog:IFileOpenDialog=CoCreateInstance(&FileOpenDialog,None,CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_DONTADDTORECENT)?;
            if let Err(e)=dialog.Show(Some(HWND(owner as _))){
                if e.code().0 as u32==0x800704c7 { return Ok(None) }
                return Err(e)
            }
            let name=dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path=name.to_string();
            CoTaskMemFree(Some(name.as_ptr().cast()));
            Ok(Some(PathBuf::from(path.map_err(|_|windows::core::Error::from_win32())?)))
        })();
        CoUninitialize();
        result
    }
}

#[tauri::command]
pub async fn pick_folder(window:tauri::Window)->Result<Option<String>,String>{
    let owner=window.hwnd().map_err(|_|"picker")?.0 as isize;
    tauri::async_runtime::spawn_blocking(move ||{
        let dir=std::thread::spawn(move ||picker(owner)).join().map_err(|_|"picker")?.map_err(|_|"picker")?;
        dir.map(|p|select(&window.state::<Reader>(),p)).transpose()
    }).await.map_err(|_|"picker".to_string())?
}

pub fn resolve(state:&Reader, link:&str)->Result<PathBuf,String>{
    let lock=state.folder.lock().unwrap();
    let root=lock.as_ref().ok_or("missing")?;
    let path=root.join(link).canonicalize().map_err(|_|"missing")?;
    if !path.starts_with(root){return Err("outside".into())}
    Ok(path)
}

#[tauri::command]
pub fn reveal(state:tauri::State<'_,Reader>,link:String)->Result<(),String>{
    let path=resolve(&state,&link)?;
    let name=path.to_string_lossy();
    std::process::Command::new("explorer.exe").arg("/select,").arg(name.trim_start_matches(r"\\?\"))
        .spawn().map_err(|_|"missing")?;
    Ok(())
}

type Entries=Vec<(String,bool)>;
pub(super) fn scan(root:&Path,dir:&Path,all:bool,out:&mut Entries)->std::io::Result<()>{
    for entry in fs::read_dir(dir)?.flatten(){
        let Ok(meta)=entry.metadata() else {continue};
        if meta.file_attributes() & 0x400 != 0 {continue}
        let path=entry.path();
        let name=entry.file_name().to_string_lossy().to_lowercase();
        let relative=path.strip_prefix(root).unwrap().to_string_lossy().into_owned();
        if meta.is_dir(){
            if !all && matches!(name.as_str(),".git"|".svn"|"node_modules"|"target"|".venv"|"__pycache__"|".hg"){continue}
            let start=out.len();
            out.push((relative,true));
            if scan(root,&path,all,out).is_err() || (!all && out.len()==start+1){out.pop();}
        }else if meta.is_file() && !name.ends_with(".review.json") && !name.contains(".review.json.") &&
            (all || matches!(extension(&path).as_str(),"md"|"markdown"|"mdx")){
            out.push((relative,false));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn list_folder(state:tauri::State<'_,Reader>,all:bool)->Result<Entries,String>{
    let root=state.folder.lock().unwrap().clone().ok_or("missing")?;
    tauri::async_runtime::spawn_blocking(move ||{
        let mut out=vec![];
        scan(&root,&root,all,&mut out).map_err(|_|"read")?;
        Ok(out)
    }).await.map_err(|_|"read".to_string())?
}

#[test]
fn scoped_tree(){
    let root=std::env::temp_dir().join(format!("foliette-tree-{}",std::process::id()));
    fs::create_dir(&root).unwrap();
    for folder in ["docs","node_modules","empty"] {fs::create_dir(root.join(folder)).unwrap()}
    let files=["docs/a.MD","docs/a.MD.review.json","node_modules/b.md","empty/c.txt"];
    for file in files {fs::write(root.join(file),"").unwrap()}
    let mut out=vec![];
    scan(&root,&root,false,&mut out).unwrap();
    assert_eq!(out,vec![("docs".into(),true),(r"docs\a.MD".into(),false)]);
    out.clear();
    scan(&root,&root,true,&mut out).unwrap();
    assert_eq!(out.len(),6);
    let reader=Reader::default();
    select(&reader,root.clone()).unwrap();
    assert!(resolve(&reader,"..").is_err());
    for file in files {fs::remove_file(root.join(file)).unwrap()}
    for folder in ["docs","node_modules","empty"] {fs::remove_dir(root.join(folder)).unwrap()}
    fs::remove_dir(root).unwrap();
}
