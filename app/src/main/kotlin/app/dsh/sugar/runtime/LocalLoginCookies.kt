package app.dsh.sugar.runtime

import java.security.MessageDigest
import java.util.Base64
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

internal object LocalLoginCookies {
    private val encoder = Base64.getUrlEncoder().withoutPadding()
    private val decoder = Base64.getUrlDecoder()
    private val namePattern = Regex("""dsh-auth-[A-Za-z0-9_-]{43}""")
    private val signedSession = Regex("""v1\.([A-Za-z0-9_-]{1,512})\.[A-Za-z0-9_-]{43}""")
    private val localAuthority = Regex("""127\.0\.0\.1(?::([1-9][0-9]{0,4}))?""")

    fun nameForPort(port: Int): String = nameFor(if (port == 80) "127.0.0.1" else "127.0.0.1:$port")

    private fun nameFor(authority: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(authority.toByteArray(Charsets.US_ASCII))
        return "dsh-auth-" + encoder.encodeToString(digest)
    }

    // v1 logins can include device metadata and an optional loginAt. Only the host
    // authenticates the cookie. Here we identify old local logins for removal only.
    private fun sessionAuthority(value: String): String? {
        val body = signedSession.matchEntire(value)?.groupValues?.get(1) ?: return null
        val payload = try {
            val json = JSONTokener(decoder.decode(body).toString(Charsets.UTF_8))
            val obj = json.nextValue() as? JSONObject ?: return null
            if (json.nextClean() != '\u0000') return null
            obj
        } catch (_: IllegalArgumentException) {
            return null
        } catch (_: JSONException) {
            return null
        }
        if (payload.opt("version") != 1) return null
        val issuedAt = timestamp(payload.opt("issuedAt")) ?: return null
        val expiresAt = timestamp(payload.opt("expiresAt")) ?: return null
        if (expiresAt <= issuedAt) return null
        val authority = payload.opt("authority") as? String ?: return null
        val port = localAuthority.matchEntire(authority)?.groupValues?.get(1) ?: return null
        return authority.takeIf { port.isEmpty() || port.toInt() in 1..65535 }
    }

    private fun timestamp(value: Any?): Long? = when (value) {
        is Int -> value.toLong()
        is Long -> value
        else -> null
    }?.takeIf { it >= 0 }

    // Cookies are host-scoped, even though DSH binds each credential to one port.
    fun staleNames(header: String?, currentName: String): Set<String> {
        if (header.isNullOrEmpty()) return emptySet()
        val stale = mutableSetOf<String>()
        for (part in header.splitToSequence(';')) {
            val pair = part.trim()
            val name = pair.substringBefore('=')
            if (name == currentName || !namePattern.matches(name)) continue
            val authority = sessionAuthority(pair.substringAfter('=', "")) ?: continue
            if (name == nameFor(authority)) stale.add(name)
        }
        return stale
    }
}
