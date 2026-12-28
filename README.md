# ycant

一款面向技术写作的单栏 Markdown 桌面编辑器。支持 Fedora 和 Windows，直接读写本地 Markdown 文件。

## Background

写一篇带公式和流程图的笔记时，最常见的动作是改几行源码，再看它和上下文放在一起的效果。ycant 把这两个动作放在同一栏里。将光标移入公式、表格或 Mermaid 图块就能编辑源码，移出后原位恢复排版。需要检查整篇原文时，按 `Ctrl+/` 切换到源码模式。

## Features

- **长文导航**　侧栏按目录浏览文件，按标题层级折叠大纲。点击标题跳转，`Ctrl+Shift+L` 收起侧栏。
- **公式与代码**　输入公式时即时预览并提示错误。围栏代码支持语法高亮、块内全选和复制，引用中的代码保留自身缩进。
- **Mermaid 图表**　[pele-elk-enhance](https://github.com/yceachan/pele-elk-enhance) 为流程图提供紧凑的正交布局。改到一半时仍能看到上一张有效图，宽图可在适配正文和原寸之间切换。
- **图片与链接**　原位修改地址，显示本地和网络图片。配置 PicGo CLI 3 后，粘贴或拖入图片会立即上传到所选图床，也可批量上传文中的本地图片。
- **本地文件**　保留 UTF-8 BOM、未改动的换行和未知语法。其他程序写入文件时自动重载，遇到未保存的编辑则提示冲突，可另存一份保留两版。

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

- [编辑器入口](src/main.ts) 组织文档和编辑命令，[document.ts](src/document.ts) 维护换行信息，[navigation.ts](src/navigation.ts) 管理文件与大纲。
- [Markdown 解析](src/markdown.ts) 处理块结构和编辑按键，[preview.ts](src/preview.ts) 管理原位排版与图表生命周期。
- [Rust 后端](src-tauri/src/main.rs) 处理文件读写和系统对话框，[workspace.rs](src-tauri/src/workspace.rs) 管理目录访问，[picgo.rs](src-tauri/src/picgo.rs) 调用上传工具。

## License

ycant 采用 [MIT](LICENSE) 许可证。随安装包分发的 ELK Worker 采用 EPL-2.0，来源与许可见安装资源目录中的 `licenses/NOTICE` 和 `licenses/ELK-LICENSE.md`。
