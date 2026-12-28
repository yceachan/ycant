#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod library;
mod output;
mod picgo;
mod workspace;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Current(Mutex<Workspace>);
#[derive(Default)]
struct Workspace {
    file: Option<PathBuf>,
    root: Option<PathBuf>,
    watcher: Option<RecommendedWatcher>,
    tree_watcher: Option<RecommendedWatcher>,
    opened: std::collections::HashSet<PathBuf>,
}
impl Current {
    fn opened(&self, path: &Path) {
        let mut ws = self.0.lock().unwrap();
        if !ws.root.as_ref().is_some_and(|dir| path.starts_with(dir)) {
            ws.root = path.parent().map(Path::to_path_buf);
        }
        ws.opened.insert(path.to_owned());
        ws.file = Some(path.to_owned());
    }
}

#[derive(serde::Serialize)]
struct Note {
    path: PathBuf,
    text: String,
}

fn read(path: PathBuf) -> io::Result<Note> {
    let path = path.canonicalize()?;
    let text = fs::read_to_string(&path)?;
    Ok(Note { path, text })
}
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(untagged)]
enum SaveResult {
    Saved(PathBuf),
    Conflict { disk: Option<String> },
}

fn disk_text(path: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

enum Target<'a> {
    SaveAs,
    Update(&'a str),
    Recreate,
}

fn write(path: &Path, text: &str, target: Target<'_>) -> io::Result<SaveResult> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    if let Ok(meta) = fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "文件只读"));
        }
        temp.as_file().set_permissions(meta.permissions())?;
    }
    temp.write_all(text.as_bytes())?;
    temp.as_file().sync_all()?;
    // A save shortcut may beat the file-system notification.
    if let Target::Update(expected) = target {
        let disk = disk_text(path)?;
        if disk.as_deref() != Some(expected) && disk.as_deref() != Some(text) {
            return Ok(SaveResult::Conflict { disk });
        }
    }
    if matches!(target, Target::Recreate) {
        // A different program may have created a replacement since deletion.
        if let Err(e) = temp.persist_noclobber(path) {
            if e.error.kind() == io::ErrorKind::AlreadyExists {
                return Ok(SaveResult::Conflict {
                    disk: disk_text(path)?,
                });
            }
            return Err(e.error);
        }
    } else {
        temp.persist(path).map_err(|e| e.error)?;
    }
    Ok(SaveResult::Saved(path.to_owned()))
}

