# Foliette 工程验收 · 0.4.0

当前是 Windows x64 本地候选构建。本文记录可复现的检查及尚未取得的证据。

## 测试与结果

在项目根目录安装锁定依赖、准备 Python 3.12 和 Chrome。通过 `python -m pip install playwright` 安装驱动。原生窗口脚本各自使用临时 WebView2 用户目录，按顺序运行，避免两个窗口争夺焦点。不要将真实文档或真实批注作为可写样本。

| 入口 | 样本及预期 | 本次检查 |
| --- | --- | --- |
| `python -X utf8 tests/reader.py` | 《雾港夜航》原始版保留 Arduino 误标，3 个图、4 个公式、4 张表、5 个代码块。修正版分别为 4、4、4、4。720、1380、1800 宽度无整页横向滚动。跨格式、重叠、失联、撤销和外部冲突不丢记录。 | 通过，Chrome 模拟文件桥 |
| `python -X utf8 tests/layouts.py` | 离线读取《布局与回退》，回环、跨子图、密集分支各保留 6、5、11 条有向边。三引擎分别导出 SVG 和视图宽高。 | 已运行三引擎，详见下节 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --features installed` | 中文路径、成对迁移、单独改名、只读旁文件、末条清理、并发提交、编辑器参数与相对路径限制。 | 9 项通过 |
| `python -X utf8 tests/sync_windows.py` | 临时创建只读目录、双窗口、重复段落、长文档与互链。失效 JSON 不覆盖，写入失败保留输入，修改同一条记录必须显式选择。 | 通过 |
| `python -X utf8 tests/workspace_windows.py` | 文件与文件夹入口、拖出新窗口、关窗草稿、代码定位、重启、搜索、CSS 热更新、键盘组合及聚焦。三种后缀使用含中文空格路径。空文件有提示，无效 UTF-8 被拒绝，均不写入原文或新建旁文件。 | 通过 |
| `python -X utf8 tests/portable_windows.py` | 校验 SHA256SUMS，解压到带中文空格路径，保留配置替换程序，重新打开后检查主题、语言和批注，原文与旁文件字节不变。 | 通过。本机从 M6 试用程序替换为本轮包，两者版本号均为 0.4.0 |
| `python -X utf8 tests/update_windows.py` | 临时密钥、本机回环地址与不可执行载荷。检查手动触发、下载失败、签名不符、成功验签、推迟和草稿拦截。 | 通过。未启动真实安装程序 |

普通原生脚本使用环境变量 `FOLIETTE_TEST_EXE` 指向对应构建。更新演练使用独立的 `cargo build --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol,rehearsal` 调试程序。该程序固定回环地址并禁止安装，不可用于分发。普通安装版不接受演练密钥和端口。便携替换测试可用 `FOLIETTE_PREVIOUS` 指向包含旧程序的目录。

## Mermaid 技术基线

正式程序使用 Pele，后台线程按文档复用，单图 7 秒超时。失败保留源码，后续图重新建立线程，SVG 经清理后插入。布局对照用 Mermaid 11 及 ELK 开发依赖，产物保存在 `src-tauri/target/layouts`，不进入正式包。下表为相同输入下的 SVG viewBox，单位为 SVG 坐标。

| 引擎 | 回环 | 跨子图 | 密集依赖 |
| --- | --- | --- | --- |
| Pele | 552 × 205 | 155 × 628 | 652 × 240 |
| Dagre | 612 × 232.5 | 228.5 × 586 | 710 × 278 |
| ELK | 690 × 177.5 | 148 × 540.5 | 717.5 × 248 |

以上是调参前的基线。另用同一离线对照页加入《雾港夜航 修正》的九边流程图，各引擎预热一轮，再循环五轮。Chrome 本机每组 20 次调用的耗时中位数约为 Pele 1.1 ms、Dagre 43 ms、ELK 63 ms，不含应用启动、线程通信及显示。四图均保留 6、5、11、9 条边。ELK 的跨子图输出较短，但回环图把起点排在右端，密集图的正交路径有长距离并行段。Pele 在回环和密集图上更紧凑，继续作为正式引擎。Dagre 和 ELK 仅作对照，没有新增正式依赖。

M6-05a 采用 144 单位换行宽度、48 节点间距与 44 层间距。保留方向与显式样式，主题变量同时应用于正文和查看器。正文小图不放大，大图缩至原宽的 87.5% 后在图内横滚，纵向随正文滚动。查看器内方向键平移，+ / - 缩放，0 适应窗口，Esc 返回。窄窗临时大纲仍会覆盖左侧，请收起后阅读。

## 批注协议与迁移

同目录 `<完整文件名>.review.json` 是持久数据源。UTF-8，版本 1，顶层 items 为数组。详见 [示例](review.example.json) 和 [字段验证](../src/review/store.ts)。

- id 唯一且稳定，kind 为 comment 或 highlight，createdAt 和 updatedAt 使用 ISO 8601，author 可省略。评论有 body 和 resolved，高亮有 yellow、green、blue、purple 四种 color。
- anchor.exact 是渲染选区的文字。start、end 是渲染文本索引中的 UTF-16 码元偏移，左闭右开。prefix 和 suffix 各最多取 80 个码元再合并空白，headingPath 是标题路径。line 为可选源码行提示。外部工具不可把偏移当成 Markdown 字节位置。
- 外部工具修改前重新读取，保留未知字段、锚点及无关条目，写临时文件后同目录替换。应用进程间使用互斥与旧内容比较。外部写入者若不协作，无法保证最终比较与替换之间没有竞态。相同条目冲突时不静默覆盖。
- 迁移时同时复制原文及同名旁文件。解决不删除数据。仅剩高亮时保留旁文件。删除最后一项后清理空旁文件。失联记录保留，原文恢复唯一匹配后重新关联。预览页首次成功保存标注后保留。草稿与撤销历史仅在内存。

## 构建与候选分发

1. Windows x64，Node 24、Python 3.12、Rust stable、MSVC 及 WebView2。先 `npm ci`、`npm run build`，再运行测试。免安装版用 `cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol`，单独保存 exe 及需要的 WebView2Loader.dll 后再构建安装版。
2. `python -X utf8 scripts/audit.py` 校验版本、候选文件路径、常见密钥与用户路径模式。读取 npm 生产依赖和 Cargo 目标平台依赖，附第三方声明、MarkSide 原许可及 MPL 组件来源。缺少许可文本会阻止打包。扫描不等于完整法律或个人资料审核。GNU 本地构建可传入由相同目标和特性生成的 Cargo metadata JSON。
3. `npm run build:installer` 生成当前用户 NSIS 包。分发脚本 `python -X utf8 scripts/package.py <免安装目录> <安装包路径>` 只能使用空的 assets 输出目录。产物包含 ZIP、安装包、第三方声明、依赖清单和校验和。分发目录不包括测试文档、草稿或本地配置。
4. [GitHub Actions](../.github/workflows/windows.yml) 支持手动运行及与版本匹配的 v 标签。仅生成候选附件，无发布权限。正式版将公钥文件内容作为变量 FOLIETTE_UPDATE_PUBLIC_KEY，私钥和口令分别放入 TAURI_SIGNING_PRIVATE_KEY 和 TAURI_SIGNING_PRIVATE_KEY_PASSWORD 仓库机密。没有密钥时允许本地未签名构建，标签构建拒绝生成无签名更新。Tauri 更新签名不等同于 Authenticode。
5. 仅安装版且配置公钥时允许主动查询 Releases 的 latest.json。展示版本和说明，用户确认后下载并由 Tauri 插件验签。已验证字节暂存在当前进程，关窗后需重新下载。启动安装前检查未提交草稿、正在保存或移动的标签和其他 Foliette 进程。保留偏好与会话，避免强制关闭其他窗口。

## 发布前仍需验证

- AC01–AC05 已覆盖命令行打开、文件树、草稿保留、拖出新窗口、搜索与历史。仍需实际资源管理器双击和向已有窗口拖动。
- AC06–AC08 已覆盖尺寸和标注行为，半屏宽图的可读性和整体视觉质量另评审。
- AC09–AC14 由多窗口、外部更新、失联与生命周期测试覆盖。AC15 已分项覆盖语言、偏好、CSS 和离线内容。
- 保留安装与卸载、任务栏最近项和实际编辑器跳转手测。本机没有可用的隔离 Windows 实例，未运行安装程序。工作流须上机验证。
- 发布前需要两个不同版本的正式候选包做覆盖升级、真实 Releases 清单及密钥配对验证，复测 AC01–AC15，单独确认版本、签名与发布内容。未设置生产公钥的构建不会检查更新。
