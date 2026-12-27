# ycant

单栏 Markdown 桌面编辑器。用 Tauri 2 和系统 WebView 运行，CodeMirror 6 保存编辑状态。把光标移入公式、表格或图块即可在原处编辑源码。移出后恢复排版。Mermaid 输入未完成时保留上次成功的图，并在当前块下显示诊断。

## 使用

打开应用或运行 `ycant "目录/笔记.md"`。文本使用 UTF-8，保留 BOM、未改动的换行和未知语法。保存先写入同目录临时文件，写入完成后再替换目标。

| 操作 | 快捷键 |
| --- | --- |
| 新建、打开 | Ctrl+N、Ctrl+O |
| 保存、另存为 | Ctrl+S、Ctrl+Shift+S |
| 撤销、重做 | Ctrl+Z、Ctrl+Shift+Z |
| 查找、关闭查找 | Ctrl+F、Esc |
| 全文源码 | Ctrl+/ |

支持常用标题、强调、列表、引用、代码、表格、KaTeX 和 Mermaid。图片预览限于文档目录内的位图。远程图片显示替代文字，链接保留文字和原始地址，应用不发起导航。复杂扩展语法可在源码模式编辑。

## 构建

需要 Node 22、稳定版 Rust 和系统的 Tauri 2 构建依赖。Fedora 44 使用 GCC、GTK3、WebKitGTK 4.1、OpenSSL、librsvg 的开发包及 rpm-build。Windows x64 使用 Visual Studio C++ 构建工具、MSVC Rust 和 WebView2。完整环境见 [桌面工作流](.github/workflows/desktop.yml)。

```sh
npm ci
npm run tauri -- dev
# Fedora
npm run tauri -- build --ci --bundles rpm
# Windows
npm run tauri -- build --ci --bundles nsis
```

安装包输出到 `src-tauri/target/release/bundle/`。CI 附件包含安装包、SHA256SUMS 和 COMMIT。升级测试用同一份程序打包出低版本安装夹具。

## 实现与测试

- [main.ts](src/main.ts) 负责编辑命令和未保存保护，[document.ts](src/document.ts) 按编辑事务保留原文换行。
- [preview.ts](src/preview.ts) 用语法树定位排版范围，按围栏位置映射保留图表实例。[Rust 后端](src-tauri/src/main.rs) 管理系统对话框、当前路径、图片范围和原子替换。
- [引擎构建包](vendor/) 来自 [pele-elk-enhance 0.1.2 · 5d9c3e9](https://github.com/yceachan/pele-elk-enhance/commit/5d9c3e9bdfc09025022b0d29ad19c9b5f8c1665c) 的 npm pack，依赖版本及完整性由 package-lock.json 锁定。更新时重新构建、打包并安装 tgz。
- `npx playwright install chromium` 后运行 `npm test` 验证浏览器写作流程。执行 `cargo test --release --locked --manifest-path src-tauri/Cargo.toml` 验证文件读写。安装、升级和卸载在 CI 隔离环境执行。

代码采用 [MIT](LICENSE)。引擎内 ELK Worker 的 EPL-2.0 及来源见安装资源目录内的 licenses/NOTICE、licenses/ELK-LICENSE.md。
