# Sugar 启动与文件调用链：2026-12-03 历史研究

> 2026-12-04 状态更新：本文保留 12 月 3 日组合试验的历史结果，不代表每一项当前仍保留。后续独立对照保留了工具清单延迟解析，撤回了 module-view 单次调用路径转换复用；当前取舍和证据见[两项 Sugar 优化独立对照](android15-sugar-factorial.md)。共享通道仍未建立独立的完整 App 净收益证据；普通 socket 包提示只在自旋开启时减少接收探测，默认 AUTO OFF 不具有这项探测收益。

日期：2026-12-03。**正常未插桩 APK 的正式 ABBA 对照中，可用界面中位时间从 7.818 秒降至 7.069 秒，减少 749 毫秒（9.58%）。** 每版 4 次计时、2 次预热，保留全部样本，没有失败或迟附加样本。收益属于本次组合改动，不能拆称各单项已证明收益。**DSH、Node、插件 rootfs 和 Go core 均未改变。** 最终候选版的两工作区 37 项验收已通过并完成清理；Probe 为 49 项通过、1 项与原基线相同的 `/proc` 错误码断言失败。

结构化数据及来源哈希见[验收证据](validation/android15-startup-followup-20261203.json)。

## 结论范围

独立诊断表明，真实 App 的启动主要仍花在进入 Node 之后。同进程全链研究路线约 3.03 秒到达后端交接，但仍运行 Sucrune 的路径、权限、FD、syscall 兼容和 broker dispatch，并非纯原生 Node，也不是可直接替代正常隔离 worker 的生产方案。普通 App 下相同 glibc Node 的纯原生对照被系统 seccomp 阻止，目前没有同条件的成功时间。

短自旋在 Shell 实验中的收益没有直接复现为完整 App 收益。当前保留共享通道，**AUTO 与亲和分组默认关闭**；已经合入的局部改动只涉及 Sugar/Sucrune，没有修改 DSH、合并语言模块或增加跨调用 metadata 缓存。

## 测量口径

使用同一台 Android 15 ARM64 手机、真实 Sugar 数据/设置/插件。每次结束旧 App 进程再启动，文件系统缓存未清空，因此是“进程冷启动、文件缓存已暖”，不是重启设备后的全冷启动。预热、失败、恢复动作与正式样本分开保留，不按温度或快慢剔除结果。

- `intent → Node`：设备侧启动起点到 Node `performance.timeOrigin`，包括 Android 与 Sugar 前置准备。
- `Node → handoff`：Node 起点到真实 DSH 后端交接；不是聊天页面就绪。
- `loader_begin → loader_settled`：实际模块加载区间，包含在上一项内，不能相加。
- `intent → usable`：真实授权页面已加载、输入框出现且原生遮罩撤下。已有页面或迟附加观测不能冒充一次新启动。

诊断包增加了固定阶段标记，部分实验增加低频调用采样或专用 launcher；最终性能必须用正常未插桩 APK 复测。温度/频率信息在计时区间外采集。电池温度不等于 CPU 温控状态，不能凭电池温度相近断言调度条件相同。

## 正式未插桩 B/C 结果

顺序 B → C → C → B，每块 1 次预热、2 次计时，启动前固定空闲 20 秒。两版都是正常 APK，不插入 Node/DSH 标记或调用采样，不调用模型。结果单位为秒，括号为全部 4 次计时的最小–最大：

| 指标 | B：上一轮整合版 | C：本轮候选 | 中位变化 |
| --- | ---: | ---: | ---: |
| intent → 授权页面导航 | 6.661（6.628–6.770） | 5.944（5.836–5.995） | −717 毫秒 |
| intent → 可用 UI | **7.818（7.767–7.919）** | **7.069（6.997–7.121）** | **−749 毫秒，−9.58%** |
| 导航 → 可用 UI | 1.153（1.139–1.158） | 1.132（1.112–1.161） | −20 毫秒 |

