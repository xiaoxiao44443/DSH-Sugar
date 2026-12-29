package app.dsh.sugar.runtime

import java.security.MessageDigest
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Test

class LocalLoginCookiesTest {
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    private fun name(authority: String) = "dsh-auth-" + encoder.encodeToString(
        MessageDigest.getInstance("SHA-256").digest(authority.toByteArray(Charsets.US_ASCII)))

    private fun pair(authority: String, version: Int = 1,
                     body: String = """{"version":$version,"authority":"$authority","issuedAt":100,"expiresAt":200}""") =
        name(authority) + "=v$version." + encoder.encodeToString(body.toByteArray()) + "." + "A".repeat(43)

    @Test fun clearsAccumulatedDeviceLoginsBeforeOpeningTheWorkspace() {
        val authorities = (40000..40049).map { "127.0.0.1:$it" }
        val header = authorities.joinToString("; ") { authority ->
            val body = """{"version":1,"deviceKind":"phone","nonce":"AAAAAAAAAAAAAAAAAAAAAA","loginAt":1798553300000,"authority":"$authority","issuedAt":1798553300000,"expiresAt":1801145300000}"""
            pair(authority, body = body)
        }
        check(header.length > 16 * 1024)
        val stale = LocalLoginCookies.staleNames(header, LocalLoginCookies.nameForPort(40049))
        assertEquals(authorities.dropLast(1).map(::name).toSet(), stale)
    }

    @Test fun acceptsReorderedFieldsAndOptionalLoginTimeAlongsideLegacyLogins() {
        val old = "127.0.0.1:40101"
        val renewed = "127.0.0.1:40102"
        val body = """{"authority":"$renewed","version":1,"deviceKind":"unknown","nonce":"AAAAAAAAAAAAAAAAAAAAAA","issuedAt":100,"expiresAt":200}"""
        val header = pair(old) + "; " + pair(renewed, body = body)
        assertEquals(setOf(name(old), name(renewed)), LocalLoginCookies.staleNames(header, name("127.0.0.1:40103")))
    }

    @Test fun skipsMalformedAndMismatchedSessionPayloads() {
        val old = "127.0.0.1:40101"
        val header = listOf(
            "{",
            """{"version":2,"authority":"$old","issuedAt":100,"expiresAt":200}""",
            """{"version":1,"authority":"$old","issuedAt":100}""",
            """{"version":1,"authority":"$old","issuedAt":"100","expiresAt":200}""",
            """{"version":1,"authority":"$old","issuedAt":200,"expiresAt":100}""",
            """{"version":1,"authority":"$old","issuedAt":100,"expiresAt":200}{}""",
            """{"version":1,"authority":"127.0.0.1:40102","issuedAt":100,"expiresAt":200}"""
        ).joinToString("; ") { pair(old, body = it) }
        assertEquals(emptySet<String>(), LocalLoginCookies.staleNames(header, name("127.0.0.1:40103")))
    }

    @Test fun removesOnlyPreviousSugarLogins() {
        val origin = "127.0.0.1:41703"
        val old = "127.0.0.1:41802"
        val current = LocalLoginCookies.nameForPort(41703)
        val parts = listOf(pair(old), pair(old), pair(origin), "app-pref=sugar", pair("localhost:41802"),
            pair("127.0.0.2:41802"), pair("127.0.0.1:41801", 2), pair("127.0.0.1:65536"),
            "dsh-auth-settings=1", pair(old).replace(name(old), name("127.0.0.1:1")),
            name("127.0.0.1:23") + "=v1.A." + "A".repeat(43))
        assertEquals(setOf(name(old)), LocalLoginCookies.staleNames(parts.joinToString("; "), current))
        assertEquals(emptySet<String>(), LocalLoginCookies.staleNames(null, current))
        assertEquals(emptySet<String>(), LocalLoginCookies.staleNames(pair(origin), current))
    }

    @Test fun httpDefaultPortUsesNormalizedAuthority() {
        assertEquals(name("127.0.0.1"), LocalLoginCookies.nameForPort(80))
        assertEquals(emptySet<String>(), LocalLoginCookies.staleNames(pair("127.0.0.1"), name("127.0.0.1")))
        assertEquals(setOf(name("127.0.0.1")), LocalLoginCookies.staleNames(pair("127.0.0.1"), name("127.0.0.1:81")))
    }
}
