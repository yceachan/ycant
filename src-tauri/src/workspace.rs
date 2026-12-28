use super::{read, Current, Note};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[derive(serde::Serialize)]
pub struct Entry {
    name: String,
    pub path: PathBuf,
    pub directory: bool,
}
#[derive(serde::Serialize)]
pub struct Folder {
    path: PathBuf,
    pub entries: Vec<Entry>,
}

pub(super) fn document(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "md" | "markdown" | "mdx" | "txt"
            )
        })
}

pub(super) fn within(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(root) {
        return Err("路径不在已打开的文件夹内".into());
    }
    Ok(path)
}

pub(super) fn list(path: PathBuf) -> std::io::Result<Folder> {
    let mut entries = Vec::new();
    for item in fs::read_dir(&path)? {
        let item = item?;
        let kind = item.file_type()?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || !(kind.is_dir() || kind.is_file() && document(&item.path())) {
            continue;
        }
        entries.push(Entry {
            name,
            path: item.path(),
            directory: kind.is_dir(),
        });
    }
    entries.sort_by_cached_key(|e| (!e.directory, e.name.to_lowercase()));
    Ok(Folder { path, entries })
}

#[tauri::command]
pub async fn folder(
    app: AppHandle,
    current: State<'_, Current>,
    pick: bool,
    path: Option<PathBuf>,
) -> Result<Option<Folder>, String> {
    let dir = if pick {
        let Some(d) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        d.into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?
    } else {
        let workspace = current.0.lock().unwrap();
        let Some(root) = &workspace.root else {
            return Ok(None);
        };
        match path {
            Some(p) => within(root, &p)?,
            None => root.clone(),
        }
    };
    let folder = list(dir).map_err(|e| e.to_string())?;
    if pick {
        current.0.lock().unwrap().root = Some(folder.path.clone());
    }
    Ok(Some(folder))
}

#[tauri::command]
pub async fn open_entry(current: State<'_, Current>, path: PathBuf) -> Result<Note, String> {
    let root = current
        .0
        .lock()
        .unwrap()
        .root
        .clone()
        .ok_or("请先打开文件夹")?;
    let path = within(&root, &path)?;
    if !document(&path) || !path.is_file() {
        return Err("请选择 Markdown 或文本文件".into());
    }
    let note = read(path).map_err(|e| e.to_string())?;
    current.opened(&note.path);
    Ok(note)
}

#[tauri::command]
pub fn open_web(address: String) -> Result<(), String> {
    let url = tauri::Url::parse(&address).map_err(|e| e.to_string())?;
    if !matches!(url.scheme(), "https" | "http") {
        return Err("仅支持网页链接".into());
    }
    open::that_detached(url.as_str()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn link_path(current: State<Current>, name: String) -> Result<PathBuf, String> {
    let ws = current.0.lock().unwrap();
    let dir = ws
        .file
        .as_deref()
        .and_then(Path::parent)
        .ok_or("请先保存当前文档")?;
    let path = within(ws.root.as_deref().unwrap_or(dir), &dir.join(name))?;
    if !document(&path) || !path.is_file() {
        return Err("请选择 Markdown 或文本文件".into());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tree_only_lists_notes_inside_the_root() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("目录");
        fs::create_dir_all(root.join("分组")).unwrap();
        for name in ["笔记.MD", ".hidden.md", "image.jpg"] {
            fs::write(root.join(name), "").unwrap();
        }
        let folder = list(root.canonicalize().unwrap()).unwrap();
        assert_eq!(
            folder
                .entries
                .iter()
                .map(|e| e.name.as_str())
                .collect::<Vec<_>>(),
            ["分组", "笔记.MD"]
        );
        assert!(within(&folder.path, &root.join("..")).is_err());
        assert!(within(&folder.path, &folder.entries[1].path).is_ok());
    }
}

#[tauri::command]
pub fn watch_tree(
    current: State<Current>,
    channel: tauri::ipc::Channel<Option<String>>,
) -> Result<(), String> {
    let root = current
        .0
        .lock()
        .unwrap()
        .root
        .clone()
        .ok_or("请先打开文件夹")?;

    use notify::{event::ModifyKind, EventKind, RecursiveMode, Watcher};
    let mut watcher = notify::recommended_watcher(move |evt: notify::Result<notify::Event>| {
        let msg = match evt {
            Ok(e)
                if e.need_rescan()
                    || matches!(
                        e.kind,
                        EventKind::Create(_)
                            | EventKind::Remove(_)
                            | EventKind::Modify(ModifyKind::Name(_))
                    ) =>
            {
                None
            }
            Ok(_) => return,
            Err(e) => Some(e.to_string()),
        };
        if let Err(e) = channel.send(msg) {
            eprintln!("目录变更通知失败 · {e}")
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    current.0.lock().unwrap().tree_watcher = Some(watcher);
    Ok(())
}
