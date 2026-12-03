# Sugar 工作区运行时验收

这是独立的 instrumentation 测试 APK，目标为已经安装的 `app.dsh.sugar`。它在 Sugar 的普通应用 UID 中连接实际 `SugarRuntime` / `ProjectBridge`，通过两个正常注册的工作区运行 Node 文件和子进程接口。Shell UID 的独立性能测试不能替代这组验收。

工具不会调用模型或发送聊天消息。启动 instrumentation 会重建目标应用进程，请在没有用户任务运行的测试窗口执行；不要使用卸载 Sugar、`pm clear` 或替换整个工作区注册表来准备环境。

## 文件与要求

- `WorkspaceRuntimeAcceptance.java`、`AndroidManifest.xml`：独立测试入口、应用 UID 和运行时退出/清理检查。
- `workspace-check.cjs`：真实插件文件/子进程接口测试，通过有限 stdin 传给 Node，避免单个 argv 的 4096 字节限制。
- `workspaces.cjs`、`frontend-module.js`：通过本应用 WebView 中现有的工作区服务创建、检查和删除测试工作区。
- `build.ps1`：Windows PowerShell 构建，无 Gradle 或 npm 依赖。
- `baseline-signal-limit.json`：首次整合前发现的普通 control 执行的默认 SIGTERM 限制及范围。
- `out/`：本机构建结果和运行回执，已忽略，不提交 APK、class、密钥或设备日志。

需要 Node.js 24（内置 `fetch` / `WebSocket`）、JDK 17、Android SDK API 37 和 Build Tools 36.0.0，以及已授权的 ADB 设备。Sugar 必须已正常安装、初始化运行时，并提供本应用的 WebView 调试入口。测试 APK 必须使用与目标 Sugar 相同的签名；默认使用仓库官方构建产生的 `.build/android-user/debug.keystore`，不会创建或替换密钥。

## 构建

在 Sugar 仓库根目录执行，环境变量中使用本机实际工具链路径：

```powershell
$qa = Join-Path (Get-Location) 'scripts/runtime-acceptance'
& "$qa/build.ps1" -SdkRoot $env:ANDROID_SDK_ROOT -JdkHome $env:JAVA_HOME
```

SDK 也可从 `ANDROID_HOME` 读取；API 目录默认查找 `android-37`，没有时兼容同 API 的 `android-37.0`。可显式传 `-Platform`、`-BuildToolsVersion`、`-Keystore`。默认 debug 密钥密码为 `android`；其他签名可用 `-KeystorePasswordEnv` / `-KeyPasswordEnv` 指定已有环境变量名，不把密码写入脚本或命令行。构建仅清理本工具 `out/classes`，输出并验签 `out/runtime-acceptance.apk`。

## 最小运行

所有 ADB/CDP 命令都必须明确选择设备。`workspaces.cjs` 默认从 PATH 使用 `adb`，也可传 `--adb=完整路径`，没有默认设备序列号。

```powershell
$serial = 'YOUR_DEVICE_SERIAL'
$adb = 'adb' # 或 Android SDK/platform-tools/adb.exe 的完整路径
$prefix = 'runtime-acceptance-' + [Guid]::NewGuid().ToString('N')
$receipt = Join-Path $qa "out/$prefix.workspaces.json"
$log = Join-Path $qa "out/$prefix.instrumentation.log"

& $adb -s $serial install --no-incremental -r -t "$qa/out/runtime-acceptance.apk"
if ($LASTEXITCODE -ne 0) { throw 'Test APK installation failed' }

try {
    node "$qa/workspaces.cjs" create "--serial=$serial" "--adb=$adb" "--prefix=$prefix" "--receipt=$receipt"
    if ($LASTEXITCODE -ne 0) { throw 'Owned workspace creation failed' }
    $owned = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
    $left = ($owned.items | Where-Object { $_.root -eq "/workspace/$prefix-a" }).id
    $right = ($owned.items | Where-Object { $_.root -eq "/workspace/$prefix-b" }).id
    if (-not $left -or -not $right) { throw 'Two owned workspace IDs are required' }

    $lines = & $adb -s $serial shell am instrument -w -r `
        -e prefix $prefix -e workspace_a $left -e workspace_b $right `
        app.dsh.sugar.runtimeacceptance.tests/app.dsh.sugar.runtimeacceptance.tests.WorkspaceRuntimeAcceptance
    $lines | Tee-Object -FilePath $log
    $text = $lines -join "`n"
    if ($LASTEXITCODE -ne 0 -or $text -notmatch '(?m)^INSTRUMENTATION_RESULT: passed=1\r?$' -or
        $text -notmatch '(?m)^INSTRUMENTATION_RESULT: failed=0\r?$' -or
        $text -notmatch '(?m)^INSTRUMENTATION_CODE: -1\r?$') {
        throw 'Workspace runtime acceptance failed; inspect its safe progress log'
    }
} finally {
    # Creation keeps a partial receipt if only one workspace was registered.
    if (Test-Path -LiteralPath $receipt) {
        node "$qa/workspaces.cjs" cleanup "--serial=$serial" "--adb=$adb" "--receipt=$receipt"
        if ($LASTEXITCODE -ne 0) { Write-Error 'Owned workspace cleanup did not finish; preserve the receipt' }
    }
}

