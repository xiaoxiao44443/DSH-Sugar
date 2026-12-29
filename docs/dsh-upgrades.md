# DSH 升级验收

从 DSH Sugar 项目根目录运行。Sugar 在 `scripts/dsh-linux-arm64-lock.json` 中固定 DSH 的发布版本和目标依赖。该锁记录 npm 11.16.0 按 `--os=linux --cpu=arm64 --libc=glibc --omit=dev --ignore-scripts` 安装时选中的包路径、版本、官方 tarball URL 和 SHA-512。准备脚本逐包校验，再应用 `guest/` 中的适配。Sucrune 提供 Linux 用户环境。Sugar 单独固定 Linux ARM64 版 Node.js，校验官方发行包的 SHA-256 后再打包。`scripts/build-android.ps1` 会在准备镜像后、调用 Gradle 前自动检查实际打包的设置按钮、本地连接恢复行为和诊断依赖。`-SkipGuestPreparation` 会对现有镜像执行同一检查。直接使用 Gradle 时，先运行该入口。

```sh
python scripts/check-dsh-upgrade.py
```

默认读取 `app/build/generated/sugarAssets/guest/rootfs.zip`，也可将候选 ZIP 路径作为第一个参数。脚本会核对锁文件中的 DSH 版本、项目路由和插件创建所用模块的 SHA-256，以及旧版界面还原所需的文件。随后检查设置按钮、诊断选择器和诊断预设的包入口。设置模块变化时，先查看新版「打开配置文件」按钮的结构和点击行为，再决定如何更新适配和摘要。

升级验收时，另外把同一次构建的 `opt/dsh` 解包到本机，使用 Node 24 或该版 DSH 要求的版本启动真实 Host。

```sh
python scripts/check-dsh-upgrade.py path/to/rootfs.zip --host-dsh path/to/opt/dsh
node scripts/check-recovery-profile.mjs
```

第一条会核对候选包与解包目录中的预设入口和会话模块，再调用 [真实 Host 预设检查](../scripts/check-recovery-preset.mjs)，验证固定预设和各项工具实际激活，并检查目录选择、会话归属和文件路由。第二条单独验证临时配置保存、并发锁、版本冲突和原配置隔离。

常规检查会跑会话和附件用例。升级时加上 `--host-dsh`，让[会话管理测试](../scripts/check-session-storage-host.cjs)在临时目录用候选版本的 JSONL 存储验证空列表、会话标题、归档、附件详情和只保留附件，并验证清理归档图片后的消息内容。跨架构时，可通过 `NODE_PATH` 提供宿主平台的原生模块。Windows 上还需在解包目录的 `node_modules/@koromix/` 下放置与 Koffi 版本匹配的 `koffi-win32-x64`（x64 主机），供会话写锁使用。

## Android 真机必测

升级后检查「＋ → 文件 / 相册」的顺序和独立性。「文件」仍打开文档选择器，「相册」在应用内显示。首次打开相册时分别验证拒绝、部分授权（Android 14+）、完整授权和从设置撤销权限。检查竖屏最近项目栏与键盘交替时输入框仍可见，横屏直接进入网格，最近项目栏跟随导航栏的透明度和明暗设置。

分别开关「整条侧边交给 Sugar」验证底部相册。点导航把手或从对话两侧向内滑动，应收起相册并展开对应侧的导航，不切换对话或添加附件。短滑回弹应保留选择。横滑缩略图、全屏相册和预览中的手势不应启动导航。退出预览后再次检查把手。

运行 `node scripts/check-edge-nav.cjs` 检查左右两侧的回弹轨迹和展开中再次快滑的行为。真机偶发换边时，可在调试版用 `adb shell run-as app.dsh.sugar cat shared_prefs/edge-gesture-diagnostics.xml` 读取最近 12 条相关记录。每条按顺序给出毫秒时间戳、来源、起手侧、原因、起手与释放时的可见百分比。`retract` 表示从另一侧拉出后取消，`unfold` 表示展开中再次滑动，`early-switch` 表示导航尚未完全可见时提交了换边。前两种表示触发保护，不能单凭记录判定发生了误切。

用照片和视频跨目录多选，检查预览、取消勾选后的编号、返回、视频暂停和拖动进度、播放期间缩放、切后台停止播放。确认后检查草稿中的附件顺序和文字，确认没有自动发送。测试选择期间切换会话或重载页面时，旧结果不会进入新草稿。

轻点图片或视频画面，检查工具栏淡出和淡入。暂停时中央播放键应保留，播放时切换工具栏不应暂停。工具栏隐藏时，点击原「添加」位置应恢复工具栏，草稿保持不变。双击播放键附近应缩放，不能同时触发播放或切换工具栏。

