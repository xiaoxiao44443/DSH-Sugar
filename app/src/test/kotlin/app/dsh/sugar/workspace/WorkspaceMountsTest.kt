package app.dsh.sugar.workspace

import android.os.ParcelFileDescriptor
import app.dsh.sugar.runtime.MountedWorkspaceDirectory
import com.sucrune.probe.GuestDirectory
import org.junit.Assert.*
import org.junit.Test

class WorkspaceMountsTest {
    @Test fun onlyTheLastPrimaryOrExtraBindingReleasesTheGrant() {
        val grants = mapOf("local-a" to "files", "local-b" to "files", "extra-c" to "files", "extra-d" to "images")
        assertEquals(emptySet<String>(), unusedGrants(grants, setOf("local-a", "local-b")))
        assertEquals(setOf("images"), unusedGrants(grants, setOf("local-b", "extra-d")))
        assertEquals(setOf("files"), unusedGrants(grants, setOf("local-a", "local-b", "extra-c")))
        assertEquals(setOf("files", "images"), unusedGrants(grants, grants.keys))
    }

    @Test fun namesAreSingleComponentsAndNeverReplaceAnExistingEntry() {
        assertEquals("@Photos (3)", mountName("Photos",listOf("@photos", "@Photos (2)")))
        assertEquals("@folder", mountName("/\\\n",emptyList()))
        val longName = mountName("家".repeat(300),emptyList())
        assertEquals(listOf(longName), workspaceFilePath(longName))
        val links = setOf("@Photos")
        assertEquals(MountedPath("@Photos",""),mountedPath("@Photos",links))
        assertEquals(MountedPath("@Photos","a/b.png"), mountedPath("@Photos/a/b.png",links))
        assertEquals(MountedPath(null,"@Photos2/a"), mountedPath("@Photos2/a",links))
        for (path in listOf("../@Photos","@Photos/../file","@Photos//file","/@Photos","@Photos/.")) {
            assertThrows(IllegalArgumentException::class.java) { mountedPath(path, links) }
        }
    }

    private class Tree(private val names: Array<String>) : GuestDirectory {
        val calls = mutableListOf<String>()
        override fun stat(path: String): LongArray { calls.add("stat $path"); return longArrayOf(1) }
        override fun list(path: String): Array<String> { calls.add("list $path"); return names }
        override fun open(path: String, flags: Int, mode: Int): ParcelFileDescriptor = error("unexpected open")
        override fun mkdir(path: String) { calls.add("mkdir $path") }
        override fun remove(path: String, directory: Boolean) { calls.add("remove $path") }
        override fun rename(source: String, target: String, flags: Int) { calls.add("rename $source $target") }
    }

    @Test fun projectsShareOnlyAnExplicitMountAndDisconnectionNeverDeletesFiles() {
        val first = Tree(arrayOf("A"))
        val second = Tree(arrayOf("B"))
        val shared = Tree(arrayOf("a.png"))
        val a = MountedWorkspaceDirectory(first, mapOf("@Photos" to lazy { shared }, "@SD" to lazy { error("offline") }))
        val b = MountedWorkspaceDirectory(second, mapOf("@Pics" to lazy { shared }))
        assertArrayEquals(arrayOf("@Photos","@SD","A"),a.list(""))
        assertArrayEquals(arrayOf("@Pics","B"),b.list(""))
        a.stat("A")
        b.stat("@Photos/a.png")
        assertArrayEquals(arrayOf("a.png"),a.list("@Photos"))
        a.mkdir("@Photos/sub")
        b.rename("@Pics/a.png","@Pics/sub/a.png",0)
        assertEquals(listOf("list ", "stat A"),first.calls)
        assertEquals(listOf("list ", "stat @Photos/a.png"),second.calls)
        assertEquals(listOf("list ", "mkdir sub", "rename a.png sub/a.png"),shared.calls)
        // Android's stub ErrnoException constructor also throws on a plain JVM.
        assertThrows(Exception::class.java) { a.remove("@Photos",true) }
        assertThrows(Exception::class.java) { b.rename("@Pics/sub/a.png","a.png",0) }
        assertThrows(Exception::class.java) { a.stat("@SD/lost") }
        assertEquals(3,shared.calls.size)
        assertEquals(2,first.calls.size)
        assertEquals(2,second.calls.size)
    }
}
