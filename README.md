# ycant

单栏 Markdown 桌面编辑器。用 Tauri 2 和系统 WebView 运行，CodeMirror 6 保存编辑状态。正文采用 ea.kb.io 的暖白底、橙褐色链接和衬线标题。把光标移入公式、表格或图块即可在原处编辑源码，移出后恢复排版。Mermaid 输入未完成时保留上次成功的图，并在当前块下显示诊断。

## 写作

启动应用或运行 `ycant "目录/笔记.md"`。拖动侧栏右边缘可调整「文件」和「大纲」共用的宽度，聚焦分隔线后也可以按左右方向键微调。

「文件」列出笔记所在目录，也可以点击文件夹图标切换目录。展开子目录时读取下一层，刷新按钮更新目录列表。切换笔记前会询问是否放弃未保存的修改。

其他程序修改当前文件时，ycant 会自动重载。若有未保存的修改，编辑区保留当前内容并显示冲突提示。点「恢复」读取磁盘最新版本并放弃本地修改，点「保存」用当前内容覆盖磁盘版本。要保留两份，可按 Ctrl+Shift+S 另存为。

「大纲」按 H1 到 H6 的层级排列，长标题自动换行。点击箭头折叠或展开子章节，点击标题跳转。文档没有标题时自动隐藏大纲，仍可用侧栏按钮打开「文件」。

| 操作 | 快捷键 |
| --- | --- |
| 新建、打开 | Ctrl+N、Ctrl+O |
| 保存、另存为 | Ctrl+S、Ctrl+Shift+S |
| 撤销、重做 | Ctrl+Z、Ctrl+Shift+Z |
| 查找、关闭查找 | Ctrl+F、Esc |
| 显示或收起侧栏 | Ctrl+Shift+L |
| 全文源码 | Ctrl+/ |

- 行首输入 `-` 和空格开始列表。Enter 续项，Tab 将当前项及子项缩进到上一项下，Shift+Tab 提升一级。空项回车逐级退出。
- 输入左括号会自动补齐右括号，选中文字再输入左括号可以包住选区。光标在空括号中间时，按 Backspace 成对删除。
- 行内输入 `$\frac{1}{2}$`，浮窗会随输入预览分数或提示错误。移开光标后，正文显示排版结果，错误以黄底红字标出，点击即可修改。独立一行输入 `$$ \frac{1}{2} $$` 显示居中公式。单独输入 `$$` 再回车会补齐结束标记，光标停在中间行。
- 在代码围栏首行写语言名，例如 `c`、`rust` 或 `js`。编辑时保留语法高亮，右上角按钮复制代码正文。未知语言按纯文本显示。在代码块或 Mermaid 源码内按 Ctrl+A 选中块内正文，保留围栏和语言名。从代码正文开始拖选时，选区停在块内。要选中整篇笔记，先把光标移到块外。
- 文件开头用 `---` 包围的 YAML 属性单独高亮，正文中独立成段的 `---` 显示为分隔线。
- 在 `> [!NOTE]` 等提示块内按 Enter 会延续引用前缀和当前缩进。编辑其中的围栏代码时，Tab 和 Shift+Tab 调整代码缩进。复制按钮保留代码自身的缩进和空行，去掉外层引用标记。
- 宽 Mermaid 图默认适应正文宽度。移入图表后点「原寸」可按自然尺寸横向滚动，点「全图」恢复适配。窄屏下缩放按钮常驻。

支持常用标题、强调、引用、表格和 Mermaid。扩展语法可切换到全文源码编辑。文件使用 UTF-8，保留 BOM、未改动的换行和未知语法。保存先写入同目录临时文件，写入完成后替换目标。

### 图片与链接

实时模式下，点击图片、加载失败时的替代文字或链接文字即可选中地址。输入新地址后按 Enter 或移开光标，恢复排版。引用式链接会定位到共用的地址定义。正文也支持编辑独立 `<img>` 标签的 `src`。

正文支持文档目录内的相对路径位图，以及 HTTP 和 HTTPS 图片。打开含外链图片的文档会向图片服务器请求资源，不发送 Referer。Mermaid 内的链接和外部图片继续隔离。

上传使用系统 PATH 中的 PicGo CLI 3 和已有图床配置，可用 `picgo --version` 确认工具可用。工具栏选图、粘贴剪贴板图片或拖入图片文件都会立即上传，无需再次确认。成功后插入 Markdown 图片，失败原因显示在底栏。图床凭据由 PicGo 管理。

点击上传按钮旁的下拉箭头，选择「上传所有图片」，批量上传当前文档引用的本地位图。相同路径只上传一次，成功后统一替换地址，保留替代文字和标题。已有网络地址、代码示例和上传失败的图片保持原样。Ctrl+Z 可一次撤销本次地址替换。

## 开发与安装

需要 Node 22、稳定版 Rust 和 Tauri 2 系统依赖。Fedora 44 使用 GCC、GTK3、WebKitGTK 4.1、OpenSSL、librsvg 的开发包及 rpm-build。Windows x64 使用 Visual Studio C++ 构建工具、MSVC Rust 和 WebView2。完整依赖见[桌面工作流](.github/workflows/desktop.yml)。

安装 [just](https://just.systems/) 后在仓库根目录运行以下命令。

```sh
just setup                  # 首次安装锁定的前端依赖
just dev                    # 启动桌面开发窗口
npx playwright install chromium
just test                   # 浏览器写作流程和 Rust 文件测试
just package                # 为本机打包
just install                # 构建并安装
just uninstall              # 卸载本机版本
```

[host 模块](host/justfile) 按运行 Just 的系统选择打包和安装方式。根目录的 `just install` 等同于 `just host::install`。安装或卸载前请保存文档并退出 ycant。

| 系统 | 打包 | 安装与卸载 |
| --- | --- | --- |
| Fedora x86_64 | RPM，保留 `just rpm` | 使用 `sudo dnf`，已安装相同版本时重装本地 RPM |
| Windows x64 | NSIS，保留 `just nsis` | 在原生 PowerShell 或 CMD 中运行。静默安装到当前用户，卸载时调用该用户注册的卸载程序 |

也可以用 `npm ci` 和 `npm run tauri -- dev` 直接开发。安装包在 `src-tauri/target/release/bundle/`，CI 附件包含安装包、SHA256SUMS 和 COMMIT。升级测试用同一份程序打包出低版本夹具。

## 代码入口

- [main.ts](src/main.ts) 管理文档和编辑命令，[document.ts](src/document.ts) 按编辑事务保留原文换行。
- [navigation.ts](src/navigation.ts) 展示文件与大纲。[markdown.ts](src/markdown.ts) 解析公式、提取标题并处理列表和引用按键，[links.ts](src/links.ts) 定位图片和链接地址，[preview.ts](src/preview.ts) 管理排版和图表实例，[code.ts](src/code.ts) 将高亮结果映射回原文。
- [Rust 后端](src-tauri/src/main.rs) 负责对话框、读写与本地图片。[workspace.rs](src-tauri/src/workspace.rs) 限制目录访问范围，[picgo.rs](src-tauri/src/picgo.rs) 调用上传命令。
- [引擎构建包](vendor/) 来自 pele-elk-enhance 0.1.3 的提交 `2ec6dff3ee6f871d0e4b4eebe64fb242c4bf42b8`。依赖及完整性由 package-lock.json 锁定，构建无需另行检出引擎。

代码采用 [MIT](LICENSE)。引擎内 ELK Worker 的 EPL-2.0 及来源见安装资源目录内的 licenses/NOTICE、licenses/ELK-LICENSE.md。