node "$qa/workspaces.cjs" readiness "--serial=$serial" "--adb=$adb" "--out=$qa/out/$prefix.readiness.json"
if ($LASTEXITCODE -ne 0) { throw 'Sugar workspace service is not ready after cleanup' }
```

`am instrument` 的 ADB 退出码可能在测试失败时仍为 0，所以必须同时检查 `passed=1`、`failed=0`、`INSTRUMENTATION_CODE: -1` 和最终 receipt。当前 fixture 必须恰好完成 37 项断言（Java 和外层均严格检查），receipt 要有 `ok`、`fixtureRemoved`、两个工作区及 `cancelSignal: "SIGKILL"`，同时 `resident_survived=true`。时间字段用于定位进度，不是性能基准。

## 覆盖范围

同一真实 Sugar 后端下，两个不同工作区同时使用相同文件名，覆盖同步/异步文件读写、1 MiB + 17 字节二进制校验、metadata、同步 FD 与异步 FileHandle 关闭、`opendir` / `glob`、只读拒绝、跨工作区 FD 拒绝、真实项目子进程读写、取消后新子进程及文件接口继续可用。

验收还要求客体处于隔离运行时 UID、Linux runner 已 wait/reap、退出码为 0、输出不截断且无 stderr，并确认 stdin feeder、Binder 死亡、输出 drain、broker cleanup 屏障完成。目标应用 UID 不能是 root 或 Shell；测试结束后 Sugar 常驻后端仍须运行。

取消测试显式使用 `SIGKILL`，先确认远端程序输出 `cancel-ready`，再等待 shim 的 `close` 和预期信号。默认 `SIGTERM` 在没有 scope bus 的普通 control 执行直接子进程路径存在已记录限制；有 scope bus 的项目路径另有 SIGTERM 支持，不能把本测试扩大解释为所有项目进程的信号行为。此处没有扩大生产信号能力。

这组测试不替代 Sucrune 的 fork/vfork/exec、PTY、ICMP、跨会话协议和后台生命周期测试，也不验证模型服务。它不以强制 `process.exit()` 掩盖未关闭句柄；退出前还检查没有活跃 `ProcessWrap`。

## 工作区与凭据处理

创建使用普通 UI 相同的 `uiWorkspace.createDirectory` 与 `workspaces.create` 服务，不直接重写 registry。名称必须是新的 `runtime-acceptance-<16..40 hex>`；回执只记录这次创建的两个 UUID 和精确根路径。删除前同时核对 UUID、前缀和根路径，并验证原来其他工作区仍在。

fixture 只在这两个工作区各自的同名测试子目录中写文件，完成后自行删除子目录。外层 cleanup 使用正常 `workspaces.delete`：若 Sugar 的正常删除策略保留空目录，这里也保留，不递归删除其他路径。异常中断后若有残留，只通过正常文件界面检查本次回执对应的测试目录；不要对工作区根目录做笼统删除。原回执应保留到清理成功，cleanup 会另外写入 `.cleanup.json`。

端点能力只经瞬态 secret environment 传入 fixture，读取后从环境移除，不转发给远端子进程，也不输出 URL 查询参数、token 或请求对象。进度只包含固定阶段、工作区索引、耗时、错误类/errno、退出状态及字节数。不要添加完整 endpoint、反射异常对象或原始 CDP 对象到日志。

CDP companion 只连接所选 Sugar 进程的 WebView；按需创建自己的 ADB forward 并在结束时移除，不碰其他 forward。它检查真实只读目录请求来判定 ready，不要求当前页面恰好显示输入框。该工具依赖 Sugar/DSH 当前内部服务结构；结构不匹配会失败，不应跳过校验或回退成全量 registry 替换。

instrumentation 在重建目标应用进程后，通过生产 `RuntimeForegroundService.start` 请求真实前台服务和 `SugarRuntime`，只挂接自己的就绪回调，不打开或恢复用户 WebView。这样不会因恢复旧会话的文件/媒体面板而额外启动用户项目 worker。它仍等待真实服务的 `onReady`、后端登录就绪和工作区 registry；系统拒绝前台服务启动时明确失败，不改槽位限制，也不停止无关任务。结束仅移除测试监听器，前台服务及常驻后端保留。外层 cleanup/readiness 再正常打开界面。工作区仍通过前述正常 WebView 服务创建和删除，37 项 fixture 与运行时清理屏障不变。

普通后端、两个项目 worker 与本 fixture 共需四个执行槽。若已有其他执行占满槽，测试会停止，不取消无关任务。每 10 秒打印安全状态；连续 50 秒无新阶段或总执行超过 140 秒，只取消本次创建的 fixture execution 并等待清理。
