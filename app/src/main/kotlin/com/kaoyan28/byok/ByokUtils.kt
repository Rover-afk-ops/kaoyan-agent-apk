package com.kaoyan28.byok

import android.content.Context
import java.net.URI
import java.net.URL
import java.util.Base64
import kotlin.math.ceil

object ByokUtils {
    private const val PREFS_NAME = "kaoyan_byok_prefs"
    private const val KEY_THEME = "last_theme"

    private val DATA_URL_IMAGE_RE = Regex(
        pattern = "^data:(image/(?:png|jpeg|jpg|webp|gif))(?:;charset=[^;,]+)?;base64,(.+)$",
        options = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
    )

    private val BEARER_SECRET_RE = Regex(
        pattern = "(?i)(Bearer\\s+)[A-Za-z0-9._\\-+/=]{6,}"
    )
    private val SK_KEY_RE = Regex(
        pattern = "sk-(?:proj-|ant-|or-v1-)?[A-Za-z0-9_\\-]{12,}"
    )
    private val GEMINI_KEY_RE = Regex(
        pattern = "AIza[0-9A-Za-z_\\-]{16,}"
    )
    private val QUERY_SECRET_RE = Regex(
        pattern = "(?i)([?&](?:api_?key|key|access_?token|token)=)([^&\\s\"'<>]+)"
    )
    private val HEADER_KEY_RE = Regex(
        pattern = "(?i)((?:x-api-key|api-key)\\s*[:=]\\s*)([^\\s,;\"'<>]+)"
    )

    data class ParsedDataUrl(
        val mimeType: String,
        val extension: String,
        val bytes: ByteArray
    ) {
        override fun equals(other: Any?): Boolean {
            if (this === other) return true
            if (other !is ParsedDataUrl) return false
            return mimeType == other.mimeType &&
                extension == other.extension &&
                bytes.contentEquals(other.bytes)
        }

        override fun hashCode(): Int {
            var result = mimeType.hashCode()
            result = 31 * result + extension.hashCode()
            result = 31 * result + bytes.contentHashCode()
            return result
        }
    }

    fun normalizeTheme(raw: String?): String? {
        return when (raw?.trim()?.lowercase()) {
            "dark" -> "dark"
            "light" -> "light"
            "paper" -> "paper"
            else -> null
        }
    }

