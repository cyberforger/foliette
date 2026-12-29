# Foliette

[English](README.md)

Foliette 是一款 Windows x64 本地 Markdown 阅读器。直接打开文件，在原文旁添加批注和高亮，保留 Markdown 原文不变。无需账号或云端工作区。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/preview-dark.png">
  <img alt="Foliette 阅读与边栏批注预览" src="docs/images/preview-light.png">
</picture>

## 试用

按 **Ctrl + O** 打开文件，**Ctrl + Shift + O** 打开文件夹。选中文字后用 **Ctrl + Alt + M** 批注，**Ctrl + H** 高亮。**Ctrl + Shift + M** 切换右栏，可分别查看批注和高亮。按 **Ctrl + ,** 查看快捷键、调整排版或切换语言。更改语言后立即生效。

- 免安装版需完整解压，并将随附的 DLL 与程序放在同一目录。设置保存在 Windows 用户配置中。
- 安装版按当前用户安装，提供资源管理器入口，默认程序由用户在 Windows 中选择。配置了更新公钥的安装版可手动检查更新。
- 两个版本都需要 WebView2。离线可读本地文档、图表和公式。网络图片需要联网。MDX 按 Markdown 阅读，不执行 JSX。

## 批注迁移

第一次保存标注后，应用在原文旁创建 `设计方案.md.review.json`。移动时将它和 `设计方案.md` 一起带走，重命名时同步修改两个文件名。外部工具可直接读取[协议样例](docs/review.example.json)。写入时保留稳定 ID 和未知字段。未提交草稿仅保存在内存中。

## 开发

准备 Node 24、Python 3.12、Rust stable 的 Windows MSVC 工具链、Visual Studio C++ 构建工具、Windows SDK 和 WebView2。运行 `npm ci`，再运行 `npm run tauri dev`。直接使用 Cargo 或运行浏览器测试前先运行 `npm run build`。Python 测试需要 Playwright 与 Chrome。详见[工程验收与打包](docs/ENGINEERING.md)。

## 许可

采用 [MIT](LICENSE)。移植代码保留 [MarkSide 原许可](third-party/MarkSide-LICENSE)。第三方组件遵循各自的许可。
