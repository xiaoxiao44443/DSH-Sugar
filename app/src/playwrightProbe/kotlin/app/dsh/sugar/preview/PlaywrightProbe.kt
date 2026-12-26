package app.dsh.sugar.preview

import android.app.Activity
import android.app.Instrumentation
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Bundle
import app.dsh.sugar.runtime.ProjectBridge
import app.dsh.sugar.runtime.GuestImage
import app.dsh.sugar.runtime.ProjectUserland
import com.sucrune.probe.RuntimeClient
import java.io.File

/** Self-contained by default. Only -e publicSite true enables a single public example.com navigation. */
class PlaywrightProbe : Instrumentation() {
    private var publicSite = false

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        publicSite = arguments?.getString("publicSite") == "true"
        start()
    }

    override fun onStart() {
        val result = runCatching { test() }
        val output = result.getOrElse { it.stackTraceToString().take(4000) }
        finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED,
            Bundle().apply { putString(REPORT_KEY_STREAMRESULT, "\n$output\n") })
    }

    private fun test(): String {
        val app = targetContext.applicationContext
        check(app.packageName == "app.dsh.sugar.playwrightprobe")
        val client = RuntimeClient.get(app)
        val env = client.createEnvironment("Playwright probe " + System.currentTimeMillis()).getString("id")
        try {
            val root = GuestImage.root(app, env)
            ProjectUserland.prepare(root, root.parent)
            ProjectUserland.prepareHelpers(app, client, env, root.parent)
            for (name in listOf("test-host.cjs", "test.cjs", "offline.cjs", "storage.cjs", "public.cjs", "scene.html", "motion.js")) {
                app.assets.open("preview/$name").use { client.writeFile(env, "/workspace/$name", it.readBytes()) }
            }
            app.assets.open("guest/adb-cli-sessions.cjs").use {
                client.writeFile(env, "/workspace/adb-cli-sessions.cjs", it.readBytes())
            }
            ProjectBridge(app, client, env).use { bridge ->
                val url = bridge.listen().getString("url")
                val exec = client.executePath(env, "/usr/bin/node", listOf("/workspace/test-host.cjs"),
                    env = listOf("HOME=/home/sugar", "PATH=/usr/bin:/bin", "TMPDIR=/tmp", "LANG=C.UTF-8",
                        "LD_LIBRARY_PATH=/lib/aarch64-linux-gnu:/usr/lib/aarch64-linux-gnu",
                        "SUCRUNE_NETWORK_POLICY=outbound", "SUCRUNE_NETWORK_ROUTE=system",
                        "SUCRUNE_MEMORY_POLICY=linux-jit", "SUCRUNE_PROCESS_SCOPE=project",
                        "PROBE_URL=$url", "PROBE_PUBLIC_SITE=$publicSite"),
                    secretEnv = mapOf("PROBE_KEY" to bridge.credential()),
                    cwd = "/workspace", timeoutMs = 65000, directoryBind = null)
                val report = client.waitFor(exec, 75000)
                val log = report.optString("stdout") + report.optString("stderr")
                check(report.optInt("exit_code", -1) == 0 && "PASS" in log) {
                    "Guest ${report.optString("state")}: $log"
                }
                val frames = listOf("before", "after").map { name ->
                    val png = client.readFile(env, "/workspace/$name.png")
                    val image = checkNotNull(BitmapFactory.decodeByteArray(png, 0, png.size))
                    File(app.filesDir, "$name.png").writeBytes(png)
                    check(image.width == 960 && image.height == 640) { "$log Unexpected size ${image.width}x${image.height}" }
                    val color = image.getPixel(100, 100)
                    check(image.getPixel(if (name == "before") 662 else 750, 96) == Color.WHITE) { "$log Canvas was not rendered" }
                    image.recycle()
                    color
                }
                check(frames == listOf(Color.rgb(24, 43, 79), Color.rgb(9, 105, 93))) { "$log Wrong pixels $frames" }
                return log + "PASS Android PNG decode and pixel checks"
            }
        } finally {
            client.deleteEnvironment(env)
        }
    }
}