    fun getSavedTheme(context: Context): String? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return normalizeTheme(prefs.getString(KEY_THEME, null))
    }

    fun saveTheme(context: Context, theme: String) {
        val normalized = normalizeTheme(theme) ?: return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_THEME, normalized)
            .apply()
    }

    fun pxToCssPx(px: Int, density: Float): Int {
        if (px <= 0 || density <= 0f) return 0
        return ceil(px / density).toInt()
    }

    fun sanitizeFilename(raw: String?, fallback: String): String {
        val candidate = raw
            ?.substringAfterLast('/')
            ?.substringAfterLast('\\')
            ?.replace(Regex("[\\x00-\\x1F:*?\"<>|]"), "_")
            ?.trim()
            ?.trim('.')
            .orEmpty()
        return if (candidate.isNotEmpty()) candidate.take(120) else fallback
    }

    fun ensureExtension(filename: String, targetExt: String): String {
        val normalizedExt = if (targetExt.startsWith(".")) targetExt.lowercase() else ".${targetExt.lowercase()}"
        if (filename.lowercase().endsWith(normalizedExt)) {
            return filename
        }
        val dotIdx = filename.lastIndexOf('.')
        val base = if (dotIdx > 0) filename.substring(0, dotIdx) else filename
        return "$base$normalizedExt"
    }

    fun inferTextExtension(mimeType: String?): String {
        val clean = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
        return when (clean) {
            "application/json", "text/json" -> ".json"
            "text/markdown", "text/x-markdown" -> ".md"
            "text/html" -> ".html"
            "text/csv" -> ".csv"
            else -> ".txt"
        }
    }

    fun inferTextMimeType(filename: String, mimeType: String?): String {
        val provided = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
        if (provided.contains('/')) {
            return provided
        }
        val low = filename.lowercase()
        return when {
            low.endsWith(".json") -> "application/json"
            low.endsWith(".md") || low.endsWith(".markdown") -> "text/markdown"
            low.endsWith(".html") || low.endsWith(".htm") -> "text/html"
            low.endsWith(".csv") -> "text/csv"
            else -> "text/plain"
        }
    }

    fun validateHttpUrl(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() || it.code < 0x20 }) {
            return null
        }
        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") {
            return null
        }
        val host = uri.host?.trim().orEmpty()
        if (host.isEmpty()) {
            return null
        }
        return try {
            URL(trimmed)
            trimmed
        } catch (_: Exception) {
            null
        }
    }

    fun parseHeadersJson(headersJson: String?): Map<String, String> {
        val src = headersJson?.trim().orEmpty()
        if (src.isEmpty()) return emptyMap()
        val parser = MiniJsonObjectParser(src)
        return parser.parseFlatStringMap() ?: emptyMap()
    }

    fun redactSecrets(text: String?): String {
        if (text.isNullOrEmpty()) return ""
        var out = text
        out = BEARER_SECRET_RE.replace(out, "$1[REDACTED]")
        out = SK_KEY_RE.replace(out, "sk-[REDACTED]")
        out = GEMINI_KEY_RE.replace(out, "AIza[REDACTED]")
        out = QUERY_SECRET_RE.replace(out, "$1[REDACTED]")
        out = HEADER_KEY_RE.replace(out, "$1[REDACTED]")
        return out
    }

    fun parseDataUrlImage(dataUrl: String?): ParsedDataUrl? {
        val raw = dataUrl?.trim().orEmpty()
        if (raw.isEmpty()) return null
        val match = DATA_URL_IMAGE_RE.matchEntire(raw) ?: return null
        val rawMime = match.groupValues[1].lowercase()
        val normalizedMime = if (rawMime == "image/jpg") "image/jpeg" else rawMime
        val ext = when (normalizedMime) {
            "image/jpeg" -> ".jpg"
            "image/webp" -> ".webp"
            "image/gif" -> ".gif"
            else -> ".png"
        }
        val b64Clean = match.groupValues[2].replace(Regex("\\s+"), "")
        if (b64Clean.isEmpty()) return null
        val bytes = try {
            Base64.getDecoder().decode(b64Clean)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (bytes.isEmpty()) return null
        return ParsedDataUrl(mimeType = normalizedMime, extension = ext, bytes = bytes)
    }

    fun isPureImageAcceptTypes(acceptTypes: Array<String>?): Boolean {
        val cleaned = acceptTypes
            ?.map { it.trim().lowercase() }
            ?.filter { it.isNotEmpty() }
            .orEmpty()
        if (cleaned.isEmpty()) return false
        return cleaned.all { it.startsWith("image/") }
    }

    private class MiniJsonObjectParser(private val input: String) {
        private var pos = 0

        fun parseFlatStringMap(): Map<String, String>? {
            skipWhitespace()
            if (peek() != '{') return null
            pos++
            val result = LinkedHashMap<String, String>()
            skipWhitespace()
            if (peek() == '}') {
                pos++
                skipWhitespace()
                return if (pos == input.length) result else null
            }

            while (pos < input.length) {
                skipWhitespace()
                val key = parseString() ?: return null
                skipWhitespace()
                if (peek() != ':') return null
                pos++
                skipWhitespace()

                val value = parseScalarOrSkipNested() ?: return null
                if (value.isPresent) {
                    val trimmedKey = key.trim()
                    val strVal = value.value
                    if (trimmedKey.isNotEmpty() && isSafeHeaderPart(trimmedKey) && isSafeHeaderPart(strVal)) {
                        result[trimmedKey] = strVal
                    }
                }

                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        skipWhitespace()
                        return if (pos == input.length) result else null
                    }
                    else -> return null
                }
            }
            return null
        }

        private class ParsedScalar(val isPresent: Boolean, val value: String = "")

        private fun parseScalarOrSkipNested(): ParsedScalar? {
            return when (val ch = peek()) {
                '"' -> {
                    val str = parseString() ?: return null
                    ParsedScalar(true, str)
                }
                't' -> if (consumeLiteral("true")) ParsedScalar(true, "true") else null
                'f' -> if (consumeLiteral("false")) ParsedScalar(true, "false") else null
                'n' -> if (consumeLiteral("null")) ParsedScalar(false) else null
                '-', in '0'..'9' -> {
                    val num = parseNumber() ?: return null
                    ParsedScalar(true, num)
                }
                '{', '[' -> {
                    if (!skipNested()) return null
                    ParsedScalar(false)
                }
                else -> if (ch == null) null else null
            }
        }

        private fun parseString(): String? {
            if (peek() != '"') return null
            pos++
            val sb = StringBuilder()
            while (pos < input.length) {
                val c = input[pos++]
                when {
                    c == '"' -> return sb.toString()
                    c == '\\' -> {
                        if (pos >= input.length) return null
                        when (val esc = input[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > input.length) return null
                                val hex = input.substring(pos, pos + 4)
                                val codePoint = hex.toIntOrNull(16) ?: return null
                                sb.append(codePoint.toChar())
                                pos += 4
                            }
                            else -> return null
                        }
                    }
                    c.code < 0x20 -> return null
                    else -> sb.append(c)
                }
            }
            return null
        }

        private fun parseNumber(): String? {
            val start = pos
            if (peek() == '-') pos++
            if (peek() == '0') {
                pos++
            } else if (peek() in '1'..'9') {
                while (peek() in '0'..'9') pos++
            } else {
                return null
            }
            if (peek() == '.') {
                pos++
                if (peek() !in '0'..'9') return null
                while (peek() in '0'..'9') pos++
            }
            if (peek() == 'e' || peek() == 'E') {
                pos++
                if (peek() == '+' || peek() == '-') pos++
                if (peek() !in '0'..'9') return null
                while (peek() in '0'..'9') pos++
            }
            return input.substring(start, pos)
        }

        private fun skipNested(): Boolean {
            val open = peek() ?: return false
            if (open != '{' && open != '[') return false
            var depth = 0
            while (pos < input.length) {
                when (input[pos]) {
                    '"' -> if (parseString() == null) return false
                    '{', '[' -> {
                        depth++
                        pos++
                    }
                    '}', ']' -> {
                        depth--
                        pos++
                        if (depth == 0) return true
                    }
                    else -> pos++
                }
            }
            return false
        }

        private fun consumeLiteral(literal: String): Boolean {
            if (!input.startsWith(literal, pos)) return false
            pos += literal.length
            return true
        }

        private fun skipWhitespace() {
            while (pos < input.length && input[pos].isJsonWhitespace()) {
                pos++
            }
        }

        private fun peek(): Char? = if (pos < input.length) input[pos] else null

        private fun Char.isJsonWhitespace(): Boolean =
            this == ' ' || this == '\t' || this == '\n' || this == '\r'

        private fun isSafeHeaderPart(s: String): Boolean =
            !s.contains('\r') && !s.contains('\n') && !s.contains('\u0000')
    }
}
