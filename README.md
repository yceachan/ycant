# ycant

一款面向技术写作的单栏 Markdown 桌面编辑器。支持 Fedora 和 Windows，直接读写本地 Markdown 文件。

## Background

写一篇带公式和流程图的笔记时，最常见的动作是改几行源码，再看它和上下文放在一起的效果。ycant 把这两个动作放在同一栏里。点击公式或 Mermaid 图块即可编辑源码，移出后原位恢复排版。表格可以直接点进单元格修改。需要检查整篇原文时，按 `Ctrl+/` 切换到源码模式。

## Features

- **笔记导航**　按标题折叠大纲，沿相对链接跨文档跳转，在多个标签页之间切换。用 `Ctrl+P` 快速打开文件，`Ctrl+Shift+F` 搜索整个文件夹。
- **正文编辑**　快捷键设置标题和强调，自动续写编号和任务列表。表格支持增删行列与键盘导航，脚注和正文目录可以回跳。
- **公式与代码**　输入数学命令时提供补全和预览。围栏代码支持语法高亮、行号、折叠和块内选取，引用中的代码保留自身缩进。
- **图片与图表**　粘贴网页内容可转换成 Markdown，配置 PicGo CLI 3 后可以直接上传图片。[pele-elk-enhance](https://github.com/yceachan/pele-elk-enhance) 为流程图提供紧凑的正交布局，支持导出 SVG 和 PNG。
- **文档保护**　外部修改自动重载，有冲突时可对照差异。支持按需开启自动保存、找回草稿、查看历史版本和重建误删文件。
- **阅读与输出**　可跟随系统主题，自定字体、字号和行宽，切换专注、打字机或全屏模式。整篇笔记可打印或导出为 PDF 和 HTML。

从 [Desktop 构建记录](https://github.com/yceachan/ycant/actions/workflows/desktop.yml?query=branch%3Amain) 选择成功的运行，在 Artifacts 下载 `fedora-x86_64` 或 `windows-x64`，解压后安装 RPM 或运行 Windows 安装程序。启动后按 `Ctrl+O` 打开笔记，也可以运行 `ycant "目录/笔记.md"`。更多操作见[写作指南](docs/writing.md)。

## Development

ycant 使用 Tauri 2 和系统 WebView，编辑状态由 CodeMirror 6 管理。开发需要 Node.js 22、稳定版 Rust、[just](https://just.systems/) 和 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。Fedora 的开发包清单和 Windows 构建步骤见[桌面工作流](.github/workflows/desktop.yml)。

```sh
just setup                  # 安装锁定的前端依赖
just dev                    # 启动桌面开发窗口
npx playwright install chromium
just test                   # 编辑器浏览器测试和 Rust 文件测试
just package                # 构建本机安装包
```

安装包位于 `src-tauri/target/release/bundle/`。[host 模块](host/justfile) 在 Fedora x86_64 构建 RPM，在 Windows x64 构建当前用户的 NSIS 安装程序。退出应用后可用 `just install` 构建并安装，用 `just uninstall` 卸载。

- [编辑器入口](src/main.ts) 组织文档和编辑命令，[document.ts](src/document.ts) 维护换行信息，[navigation.ts](src/navigation.ts) 管理文件与大纲，[recovery.ts](src/recovery.ts) 管理本地草稿和历史版本。
- [Markdown 解析](src/markdown.ts) 处理块结构和编辑按键，[preview.ts](src/preview.ts) 管理原位排版与图表生命周期，[output.ts](src/output.ts) 生成完整文档和图表。
- [Rust 后端](src-tauri/src/main.rs) 处理文件读写和系统对话框，[workspace.rs](src-tauri/src/workspace.rs) 管理目录访问，[library.rs](src-tauri/src/library.rs) 处理搜索和文件操作，[picgo.rs](src-tauri/src/picgo.rs) 调用上传工具。

## License

ycant 采用 [MIT](LICENSE) 许可证。随安装包分发的 ELK Worker 采用 EPL-2.0，来源与许可见安装资源目录中的 `licenses/NOTICE` 和 `licenses/ELK-LICENSE.md`。