8 次正式样本的首次观测均未已经可用，未用旧页面或迟附加补数；各段中位数不能直接相加成整体中位数。电池温度为 35.2–35.5°C，启动前两组 CPU policy 上限均为 3.072 / 3.5136 GHz，实际频率及运行后上限仍会变化。独立复核未见可解释组间差距的明显已测环境失衡，且每次 C 均快于每次 B；这些窗口外快照仍不能证明全程锁频。固定空闲与 ABBA 减少顺序影响，不等于锁定温控/调度；4 次样本不支持跨设备或显著性结论。计时结束先恢复 B，最终验收后已覆盖 C 并再次核对安装包 SHA 与界面就绪。

依据：`device-production-final/{plan.json,results.jsonl,summary.json,independent-review.json}`。正式测试只有 UI 时间，以下 Node 分段来自独立诊断，不混作本轮未插桩指标。

## 进入 Node 前：约一秒不全是进程启动

后述拓扑试验中，四组 `intent → Node` 中位数为 0.98–1.05 秒。一个正常串行控制块（2 次计时）中：intent→Activity 142–144 ms、Activity→runtime 65 ms、`orphan_cleanup` 235–252 ms、NetworkTools 66–74 ms、内置/helper 刷新 71–78 / 132–134 ms、execute 同步调用 6 ms、execute 返回→Node 约 217–219 ms。

`client_get` 仅 3–5 ms，不含首次 Go Open；首次环境查询才触发 Go 加载和历史完整性验证，不是重新执行约 2500 条历史任务。execute 返回后包含 manager prepare、隔离服务/Binder、worker/JNI、runner 与 ELF/bootstrap，不能整段叫作 IPC、ART 或 V8 初始化。以上有嵌套和异步重叠，不能相加。

**工具清单延迟解析有约 60 ms 的前 Node 阶段证据**：早期同阶段诊断为 145 / 142 ms，中位 143.5 ms；候选为 80 / 84 ms，中位 82.0 ms，差 **61.5 ms**。这与匹配 receipt 时不再解析整个文件列表一致，但不是完整 ABBA 单因素收益，不能等同于正式 UI 改善的 749 ms。真实 App 另有 19 项安装/更新/复用回归，确认复用未触发清单解析、用户修改保留及唯一测试环境删除。

尝试 4 worker 并行验证 Go 历史时，`orphan_cleanup` 中位数由约 243.5 ms 降至 129.5 ms，但 `intent → Node` 约 984→1004 ms，可用 UI 约 7.773→7.787 秒；计划 ABBA 缺最后控制块，只有控制 2 / 候选 4 次计时。这只能证明局部阶段变快，不能证明整机净收益。2 worker 复核同样不足以确立净收益，最终未纳入，Go core 保持原字节。没有跳过历史完整性验证或把已有记录当成永久可信缓存。

依据：`pre-node/source-phase-map.json`、`device-prenode/results.jsonl`、`device-network/results.jsonl`、`core-open/device-core-abba-incomplete-analysis.json`。不与别轮样本强行配对。

## 同进程全链与正常隔离路线

诊断顺序为 AUTO → direct → fork → blocking → blocking → fork → direct → AUTO；每块 1 次预热、1 次计时，**每配置只有 2 次正式样本**。下表为秒，中位数后列两次范围：

| 路线 | intent → Node | Node → handoff | 模块加载 | intent → 可用 UI |
| --- | ---: | ---: | ---: | ---: |
| 正常隔离 worker，共享 + AUTO | 1.052 | 5.222（5.198–5.246） | 4.822 | 7.851（7.835–7.868） |
| 正常隔离 worker，共享 + 阻塞 | 0.983 | 4.451（4.339–4.563） | 4.112 | 6.984（6.880–7.089） |
| 研究 launcher，同进程 FS dispatch | 0.991 | 3.032（3.028–3.035） | 2.852 | 5.297（5.223–5.372） |
| 同一研究 launcher，跨进程 FS broker | 0.990 | 7.372（7.351–7.394） | 6.718 | 10.099（10.034–10.163） |

direct 和研究 fork 都关闭 AUTO/affinity，使用同一个研究 launcher、相同 Node/DSH 与真实加载步骤。direct 的真实首个文件应答记录确认 `guest pid == broker pid` 且 `direct_fs > 0`；fork 为不同 PID 且 `socket_fs > 0`。这里的 `socket_fs` 是“非 direct 的逻辑文件请求”计数，可能含共享传输，不是真实 sendmsg 次数。fork 编译启用共享且保留协商，但这批启动收据没有 active/shared-response 事件，不能证明每轮共享实际启用。direct 只把文件 dispatch 放在同一进程，网络、PTY、fork/control 仍保留所需 socket 路线，没有把 Node 与 Go/ART 合并。

