use crate::{resolve_image, Current};
use std::{collections::HashMap, fs, path::Path, sync::Mutex};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tokio::{process::Command, sync::oneshot};

#[derive(Default)]
pub struct Uploads(Mutex<HashMap<String, oneshot::Sender<()>>>);
#[tauri::command]
pub fn cancel_upload(uploads: State<Uploads>, id: String) {
    if let Some(stop) = uploads.0.lock().unwrap().remove(&id) {
        let _ = stop.send(());
    }
}

fn result_url(stdout: &[u8]) -> Result<String, String> {
    // PicGo can prefix the JSON result with progress lines and a log level.
    let text = String::from_utf8_lossy(stdout);
    for line in text.lines().rev() {
        if let Some(start) = line.find("[{") {
            let mut values =
                serde_json::Deserializer::from_str(&line[start..]).into_iter::<serde_json::Value>();
            if let Some(Ok(items)) = values.next() {
                if let Some(url) = items[0]["imgUrl"].as_str() {
                    if url.starts_with("https://") || url.starts_with("http://") {
                        return Ok(url.into());
                    }
                }
            }
        }
    }
    Err("PicGo 未返回图片地址，请检查图床配置和 PicGo 日志".into())
}

async fn upload(uploads: &Uploads, id: String, path: &Path) -> Result<String, String> {
    let mut cmd = Command::new(if cfg!(windows) { "picgo.cmd" } else { "picgo" });
    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }
    run(&mut cmd, uploads, id, path).await
}

async fn run(
    cmd: &mut Command,
    uploads: &Uploads,
    id: String,
    path: &Path,
) -> Result<String, String> {
    let (stop, mut cancelled) = oneshot::channel();
    uploads.0.lock().unwrap().insert(id.clone(), stop);
    let request = cmd
        .args(["upload", "--format", "json"])
        .arg(path)
        .kill_on_drop(true)
        .output();
    let result = tokio::select! {
        _ = &mut cancelled => return Err("已取消上传".into()),
        output = request => output,
    };
    uploads.0.lock().unwrap().remove(&id);
    let output = result.map_err(|e| format!("无法启动 PicGo CLI，请检查 PATH（{e}）"))?;
    if !output.status.success() {
        return Err(format!(
            "PicGo 上传失败（{}），请检查图床配置",
            output.status
        ));
    }
    result_url(&output.stdout)
}

#[tauri::command]
pub async fn upload_local_image(
    current: State<'_, Current>,
    name: String,
    uploads: State<'_, Uploads>,
    id: String,
) -> Result<String, String> {
    let note = current
        .0
        .lock()
        .unwrap()
        .file
        .clone()
        .ok_or("请先保存文档")?;
    upload(&uploads, id, &resolve_image(&note, &name)?).await
}

#[tauri::command]
pub async fn pick_image(app: AppHandle) -> Result<Option<(String, Vec<u8>)>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("图片", &["png", "jpg", "jpeg", "gif", "webp", "avif"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif"
    ) {
        return Err("不支持的图片类型".into());
    }
    let data = fs::read(path).map_err(|e| e.to_string())?;
    Ok(Some((ext, data)))
}
#[tauri::command]
pub async fn upload_image(
    uploads: State<'_, Uploads>,
    id: String,
    image: Vec<u8>,
    extension: String,
) -> Result<String, String> {
    if !matches!(
        extension.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif"
    ) {
        return Err("不支持的图片类型".into());
    }
    let temp = tempfile::Builder::new()
        .prefix("ycant-")
        .suffix(&format!(".{extension}"))
        .tempfile()
        .map_err(|e| e.to_string())?;
    fs::write(temp.path(), image).map_err(|e| e.to_string())?;
    upload(&uploads, id, temp.path()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[tokio::test(flavor = "current_thread")]
    async fn cancel_running_upload() {
        let uploads = Uploads::default();
        let temp = tempfile::tempdir().unwrap();
        let pid = temp.path().join("pid");
        let mut fake = Command::new("sh");
        fake.args(["-c", r#"echo $$ > "$3"; exec sleep 30"#]);
        let cancel = async {
            while !pid.exists() {
                tokio::task::yield_now().await
            }
            uploads
                .0
                .lock()
                .unwrap()
                .remove("test")
                .unwrap()
                .send(())
                .unwrap();
        };
        let (result, ()) = tokio::join!(run(&mut fake, &uploads, "test".into(), &pid), cancel);
        assert_eq!(result.unwrap_err(), "已取消上传");
    }
    #[test]
    fn only_accept_uploaded_urls() {
        assert_eq!(
            result_url(
                br#"progress
[PicGo SUCCESS]: [{"imgUrl":"https://example.org/a.png"}]"#
            )
            .unwrap(),
            "https://example.org/a.png"
        );
        assert!(result_url(br#"[{"imgUrl":"file:///private"}]"#).is_err());
        assert!(result_url(b"upload failed").is_err());
    }
}