检查全屏预览的左右滑动衔接，确认横滑时相邻素材跟手移动，上下或斜向拖动时可向四边收回，短距离拖动会回弹。放大时检查平移手势，拖进度条时不能翻页。保持相册打开，从外部删除或移入回收站，核对最近照片、已选项、当前预览和相册计数。切回前台后重复检查。

用开头和中段画面不同、带帧编号的横屏与竖屏视频相邻排列，分别在暂停、播放、工具栏隐藏时左右往返。逐帧检查松手后半秒内的视频区域，滑入的封面应与第 0 帧衔接，中间没有黑帧，播放键和时间轴不应在落页时闪现。短滑回弹后，原视频应保持原来的播放状态。

1. 覆盖安装后，在普通模式点「设置 → 打开配置文件」，确认进入 Sugar 编辑器并显示原配置。记录普通配置的摘要，写入测试内容前保留可还原的副本。
2. 分别进入「临时干净配置」和「内置 DSH」两种诊断模式。在默认诊断工作区使用固定诊断预设，连续发送两轮消息，记录两条不同的提示和回复。切回首页再重开同一对话，并重新加载 WebUI，确认四条消息内容、次序和数量。结束诊断会清除临时会话，应在结束前验收历史。
3. 两种诊断模式都必须在各自的手动终端中用实际 Linux Node 验证 `dns.lookup` 与外网 HTTPS；至少覆盖一个普通域名和模型服务域名。检查 `/etc/resolv.conf`、`nsswitch.conf`、`hosts` 存在，并复验已缓存的诊断镜像。无凭据请求模型根地址返回 401 可证明 DNS/TLS/HTTP 连通，不代表已完成模型鉴权或对话验收。本地测试模型使用回环地址，不能替代这一步。
4. 两种诊断模式都从 DSH 自己的「打开配置文件」进入编辑器。通过该入口保存一条可识别的有效注释，再次打开核对，确认普通配置摘要相同。在侧栏新建终端，实际执行 `pwd` 并检查默认诊断工作目录，再确认能访问 `repair/`。通过导航结束诊断，回到普通模式验证原会话和配置。再次进入诊断时，上一次临时注释和对话应已清理。

在连接 ADB 的真机上用调试版打开一个空白诊断环境，从项目根目录运行 `node scripts/check-recovery-messages.cjs`（Node 22+，`adb` 在 PATH 或通过 `ADB` 指定）。换到另一种诊断模式后再运行一次。脚本会启动和关闭[本机测试模型](../scripts/recovery-test-model.cjs)，建立并清理本次端口转发；多台手机可通过 `ANDROID_SERIAL` 选择。涉及目录选择器、项目路由、文件交付或其他插件接口的上游改动，还应运行对应功能的专项验收。

WebUI 更新后，还要在真机横竖屏查看预览说明页和登录页的安全区，从 HTML 预览 iframe 边缘拖动导航，确认目录选择器仍有手机目录入口，并检查文件菜单是否出现重复操作项。这些布局和触摸行为需在实际 WebView 中验收。

## 普通主页面拖动

插件管理、插件市场、自动化任务及第三方主面板共用 `main` slot。Sugar 从 `[data-slot="main"]` 的父级 MainPanel、再上一层 CenterColumn 定位稳定页面盒；升级时核对这层结构，不按插件 ID 添加手势分支。

普通面板参与的拖动只预览内存中的静态副本，松手确认后才切换真实路由。DSH 切换 main entry 会卸载局部组件，不能先切页再在取消时切回，否则搜索、选中项和展开状态可能重置。副本不保留输入值，未缓存或不能安全捕获时保持原页到提交。抽屉、文档 dock 和 Sugar 设置继续使用各自容器策略。

运行 `node scripts/check-mobile-navigation.cjs`、`node scripts/check-page-motion.cjs`、`node scripts/check-edge-nav.cjs --pane-deck` 和 `node scripts/check-edge-nav.cjs --shell-history`。真机分别进入上述三类页面，检查往返、拖过四分之一再反向拖回、取消、滚动后的预览，以及拖动中页面选择和输入内容不变。浏览器回归也覆盖未知第三方 panel ID 和缺少元素级 View Transition 的情况。

## 0.4.0-rc.2 适配记录

[上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2) 沿用 Node.js 24.22.3，Linux ARM64 glibc 依赖锁包含 668 个包。工作区文件接口改用绝对路径和可选的执行主机标识 `hostId`。本地文件仍由会话所属工作区处理，远程文件保留主机标识，避免误打开手机上的同名文件。