#[tauri::command]
fn watch_note(
    current: State<Current>,
    on_change: tauri::ipc::Channel<Option<String>>,
) -> Result<(), String> {
    let mut ws = current.0.lock().unwrap();
    ws.watcher = None;
    let path = ws.file.as_ref().ok_or("未打开文档")?;
    let name = path.file_name().unwrap().to_owned();
    // Watch the directory so the subscription survives atomic replacement.
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let error = match event {
            Ok(event)
                if event.need_rescan()
                    || (!matches!(event.kind, EventKind::Access(_))
                        && event.paths.iter().any(|p| p.file_name() == Some(&name))) =>
            {
                None
            }
            Ok(_) => return,
            Err(e) => Some(e.to_string()),
        };
        if let Err(e) = on_change.send(error) {
            eprintln!("发送文档变更通知失败: {e}");
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(path.parent().unwrap(), RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    ws.watcher = Some(watcher);
    Ok(())
}

#[tauri::command]
async fn read_current(current: State<'_, Current>) -> Result<Option<String>, String> {
    let path = current.0.lock().unwrap().file.clone().ok_or("未打开文档")?;
    disk_text(&path).map_err(|e| format!("无法重载文档 · {e}"))
}

#[tauri::command]
async fn open_note(
    app: AppHandle,
    current: State<'_, Current>,
    startup: bool,
) -> Result<Option<Note>, String> {
    let path = if startup {
        std::env::args_os().nth(1).map(PathBuf::from)
    } else {
        app.dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown", "mdx", "txt"])
            .blocking_pick_file()
            .map(|file| file.into_path())
            .transpose()
            .map_err(|e| e.to_string())?
    };
    let Some(path) = path else { return Ok(None) };
    let note = read(path).map_err(|e| e.to_string())?;
    current.opened(&note.path);
    Ok(Some(note))
}

#[tauri::command]
fn new_note(current: State<Current>) {
    let mut ws = current.0.lock().unwrap();
    ws.file = None;
    ws.watcher = None;
}

#[tauri::command]
async fn save_note(
    app: AppHandle,
    current: State<'_, Current>,
    text: String,
    expected: Option<String>,
    save_as: bool,
) -> Result<Option<SaveResult>, String> {
    let old = current.0.lock().unwrap().file.clone();
    let path = if save_as || old.is_none() {
        let name = old
            .as_ref()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            .unwrap_or("未命名.md");
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(name)
            .add_filter("Markdown", &["md", "markdown", "txt"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if path.exists() {
            path.canonicalize().map_err(|e| e.to_string())?
        } else {
            path
        }
    } else {
        old.clone().unwrap()
    };
    let target = if old.as_ref() != Some(&path) {
        Target::SaveAs
    } else {
        expected.as_deref().map_or(Target::Recreate, Target::Update)
    };
    let result = write(&path, &text, target).map_err(|e| e.to_string())?;
    if let SaveResult::Saved(path) = &result {
        current.opened(path);
    }
    Ok(Some(result))
}

fn resolve_image(note: &Path, name: &str) -> Result<PathBuf, String> {
    let dir = note.parent().ok_or("缺少文档目录")?;
    let image = dir.join(name).canonicalize().map_err(|e| e.to_string())?;
    if !image.starts_with(dir)
        || !image.is_file()
        || !matches!(
            image
                .extension()
                .and_then(|s| s.to_str())
                .map(str::to_ascii_lowercase)
                .as_deref(),
            Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "avif")
        )
    {
        return Err("只加载文档目录中的位图".into());
    }
    Ok(image)
}
#[tauri::command]
async fn local_image(
    current: State<'_, Current>,
    name: String,
) -> Result<tauri::ipc::Response, String> {
    let note = current
        .0
        .lock()
        .unwrap()
        .file
        .clone()
        .ok_or("请先保存文档")?;
    let data = fs::read(resolve_image(&note, &name)?).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(data))
}
fn main() {
    rustls::crypto::ring::default_provider()
        .install_default()
        .expect("安装 TLS provider");
    tauri::Builder::default()
        .manage(picgo::Uploads::default())
        .manage(Current::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            output::export_file,
            #[cfg(target_os = "linux")]
            output::export_pdf,
            open_note,
            watch_note,
            read_current,
            new_note,
            save_note,
            local_image,
            workspace::folder,
            workspace::watch_tree,
            workspace::open_entry,
            workspace::link_path,
            workspace::open_web,
            library::recent,
            library::recent_folder,
            library::open_recent,
            library::activate_note,
            library::search_notes,
            library::manage_entry,
            library::image_bytes,
            library::check_link,
            picgo::pick_image,
            picgo::cancel_upload,
            picgo::upload_image,
            picgo::upload_local_image
        ])
        .run(tauri::generate_context!())
        .expect("启动 ycant 失败");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_and_failed_write() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("笔记 空格.md");
        let source = "\u{feff}# 研究  \r\n\n未知块\r\n";
        write(&path, source, Target::SaveAs).unwrap();
        assert_eq!(read(path.clone()).unwrap().text, source);
        write(&path, "正文", Target::Update(source)).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "正文");
        assert!(write(root.path(), "无法覆盖目录", Target::SaveAs).is_err());
        assert!(write(&root.path().join("缺失/test.md"), "正文", Target::SaveAs).is_err());
        assert!(resolve_image(&path, "笔记 空格.md").is_err());
    }

    #[test]
    fn recreate_only_while_missing() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("笔记.md");
        assert_eq!(
            write(&path, "正文", Target::Update("正文")).unwrap(),
            SaveResult::Conflict { disk: None }
        );
        assert!(!path.exists());
        write(&path, "正文", Target::Recreate).unwrap();
        assert_eq!(
            write(&path, "另一份", Target::Recreate).unwrap(),
            SaveResult::Conflict {
                disk: Some("正文".into())
            }
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "正文");
    }

    #[test]
    fn save_requires_the_last_seen_disk_version() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("笔记.md");
        fs::write(&path, "外部").unwrap();
        assert_eq!(
            write(&path, "本地", Target::Update("原文")).unwrap(),
            SaveResult::Conflict {
                disk: Some("外部".into())
            }
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "外部");
        write(&path, "本地", Target::Update("外部")).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "本地");
    }
}