这表说明**同进程全链值得研究，但差额不能当作纯 IPC 费用**：正常路线使用隔离 UID，broker 在 App RuntimeClient JNI；研究 launcher 使用普通 App UID，fork broker 在额外原生父进程，并有自己的监督循环和计数。线程/锁及调度拓扑不同，未记录每个 task 的 cpuset/nice/uclamp。尤其研究 fork 比正常隔离路线慢很多，这个异常尚未定位，不能据此认定“跨进程必然多花 4.34 秒”。两次样本不足以做显著性或跨设备结论。

专用 launcher 的功能验收另有 direct/fork 各 15 项 App 检查，包含 8 项 Node 文件/worker/子进程 fixture，以及真实 wait、输出 EOF、取消和复用。拓扑计时行只记录常驻启动及首个文件应答，不能单凭这些行证明逐轮终止清理。独立功能验收证明其研究路径可操作，不等于完整生产 RuntimeClient 挂载、工作区和权限矩阵已经覆盖；同进程 launcher 未合入正常 APK。

依据：`device-topology/{plan.json,results.jsonl}`、`startup-findings-data.json`、`inprocess/cancel-pipe/app-acceptance.json`。预热不计入表中。

## 共享、自旋与纯原生的边界

另一个同源码配置初筛只改变 shared/AUTO：shared+AUTO 的两次可用 UI 为 7.867 / 10.114 秒，shared+blocking 为 7.122 / 7.140 秒，socket+blocking 为 6.914 / 7.117 秒。后半段 AUTO 同时出现前端阶段变慢，说明不能用一个百分比把全部变化归给文件链。它支持先关闭默认自旋，却**尚未证明共享阻塞比纯 socket 更快**；两者差异仍需更充分的未插桩对照。该轮包含完整范围和高值，没有只挑最快一次。

纯原生尝试使用同字节 glibc Node 24.22.2 与同 loader，在普通 QA App UID 10442 下成功 exec 后，因 ARM64 syscall 99 `set_robust_list` 被 Android seccomp 以 SIGSYS 终止；没有到达成功的 Node/DSH 启动。未绕过 syscall、降低系统限制或用 root 替代。此前 Shell UID 2000 的原生成功只属于另一个执行身份，不能填入此表。Bionic Node 会改变 libc/Node 构建与 addon 兼容条件，也不能冒充同字节对照。当前没有已经验证可用的“最小兼容层 + 直接文件访问”替代基线。

另一个独立系统限制是 App manager 的 `openat2`（syscall 437）会被 seccomp 杀死。因此 Android 构建在编译期禁用该快捷路径，不靠调用后 errno 回退；后续叶 stat 优化不使用它。

依据：`device-native-config/results.jsonl`、`native-config/matrix-manifest.json`、上一轮 `fs-threeway-20261202/native-scope.json`。这些系统拒绝是本机实证，不推断所有 Android 版本都完全相同。

## 约 6.5 万次调用究竟花在哪里

一次真实隔离 worker 的诊断成功配对两端：从 probe 到 handoff 共 **65,566 次请求、1,094 个样本**；模块加载阶段为 **55,615 次请求、909 个样本，阶段长 4.802 秒**。按约 1/64 确定性选样，以请求身份/序数校验及每操作汇总检查配对，固定输出有界聚合，缺失 footer 或样本不接受。

| 模块加载阶段的样本均值 | 时间 |
| --- | ---: |
| guest exchange 完整调用 | 41.57 µs |
| exchange 内服务前段 | 15.87 µs |
| broker dispatch 服务 | 11.02 µs |
| exchange 内服务后段 | 14.67 µs |

分操作外推，exchange 约 **2.266 秒**，其中服务约 **0.589 秒**。它们是包含关系，不是两份可相加成本。stat 请求 30,181 次，估算 exchange 约 1.370 秒、服务约 0.403 秒；带初始读取的 open 8,919 次，约 0.434 / 0.137 秒；close 8,635 次，约 0.237 / 0.007 秒；fstat 5,993 次，约 0.147 / 0.013 秒。

