use crate::{
    workspace::{document, list, within},
    Current,
};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, State};

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct Recent {
    files: Vec<PathBuf>,
    folders: Vec<PathBuf>,
}

fn recent_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("recent.json"))
}
fn read_recent(app: &AppHandle) -> Result<Recent, String> {
    match fs::read(recent_path(app)?) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Recent::default()),
        Err(e) => Err(e.to_string()),
        Ok(data) => serde_json::from_slice(&data).map_err(|e| e.to_string()),
    }
}
#[tauri::command]
pub fn recent(app: AppHandle, current: State<Current>, remember: bool) -> Result<Recent, String> {
    let mut data = read_recent(&app)?;
    if remember {
        let ws = current.0.lock().unwrap();
        for (target, value) in [(&mut data.files, &ws.file), (&mut data.folders, &ws.root)] {
            if let Some(path) = value {
                target.retain(|p| p != path);
                target.insert(0, path.clone());
                target.truncate(30)
            }
        }
        let path = recent_path(&app)?;
        let mut temp =
            tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut temp, &data).map_err(|e| e.to_string())?;
        temp.flush().map_err(|e| e.to_string())?;
        temp.persist(path).map_err(|e| e.to_string())?;
    }
    Ok(data)
}
#[tauri::command]
pub fn recent_folder(app: AppHandle, current: State<Current>, path: PathBuf) -> Result<(), String> {
    if !read_recent(&app)?.folders.contains(&path) || !path.is_dir() {
        return Err("目录已失效".into());
    }
    current.0.lock().unwrap().root = Some(path);
    Ok(())
}
#[tauri::command]
pub fn open_recent(
    app: AppHandle,
    current: State<Current>,
    path: PathBuf,
) -> Result<crate::Note, String> {
    if !read_recent(&app)?.files.contains(&path) {
        return Err("不在最近文件列表中".into());
    }
    let note = crate::read(path).map_err(|e| e.to_string())?;
    current.opened(&note.path);
    Ok(note)
}
#[tauri::command]
pub fn activate_note(app: AppHandle, current: State<Current>, path: PathBuf) -> Result<(), String> {
    let allowed = current.0.lock().unwrap().opened.contains(&path)
        || read_recent(&app)?.files.contains(&path);
    if !allowed {
        return Err("请先从文件菜单打开笔记".into());
    }
    current.opened(&path);
    Ok(())
}
#[derive(serde::Serialize, Debug)]
pub struct Hit {
    path: PathBuf,
    label: String,
    line: usize,
    snippet: String,
}