使用 `--host-dsh` 验收时，脚本会用新版接口校验文件菜单参数，并检查目录访问、搜索、终端、交付文件及对话内的图片。将 `DSH_LEGACY_HOST` 分别设为 0.3.0-rc.3 和 0.4.0-alpha.1 解包后的 `opt/dsh` 路径，可检查旧版 v2 工作区迁移和现有 v3 工作区的环境 ID 保留情况。

## 0.4.0-alpha.1 适配记录

[上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.1) 将工作区登记升级到 v3。Sugar 通过 `defaultEnvironmentId` 查询主目录，使用 `resolveBySession` 和会话成员列表确定项目。DSH 环境 ID 与 Sucrune 环境 ID 分开保存。对话管理按工作区 ID 分组，旧附件只在匹配唯一时归组。手机目录的授权和解除方式见[项目与文件](projects-and-files.md#在工作区间共享手机文件夹)。

`check-session-storage-host.cjs` 默认生成 v2 登记和带附件的对话。设置 `DSH_LEGACY_HOST` 指向 0.3.0-rc.3 解包后的 `opt/dsh` 可由旧宿主写入工作区和对话。新宿主连续启动两次，检查归档、恢复、首次操作、环境记录回放、定时任务和附件。测试使用临时目录，不调用模型。

真机升级前请备份原应用数据。首次启动会更新工作区和定时任务存储，旧对话继续运行会写入 `environment/change`。降级时需恢复配套的升级前备份。另在测试机检查同一手机目录创建两个工作区、独立终端、附加目录的文件读写及移除任一工作区后的剩余授权。

## 0.3.0-rc.3 适配记录

- [上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.3) 沿用 Node.js 24.22.3，Linux ARM64 glibc 依赖锁包含 665 个包。桌面自动电脑操作默认在 macOS、Windows 启用。Sugar 的 Linux 环境继续通过 `mobile_use` 操作主屏和虚拟屏。
- 设置页版本文字、工作目录模块注释和客户端构建标识有变化。核对替换位置后更新三处 SHA-256，保留原有设置按钮、工作区路由和相册入口。
- [聊天预设的工具规则](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.3/docs/upgrade-guide/v0.3.0-rc.2/chat-tools/guide.zh.md) 限定为可用的网页搜索和抓取工具。使用 `--host-dsh` 时，[手机工具预设检查](../scripts/check-mobile-presets.mjs) 在临时配置中加载 Sugar 的手机和 ADB 插件，验证标准模式能列出并找到三个手机工具，聊天模式会过滤它们。离线测试用同名占位工具验证网页白名单，不访问网络。
- 真机验收时用内置标准模式新建对话，检查主屏和虚拟屏的快速操作、教学标记和截图。另开内置聊天模式确认不会调用手机工具。自定义预设继续沿用用户的配置。

## 0.3.0-rc.2 适配记录

- [上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2) 沿用 Node.js 24.22.3。Linux ARM64 glibc 依赖锁包含 665 个包，上游移除了独立的 `dsh-cua-bundle`。同步更新开源组件清单。
- 设置模块只变更了版本文字，客户端模块变更了注释和提交标识。更新两处 SHA-256，保留原有配置文件按钮和相册入口。启动模块重排后的两处路径解析补丁仍可应用。
- 真实 Host 测试带上旧配置中的 `agent-loop.agents`，分别验证仅删除对话、清理附件、删除对话及附件，核对未选会话、共享附件和归档状态。页面测试使用 `node scripts/check-edge-nav.cjs --language`，覆盖长按、取消、同名工作区独立全选、分页、部分失败和横竖屏。
- 真机分别在导航展开和收起时，轻点对侧中部空白处或向内短拉后松手，检查收起的竖线停在触摸侧。系统取消触摸和相册短滑取消仍保留原停靠侧。

## 0.3.0-rc.1 适配记录

- [上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.1) 沿用 Node.js 24.22.3。重新解析 Linux ARM64 glibc 目标的 666 个运行时包，同步更新版本锁和开源声明。
- 核对设置模块的配置文件按钮及客户端模块的加载逻辑。本次设置模块仅替换版本文字，客户端模块更新了提交标识。更新对应的大小和 SHA-256 校验，保留原有点击处理和相册入口适配。

## 0.3.0-alpha.1 适配记录

- [上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-alpha.1) 要求 Node.js `^24.22.3 || >=26.13.1`。本次镜像选用 24.22.3，重新生成 Linux ARM64 依赖锁及开源组件清单。
- 普通终端和项目命令共用 DSH 的子进程模块。构建从实际打包的 `dsh-subprocess-local/lib/index.js` 读取 `runner-launch` 的文件名和导出别名，在项目依赖子集上检查函数并生成两端共用的加载器。升级时用 `--host-dsh` 运行[子进程回归](../scripts/check-project-process.cjs)，检查真实命令的输出、错误流和退出状态。真机还要在普通模式打开工作区终端、执行 `pwd`、关闭并重新打开。
- Sugar 为每个项目提供独立的 `/workspace`。新版 DSH 列文件时，运行中会话会取沙箱目录，历史会话会优先取缓存的工作目录。两者都可能丢失项目标识。文件列表适配保留会话头里的原始 `cwd`，由 Sugar 映射到对应项目。无法唯一匹配时应报错，避免打开其他项目。
- [项目路径测试](../scripts/check-project-paths.cjs) 覆盖运行中会话共用相同的目录名、历史会话缓存中带子目录等情况。真机验收时依次打开两个不同项目的历史会话 A → B → A，核对各自的文件列表并确认回到 A 后列表一致。另行检查目录选择器中的手机目录入口。
- 两种诊断模式的消息测试改用 `remote.models.catalog()`。本次真机验证使用本地测试模型，各完成两轮对话、重开和页面刷新。DNS 和 HTTPS 另用外网请求验证，未调用付费模型。

## 0.2.2-rc.5 适配记录

本次固定 npm 官方发布的 327 个 DSH rc.5 包，保留其余依赖版本与 Linux ARM64 glibc 选择，共 671 个安装路径。使用 npm 11.16.0 的完整锁执行 `npm ci --os=linux --cpu=arm64 --libc=glibc --omit=dev --ignore-scripts` 验证后，记录各 tarball 的 SHA-512。

适配逻辑保持不变，只更新三处编译摘要：设置模块显示版本、客户端发布 commit、远程接口的源码位置行号。28 个工作区/插件创建补丁的摘要与替换锚点均在最终镜像中核对；插件管理和配置解析补丁仍可严格应用。发布配套依赖清单同步更新，Sucrune、Node、工具链和第三方许可证保持不变。

rc.5 的搜索自动选择由 DSH 自身处理。用户显式保存的提供方不重置；搜索服务端点独立于模型提供方地址，Sugar 不自动复制凭据或改写 Base URL。rc.4 的拒答错误码仍经失败轮次结束事件收尾，无需改动手机任务和桌宠通知桥接。

本机验收：最终镜像的设置/恢复入口、真实 Host 普通/恢复预设、恢复配置隔离、工作区路径/子智能体/终端/沙箱、手机操作插件，以及四项前端导航回归通过。

真机验收（2026-11-18，PKR110 / Android 15）：同签名覆盖安装后确认运行 rc.5；主配置、会话文件名集合和工作区元数据摘要一致。会话历史、工作区文件及目录选择服务可读。临时配置和内置 DSH 两种恢复模式各完成两轮本地测试模型对话，重开与重载后的历史一致，结束后临时会话清理完成。插件管理、插件市场、自动化任务三页的取消保留 DOM 与往返导航通过。通用的关于页显示安装包名称/图标/版本，源码入口经手机默认浏览器打开仓库。

## 本地连接与离线状态

Sugar 的 WebUI 固定通过 `http://127.0.0.1:<port>/` 连接手机内的 DSH。Android WebView 可能保留 `navigator.onLine = false`，即使本地 Host 仍可达；上游据此暂停重试，显示「连接异常，刷新重试」。

`guest/local-connection-client.json` 只为这个 HTTP 回环页面跳过浏览器在线状态监听，保持真实握手、WebSocket 断开、超时及退避重连逻辑。它不改全局 `navigator.onLine`、不伪造连接成功，也不改变远程页面的离线行为。打包对官方浏览器模块进行 SHA-256 和唯一替换锚点校验；升级 DSH 时需重新审查。

`check-dsh-upgrade.py` 从最终 rootfs 取出浏览器模块，交给 `check-local-connection.cjs` 检查离线启动、离线事件、本地真实断线重试、远程离线暂停与上线恢复。运行时内容变化仍通过镜像摘要更新，现有配置、会话和工作区数据沿用。

真机验收（2026-11-19，Android 15）：原签名覆盖安装后，在网页内模拟 `navigator.onLine = false` 与 offline 事件，既有本地连接保持；主动关闭真实 /api/remote.mux WebSocket 后，约 0.55 秒自动恢复到下一代连接，页面未刷新，未点击手动重连。测试结束还原网页标志并清理监听和调试转发。主配置、56 份会话文件名集合与 38 个工作区映射及元数据摘要均与安装前一致。
