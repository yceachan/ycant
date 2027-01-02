<img align="right" width="64" src="mark.svg" alt="ycant">

# ycant

![v0.1.0](https://img.shields.io/badge/v0.1.0-123f43?style=flat-square)[![MIT](https://img.shields.io/badge/MIT-6dd9a0?style=flat-square)](LICENSE)

[写作指南](docs/writing.md) · [图表引擎 pele-elk-enhance](https://github.com/yceachan/pele-elk-enhance)

## BG

`ycant` 是对`typora` 的`tarui` 跨平台开源免费平替方案，旨在保证typora同款LaTex、图床、实时编辑等优秀特性的同时，提供更好的Linux中文输入法支持、mermaid渲染表现力等。 

- Mermaid 流程图使用 [pele-elk-enhance](vendor/pele-elk-enhance/NOTICE) 的随附源码。编辑器和导出共用同一套 ELK 布局和[主题样式](src/flowchart.css)，串联的子图可独立排版，并沿主路径对齐。配色与单图覆盖见[引擎的 CSS 指南](https://github.com/yceachan/pele-elk-enhance/blob/main/docs/flowchart-css.md)。
  - see it looks :
![图片](https://ali-oss-yceachan.oss-cn-chengdu.aliyuncs.com/img-bed-typora/ycant-P8fkRd.png)
- 主要在`fedora` ; `windows` 平台上维护，提供`rpm`、`win`、`appimage`、`deb` 分发。
## Getting Start

### Release

从 [GitHub Releases](https://github.com/yceachan/ycant/releases) 下载对应平台的安装包，校验值见同一版本的 `SHA256SUMS`。

- **Fedora x86_64**　`sudo dnf install ./ycant-*.rpm`
- **Debian / Ubuntu amd64**　`sudo apt install ./ycant_*_amd64.deb`
- **Linux x86_64**　`chmod +x ycant_*.AppImage` 后运行 `./ycant_*.AppImage`
- **Windows x64**　运行 `*-setup.exe`，安装到当前用户目录。

```sh
ycant "目录/笔记.md"    # 或启动后按 Ctrl+O 打开
```

> 常用快捷键：`Ctrl+P` 切文件 · `Ctrl+Shift+F` 工作区全文搜索 · `Ctrl+/` 源码模式 · `Ctrl+Shift+L` 侧栏 · `F8` 专注 · `F11` 全屏 · `Ctrl+Shift+P` 打印。完整用法见 [写作指南](docs/writing.md)；图床上传直接复用 `PATH` 中的 PicGo CLI 3。

### From Source

依赖：Node.js 22、稳定版 Rust、[just](https://just.systems/)、[Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)（Fedora 包清单见 [.github/workflows/desktop.yml](.github/workflows/desktop.yml)）。

```sh
git clone https://github.com/yceachan/ycant.git
cd ycant
just                            # 查看命令帮助，等同于 just help
just doctor                     # 检查 Node.js、npm、Rust 和平台构建工具
just setup                      # 按锁文件安装前端依赖（npm ci）
just install                    # 退出应用后构建并安装（卸载：just uninstall）
```

后续更新时，退出 ycant，在源码目录执行 `just update`。命令会用 `git pull --ff-only` 快进当前分支，再调用 `host::install` 重新构建并安装。拉取失败时不会执行安装。

本地 `just install` 和 `just update` 为 ycant 主程序启用 Rust 增量编译。首次构建建立缓存，后续升级可复用同一源码目录的 `src-tauri/target`。前端资源仍需打入可执行文件。`just package` 和 CI 使用正式发行配置。

### 发布

在干净的工作区执行 `just release`，将当前提交按 [Tauri 配置](src-tauri/tauri.conf.json) 中的版本号推送为 `origin` 上的 `v<版本号>` 标签。[Desktop 工作流](.github/workflows/desktop.yml) 在编辑器测试和各平台构建检查通过后创建 GitHub Release，附上四种安装包、校验值和提交号。

## License

[MIT](LICENSE) © 2026 [yceachan](https://github.com/yceachan).

随包分发的 ELKjs Worker 采用 EPL-2.0，来源与完整许可见安装资源目录 `licenses/NOTICE` 与 `licenses/ELK-LICENSE.md`。