fn search(root: &Path, dir: &Path, q: &str, full: bool, results: &mut Vec<Hit>) -> io::Result<()> {
    for e in list(dir.to_owned())?.entries {
        if results.len() >= 200 {
            break;
        }
        if e.directory {
            search(root, &e.path, q, full, results)?;
            continue;
        }
        let label = e
            .path
            .strip_prefix(root)
            .unwrap()
            .to_string_lossy()
            .into_owned();
        if !full {
            if label.to_lowercase().contains(q) {
                results.push(Hit {
                    path: e.path,
                    label,
                    line: 0,
                    snippet: String::new(),
                })
            }
            continue;
        }
        let text = fs::read_to_string(&e.path)
            .map_err(|err| io::Error::new(err.kind(), format!("{label} · {err}")))?;
        for (i, line) in text.lines().enumerate() {
            let lower = line.to_lowercase();
            if let Some(offset) = lower.find(q) {
                let start = lower[..offset].chars().count().saturating_sub(32);
                results.push(Hit {
                    path: e.path.clone(),
                    label: label.clone(),
                    line: i + 1,
                    snippet: line
                        .chars()
                        .skip(start)
                        .take(180)
                        .collect::<String>()
                        .trim()
                        .to_owned(),
                });
                if results.len() >= 200 {
                    break;
                }
            }
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn search_notes(
    current: State<'_, Current>,
    query: String,
    full: bool,
) -> Result<Vec<Hit>, String> {
    let Some(root) = current.0.lock().unwrap().root.clone() else {
        return if full {
            Err("请先打开工作区".into())
        } else {
            Ok(Vec::new())
        };
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut results = Vec::new();
        search(&root, &root, &query.to_lowercase(), full, &mut results)
            .map_err(|e| e.to_string())?;
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}
fn change(root: &Path, path: &Path, action: &str, name: &str) -> Result<PathBuf, String> {
    let source = within(root, path)?;
    let parent = if source.is_dir() {
        source.as_path()
    } else {
        source.parent().unwrap()
    };
    if action == "reveal" {
        open::that_detached(parent).map_err(|e| e.to_string())?;
        return Ok(source);
    }
    if source == root && action != "create" {
        return Err("无法修改工作目录本身".into());
    }
    let dest = match action {
        "delete" => {
            let trash = root.join(".ycant-trash");
            fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
            let trash = within(root, &trash)?;
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            trash.join(format!(
                "{stamp}-{}",
                source.file_name().unwrap().to_string_lossy()
            ))
        }
        "move" => within(root, &root.join(name))?.join(source.file_name().unwrap()),
        "create" | "rename" => {
            if name.starts_with('.') || name.contains(['/', '\\', ':']) || name.trim().is_empty() {
                return Err("请输入有效名称".into());
            }
            let dest = if action == "create" {
                parent.join(name)
            } else {
                source.with_file_name(name)
            };
            if (action == "create" || source.is_file()) && !document(&dest) {
                return Err("请保留 Markdown 或文本扩展名".into());
            }
            dest
        }
        _ => return Err("未知文件操作".into()),
    };
    if action == "create" {
        fs::File::create_new(&dest).map_err(|e| e.to_string())?;
    } else {
        if dest.symlink_metadata().is_ok() {
            return Err("目标名称已存在".into());
        }
        fs::rename(source, &dest).map_err(|e| e.to_string())?;
    }
    Ok(dest)
}
#[tauri::command]
pub fn manage_entry(
    current: State<Current>,
    path: PathBuf,
    action: String,
    name: String,
) -> Result<PathBuf, String> {
    let mut ws = current.0.lock().unwrap();
    let root = ws.root.as_deref().ok_or("请先打开文件夹")?;
    let dest = change(root, &path, &action, &name)?;
    if matches!(action.as_str(), "move" | "rename") {
        let moved = |old: &PathBuf| match old.strip_prefix(&path) {
            Ok(p) if p.as_os_str().is_empty() => dest.clone(),
            Ok(p) => dest.join(p),
            Err(_) => old.clone(),
        };
        ws.file = ws.file.as_ref().map(moved);
        ws.opened = ws.opened.iter().map(moved).collect();
    }
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manage_and_find_notes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let sub = root.join("子目录");
        fs::create_dir(&sub).unwrap();
        let a = change(&root, &root, "create", "测试.md").unwrap();
        fs::write(&a, "a\n查找正文").unwrap();
        let b = change(&root, &a, "rename", "新名.md").unwrap();
        let c = change(&root, &b, "move", "子目录").unwrap();
        assert!(change(&root, &c, "move", "..").is_err());
        let mut hits = vec![];
        search(&root, &root, "正文", true, &mut hits).unwrap();
        assert_eq!(hits[0].line, 2);
        assert_eq!(hits[0].path, c);
        hits.clear();
        let long_line = format!("{}MMU映射", "前文".repeat(180));
        fs::write(&c, &long_line).unwrap();
        search(&root, &root, "mmu", true, &mut hits).unwrap();
        assert!(hits[0].snippet.contains("MMU映射"));
        hits.clear();
        search(&root, &root, "新名", false, &mut hits).unwrap();
        assert_eq!(hits.len(), 1);
        let saved = change(&root, &c, "delete", "").unwrap();
        assert!(!c.exists());
        assert_eq!(fs::read_to_string(saved).unwrap(), long_line);
    }
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .referer(false)
        .build()
        .map_err(|e| e.to_string())
}
fn remote(address: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(address).map_err(|e| e.to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("不支持的地址".into());
    }
    Ok(url)
}
#[tauri::command]
pub async fn image_bytes(address: String) -> Result<tauri::ipc::Response, String> {
    let response = client()?
        .get(remote(&address)?)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let data = response.bytes().await.map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(data.to_vec()))
}
#[tauri::command]
pub async fn check_link(
    current: State<'_, Current>,
    address: String,
    image: bool,
) -> Result<(), String> {
    if address.starts_with("https://") || address.starts_with("http://") {
        let client = client()?;
        let url = remote(&address)?;
        let mut res = client
            .head(url.clone())
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if res.status() == 405 || res.status() == 501 {
            res = client.get(url).send().await.map_err(|e| e.to_string())?
        }
        res.error_for_status().map_err(|e| e.to_string())?;
    } else {
        let ws = current.0.lock().unwrap();
        let note = ws.file.as_deref().ok_or("请先保存当前文档")?;
        if image {
            crate::resolve_image(note, &address)?;
        } else {
            let path = within(
                ws.root.as_deref().ok_or("请先打开文件夹")?,
                &note.parent().unwrap().join(address),
            )?;
            if !path.is_file() {
                return Err("目标不是文件".into());
            }
        }
    }
    Ok(())
}
