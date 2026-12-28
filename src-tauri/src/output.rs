use std::{io::Write, path::PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

fn choose(app: &AppHandle, kind: &str, name: &str) -> Result<Option<PathBuf>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name(format!("{name}.{kind}"))
        .add_filter(kind.to_ascii_uppercase(), &[kind])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut path = file.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension(kind);
    }
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(kind))
    {
        return Err(format!("请使用 .{kind} 扩展名"));
    }
    Ok(Some(path))
}

#[tauri::command]
pub async fn export_file(
    app: AppHandle,
    kind: String,
    name: String,
    data: Vec<u8>,
) -> Result<bool, String> {
    if !matches!(kind.as_str(), "svg" | "png" | "html") {
        return Err("导出格式错误".into());
    }
    let Some(path) = choose(&app, &kind, &name)? else {
        return Ok(false);
    };
    let mut temp =
        tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(|e| e.to_string())?;
    temp.write_all(&data).map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn export_pdf(
    app: AppHandle,
    webview: tauri::Webview,
    name: String,
) -> Result<bool, String> {
    use std::{cell::RefCell, rc::Rc};
    use webkit2gtk::{PrintOperation, PrintOperationExt};
    let Some(path) = choose(&app, "pdf", &name)? else {
        return Ok(false);
    };
    let temp = tempfile::Builder::new()
        .suffix(".pdf")
        .tempfile_in(path.parent().unwrap())
        .map_err(|e| e.to_string())?
        .into_temp_path();
    let uri = gtk::glib::filename_to_uri(&temp, None).map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    webview
        .with_webview(move |view| {
            let settings = gtk::PrintSettings::new();
            settings.set_printer("Print to File");
            settings.set("output-uri", Some(&uri));
            settings.set("output-file-format", Some("pdf"));
            let op = PrintOperation::new(&view.inner());
            op.set_print_settings(&settings);
            let failure = Rc::new(RefCell::new(None));
            let errors = failure.clone();
            op.connect_failed(move |_, e| *errors.borrow_mut() = Some(e.to_string()));
            let sender = RefCell::new(Some(tx));
            op.connect_finished(move |_| {
                if let Some(tx) = sender.take() {
                    let _ = tx.send(failure.take());
                }
            });
            op.print();
        })
        .map_err(|e| e.to_string())?;
    if let Some(error) = rx.await.map_err(|e| e.to_string())? {
        return Err(error);
    }
    if temp.metadata().map_err(|e| e.to_string())?.len() == 0 {
        return Err("打印未生成 PDF".into());
    }
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}