不能把服务外约 1.68 秒全部标作 IPC：它混合收发、复制、校验、记账、自旋、调度与采样本身，且 exchange 不含进入该点之前的 shell-state/channel 锁等待。guest 进程 CPU 包含多线程，服务计时含原锁/路径处理；CPU 与 wall 的测量括号也不完全相同。未采到的操作不外推，不能做一个相加为 100% 的启动饼图，也没有逐请求延迟百分位。

这份证据优先支持减少真实重复查找和调用开销，而不是宣称仅换 IPC 就能消除全部差距。正式性能测试关闭该诊断。

依据：`chain-v3-verified.json`、`integration-review/chain-summary.json`。早期大量日志丢尾的诊断未被接受，未放宽核验条件后并入成功结果。

## DSHA 的“约一秒”为什么不能直接当同条件基线

已读取实际安装 APK：DSHA 包含 DSH `0.2.2-rc.1`、Node `24.19.0`；Sugar 为 DSH `0.2.2-rc.5`、Node `24.22.2`。DSHA 的 backend-ready、browser-ready、运行时间是不同边界，而且支持重新接回已有会话。仅凭界面显示无法确认进程冷启动、完整插件集合或与 Sugar `loader_settled` 完全相同的起止点；本轮未取得其 live profile 的新核验。

没有证据把差距全归给 proot/Bionic、通信或缓存。模块数量本身也不是耗时分解；尤其没有做“禁用语音插件”的正式成对试验，不能认定语音插件是主要原因。DSH 两版已经存在延迟生成 source map 的路径，相关 JS 改写研究仅作差异调查，遵守用户约束未合入。

依据：`dsha/audit-summary.json`、`dsha/apk-audit.json`、`dsha/dex-evidence.json`。

## 当批取舍与后续状态

| 决定 | 方案与理由 |
| --- | --- |
| 保留原有 | OPEN_READ 初始读取、可用 FD 的本地 read/pread 与 broker 回退，不扩大工作区范围 |
| 保留共享通道 | 每连接 metadata/close 共享页与普通 socket 提示；保持 FD/EOF/序号、私有快照、失败不重放和原 dispatch，不称已证明整机净收益 |
| 默认关闭 | AUTO 短自旋及 manager affinity；可选实验实现保留，不能以 Shell 微基准替代完整 App 证据 |
| 合入 | 单请求叶 stat 复用；只省同一 stat 中已成功取得的普通末段重复 fstatat，无跨调用缓存，保留 provider、`.dsh` bind 和 managed inode 转换 |
| 合入 | Sugar NetworkTools 延迟解析：匹配 receipt 时不解码 manifest 文件列表，摘要与安装/更新/用户编辑保护不变；真实 App 19 项通过且唯一测试环境已删除 |
| 当批纳入，后续撤回 | Sugar module-view 单调用内复用路径转换通过 7630 差分与真实模块路由检查；12 月 4 日独立对照未见稳定启动收益，已撤回。详见[当前总览](runtime-performance-integration.md)和[四组合对照](android15-sugar-factorial.md)。 |
| 修复缺陷 | 匿名 UNIX socketpair 的 shutdown 原先误报 ENOTSOCK；使用 retained pin 校验匿名 AF_UNIX，再执行 shutdown，INET 策略不变；原隔离和研究 direct 的 Node 8 项检查通过 |
| 不合入 | Go 历史读取 2/4 worker：局部阶段改善，没有可靠的全启动净收益；完整历史验证仍保留 |
| 不合入 | 同进程研究 launcher、诊断 marker/采样/取消适配；尚非生产生命周期与挂载矩阵的替代实现 |
| 不合入 | FD 精确槽计数、wait-context、owned-disarm、入口 probe 延后、紧凑 copy、私有 request 直接收包：之前正确性可测，但没有足够稳定净收益 |
| 禁用/不采用 | Android openat2；跨调用 stat/目录结果缓存；跳过权限/完整性校验；合并语言模块；修改 DSH 源码、依赖布局或 source-map 算法 |

