use crate::{resolve_image, Current};
use std::{fs, path::Path, process::Command};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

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

fn upload(path: &Path) -> Result<String, String> {
    let mut cmd = Command::new(if cfg!(windows) { "picgo.cmd" } else { "picgo" });
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd
        .args(["upload", "--format", "json"])
        .arg(path)
        .output()
        .map_err(|e| format!("无法启动 PicGo CLI，请检查 PATH（{e}）"))?;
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
) -> Result<String, String> {
    let note = current
        .0
        .lock()
        .unwrap()
        .file
        .clone()
        .ok_or("请先保存文档")?;
    upload(&resolve_image(&note, &name)?)
}

#[tauri::command]
pub async fn upload_image(
    app: AppHandle,
    image: Option<Vec<u8>>,
    extension: Option<String>,
) -> Result<Option<String>, String> {
    let temporary;
    let path = if let Some(bytes) = image {
        let ext = extension.as_deref().ok_or("缺少图片类型")?;
        if !matches!(ext, "png" | "jpeg" | "webp" | "gif" | "avif") {
            return Err("不支持的图片类型".into());
        }
        temporary = tempfile::Builder::new()
            .prefix("ycant-")
            .suffix(&format!(".{ext}"))
            .tempfile()
            .map_err(|e| e.to_string())?;
        fs::write(temporary.path(), bytes).map_err(|e| e.to_string())?;
        temporary.path().to_owned()
    } else {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("图片", &["png", "jpg", "jpeg", "gif", "webp", "avif"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        file.into_path().map_err(|e| e.to_string())?
    };
    upload(&path).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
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
