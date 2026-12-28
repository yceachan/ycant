#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod picgo;
mod workspace;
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
}
impl Current {
    fn opened(&self, path: &Path) {
        let mut ws = self.0.lock().unwrap();
        if !ws.root.as_ref().is_some_and(|dir| path.starts_with(dir)) {
            ws.root = path.parent().map(Path::to_path_buf);
        }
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
fn write(path: &Path, text: &str) -> io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
    if let Ok(meta) = fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "文件只读"));
        }
        temp.as_file().set_permissions(meta.permissions())?;
    }
    temp.write_all(text.as_bytes())?;
    temp.as_file().sync_all()?;
    temp.persist(path).map_err(|e| e.error)?;
    Ok(())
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
    current.0.lock().unwrap().file = None
}

#[tauri::command]
async fn save_note(
    app: AppHandle,
    current: State<'_, Current>,
    text: String,
    save_as: bool,
) -> Result<Option<PathBuf>, String> {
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
        old.unwrap()
    };
    write(&path, &text).map_err(|e| e.to_string())?;
    current.opened(&path);
    Ok(Some(path))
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
    tauri::Builder::default()
        .manage(Current::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_note,
            new_note,
            save_note,
            local_image,
            workspace::folder,
            workspace::open_entry,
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
        write(&path, source).unwrap();
        assert_eq!(read(path.clone()).unwrap().text, source);
        write(&path, "正文").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "正文");
        assert!(write(root.path(), "无法覆盖目录").is_err());
        assert!(write(&root.path().join("缺失/test.md"), "正文").is_err());
        assert!(resolve_image(&path, "笔记 空格.md").is_err());
    }
}