叶 stat 的候选开/关各通过真实 ARM64 broker 157 断言；**本轮持久化产物也在设备通过 157 项**，普通末段实际 fstatat 为 1 次，FD 恢复且唯一 fixture 已删除；Shell UID 2000 不替代 App 验收。UNIX shutdown 的实际 C 模块有 91 断言及原 11 组 socket 回归。两者的功能证据不能换算成各自端到端提速百分比。

## 正常 APK 的变更范围已核对

正常构建已完成，不含诊断启动类或研究 launcher。对比 ZIP 解压后的 **401 个条目：397 个完全相同，仅 4 个变化**：

1. `assets/guest/plugin-module-view.cjs`；
2. `classes4.dex`（Sugar NetworkTools 改动）；
3. `lib/arm64-v8a/libsucrune_probe.so`；
4. `lib/arm64-v8a/libsucrune_runner.so`。

没有新增/删除条目。`libsucrune_core.so`、`rootfs.zip`、`web-host.cjs` 均逐字节相同；因此本轮 **DSH/Node/插件 rootfs 未改变，Go core 未改变**。Sucrune 217 个和 Sugar 485 个构建输入的前后 guard 均无不一致。ZIP 内容对比不是运行时收益证明。

正常 B：`d159da181aaa46f942f8f3e7e4c51ddbf5ce492d84599da5e85685ba4d830f70`。

正常 C：`15790c83dbb56d779b84a33f7788cb51f8ca0302858deb65da8006e111b6982c`。

依据：`production-native-build/{validation-summary.json,apk-comparison.json}`。

## 最终功能验收与清理

| 项目 | 结果 |
| --- | --- |
| 未插桩 B/C 正式启动 | 已完成 ABBA，每版 4 正式 / 2 预热，无失败或迟附加；结果见报告开头 |
| Probe 最终 Linux 验收 | 已完成，49 通过 / 1 既有失败：`linux_node_owned_proc_stat` 仍为 EACCES、期望 ENOENT，与原基线相同，未放宽断言；没有崩溃 |
| Probe 实际通道/文件/进程 | shared active + shared-response 已观察；fs_edges、4 worker + 2 fork/TCP sessions、取消及 EOF 回收通过 |
| 最终正常 C 的两个真实工作区、FD/子进程/取消复用 | **37 项通过**，普通 App UID 10427；fixture 退出 0、stderr 为空，真实隔离 worker 与原四项清理屏障均经 instrumentation 校验；常驻后端存活 |
| 新持久叶 stat 回归产物 | 157 项通过、fstatat=1、FD 恢复、唯一 fixture 删除 |
| 最终覆盖版本、工作区与远端目录 | 已安装 C（SHA 见上文）；测试文件和两个自有工作区删除，无关注册表保留；界面/目录服务/输入框/模块加载器就绪；仅本轮远端目录及已核对旧 fixture 清理，未卸载或清空 App 数据 |

前两轮 QA 失败回执保留：第一轮是驱动步骤记录覆盖了同名 readiness 文件，尚未创建测试工作区；修正文件名后，第二轮因 MainActivity 恢复已有项目界面并占用第四个 worker，在 fixture 启动前停止。两轮都未执行 37 项功能检查，不能将它们计作功能通过或功能回归。最终仅将 QA 入口改为直接连接真实前台服务、等待服务与注册表就绪，不创建 WebView，随后 37 项全部通过；生产 APK 和原断言/清理要求不变。测试结束只移除 QA 监听器，前台服务保持运行，再正常打开界面确认就绪。

依据：`device/final-linux/receipt.json`、`persistent-leaf-device.txt`、`device/final-workspace-3/{receipt.json,instrumentation-receipt.json,readiness-after.json,owned-workspaces.json.cleanup.json}`、`remote-scratch-cleanup.json`。前两轮 QA 回执保存在 `device/final-workspace-1`、`device/final-workspace-2`。此前正常 A/B 启动对照各 6 次，曾出现整合版 7.857 秒、旧版 7.016 秒的回退，历史结果仍保留。本次证明同轮 B→C 改善，不跨轮把 C 与 A 直接判为相同或更快。
