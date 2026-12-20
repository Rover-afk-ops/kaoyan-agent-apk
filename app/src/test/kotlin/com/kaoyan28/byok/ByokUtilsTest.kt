package com.kaoyan28.byok

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class ByokUtilsTest {

    @Test
    fun normalizeThemeValidatesKnownThemes() {
        assertEquals("dark", ByokUtils.normalizeTheme(" DARK "))
        assertEquals("light", ByokUtils.normalizeTheme("Light"))
        assertEquals("paper", ByokUtils.normalizeTheme("paper"))
        assertNull(ByokUtils.normalizeTheme("system"))
        assertNull(ByokUtils.normalizeTheme(""))
        assertNull(ByokUtils.normalizeTheme(null))
    }

    @Test
    fun pxToCssPxRoundsUpAndGuardsInvalidInputs() {
        assertEquals(0, ByokUtils.pxToCssPx(0, 3.0f))
        assertEquals(0, ByokUtils.pxToCssPx(-12, 3.0f))
        assertEquals(0, ByokUtils.pxToCssPx(90, 0f))
        assertEquals(0, ByokUtils.pxToCssPx(90, -2.0f))
        assertEquals(30, ByokUtils.pxToCssPx(90, 3.0f))
        assertEquals(31, ByokUtils.pxToCssPx(91, 3.0f))
        assertEquals(24, ByokUtils.pxToCssPx(72, 3.0f))
    }

    @Test
    fun sanitizeFilenameStripsTraversalAndIllegalChars() {
        assertEquals(
            "summary_v1.md",
            ByokUtils.sanitizeFilename("../../notes/summary_v1.md", "fallback.md")
        )
        assertEquals(
            "backup.json",
            ByokUtils.sanitizeFilename("C:\\Users\\test\\backup.json", "fallback.json")
        )
        assertEquals(
            "fallback.txt",
            ByokUtils.sanitizeFilename("...", "fallback.txt")
        )
        assertEquals(
            "a_b_c.png",
            ByokUtils.sanitizeFilename("a:b*c.png", "fallback.png")
        )
        assertEquals(
            "fallback.md",
            ByokUtils.sanitizeFilename(null, "fallback.md")
        )
        val longName = "a".repeat(200) + ".md"
        assertEquals(120, ByokUtils.sanitizeFilename(longName, "fallback.md").length)
    }

    @Test
    fun extensionAndMimeHelpersWorkCorrectly() {
        assertEquals("chart.png", ByokUtils.ensureExtension("chart", ".png"))
        assertEquals("chart.jpg", ByokUtils.ensureExtension("chart.png", ".jpg"))
        assertEquals("chart.PNG", ByokUtils.ensureExtension("chart.PNG", ".png"))

        assertEquals(".json", ByokUtils.inferTextExtension("application/json; charset=utf-8"))
        assertEquals(".md", ByokUtils.inferTextExtension("text/markdown"))
        assertEquals(".html", ByokUtils.inferTextExtension("text/html"))
        assertEquals(".csv", ByokUtils.inferTextExtension("text/csv"))
        assertEquals(".txt", ByokUtils.inferTextExtension(null))

        assertEquals("application/json", ByokUtils.inferTextMimeType("export.json", null))
        assertEquals("text/markdown", ByokUtils.inferTextMimeType("note.md", ""))
        assertEquals("text/csv", ByokUtils.inferTextMimeType("data.csv", "text/csv; charset=utf-8"))
    }

    @Test
    fun validateHttpUrlAcceptsValidApiEndpointsAndRejectsUnsafeSchemes() {
        assertEquals(
            "https://api.openai.com/v1/chat/completions",
            ByokUtils.validateHttpUrl("  https://api.openai.com/v1/chat/completions  ")
        )
        assertEquals(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
            ByokUtils.validateHttpUrl("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse")
        )
        assertEquals(
            "http://192.168.1.10:11434/v1/chat/completions",
            ByokUtils.validateHttpUrl("http://192.168.1.10:11434/v1/chat/completions")
        )
        assertEquals(
            "http://[::1]:11434/api/chat",
            ByokUtils.validateHttpUrl("http://[::1]:11434/api/chat")
        )

        assertNull(ByokUtils.validateHttpUrl(null))
        assertNull(ByokUtils.validateHttpUrl(""))
        assertNull(ByokUtils.validateHttpUrl("file:///etc/passwd"))
        assertNull(ByokUtils.validateHttpUrl("javascript:alert(1)"))
        assertNull(ByokUtils.validateHttpUrl("ftp://example.com/file"))
        assertNull(ByokUtils.validateHttpUrl("data:text/plain;base64,SGVsbG8="))
        assertNull(ByokUtils.validateHttpUrl("https:///missing-host"))
        assertNull(ByokUtils.validateHttpUrl("https://bad host/v1"))
        assertNull(ByokUtils.validateHttpUrl("https://example.com/v1\nX-Inject: 1"))
    }

    @Test
    fun parseHeadersJsonParsesValidObjectsAndDefendsAgainstMalformedInput() {
        val parsed = ByokUtils.parseHeadersJson(
            """
            {
              "Authorization": "Bearer sk-test-1234567890",
              "Content-Type": "application/json; charset=utf-8",
              "X-Custom-Quote": "a\"b\\c\/d\u0021",
              "X-Retry": 3,
              "X-Flag": true,
              "X-Ignored-Null": null,
              "X-Ignored-Obj": {"nested": [1, 2]}
            }
            """.trimIndent()
        )
        assertEquals("Bearer sk-test-1234567890", parsed["Authorization"])
        assertEquals("application/json; charset=utf-8", parsed["Content-Type"])
        assertEquals("a\"b\\c/d!", parsed["X-Custom-Quote"])
        assertEquals("3", parsed["X-Retry"])
        assertEquals("true", parsed["X-Flag"])
        assertFalse(parsed.containsKey("X-Ignored-Null"))
        assertFalse(parsed.containsKey("X-Ignored-Obj"))

        // Blocks CR/LF header injection
        val injected = ByokUtils.parseHeadersJson("""{"X-Good":"ok","X-Bad":"val\r\nEvil: 1","Bad\nKey":"v"}""")
        assertEquals(mapOf("X-Good" to "ok"), injected)

        // Handles empty & invalid inputs safely
        assertTrue(ByokUtils.parseHeadersJson(null).isEmpty())
        assertTrue(ByokUtils.parseHeadersJson("").isEmpty())
        assertTrue(ByokUtils.parseHeadersJson("{}").isEmpty())
        assertTrue(ByokUtils.parseHeadersJson("[]").isEmpty())
        assertTrue(ByokUtils.parseHeadersJson("{broken").isEmpty())
        assertTrue(ByokUtils.parseHeadersJson("""{"a":"b"} trailing""").isEmpty())
    }

    @Test
    fun redactSecretsMasksKeysAndTokens() {
        val bearer = ByokUtils.redactSecrets("Auth failed: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def")
        assertTrue(bearer.contains("Bearer [REDACTED]"))
        assertFalse(bearer.contains("eyJhbGci"))

        val sk = ByokUtils.redactSecrets("Invalid key sk-proj-AbCdEf1234567890xyz provided")
        assertTrue(sk.contains("sk-[REDACTED]"))
        assertFalse(sk.contains("AbCdEf1234567890xyz"))

        val gemini = ByokUtils.redactSecrets(
            "Failed https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyD1234567890abcdefXYZ&alt=sse"
        )
        assertFalse(gemini.contains("AIzaSyD1234567890"))
        assertTrue(gemini.contains("alt=sse"))

        val headerKey = ByokUtils.redactSecrets("x-api-key: secret_value_999 failed")
        assertTrue(headerKey.contains("x-api-key: [REDACTED]"))
        assertFalse(headerKey.contains("secret_value_999"))

        assertEquals("", ByokUtils.redactSecrets(null))
        assertEquals("Network timeout after 25s", ByokUtils.redactSecrets("Network timeout after 25s"))
    }

    @Test
    fun parseDataUrlImageHandlesSupportedFormatsAndRejectsInvalidOnes() {
        val sampleBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        val b64 = Base64.getEncoder().encodeToString(sampleBytes)

        val png = ByokUtils.parseDataUrlImage("data:image/png;base64,$b64")
        assertNotNull(png)
        assertEquals("image/png", png!!.mimeType)
        assertEquals(".png", png.extension)
        assertArrayEquals(sampleBytes, png.bytes)

        val jpg = ByokUtils.parseDataUrlImage("DATA:IMAGE/JPG;charset=utf-8;base64,${b64.substring(0, 4)}\n${b64.substring(4)}")
        assertNotNull(jpg)
        assertEquals("image/jpeg", jpg!!.mimeType)
        assertEquals(".jpg", jpg.extension)
        assertArrayEquals(sampleBytes, jpg.bytes)

        val webp = ByokUtils.parseDataUrlImage("data:image/webp;base64,$b64")
        assertNotNull(webp)
        assertEquals("image/webp", webp!!.mimeType)
        assertEquals(".webp", webp.extension)

        assertNull(ByokUtils.parseDataUrlImage(null))
        assertNull(ByokUtils.parseDataUrlImage(""))
        assertNull(ByokUtils.parseDataUrlImage("data:image/svg+xml;base64,$b64"))
        assertNull(ByokUtils.parseDataUrlImage("data:text/plain;base64,$b64"))
        assertNull(ByokUtils.parseDataUrlImage("data:image/png;base64,"))
        assertNull(ByokUtils.parseDataUrlImage("data:image/png;base64,***not-base64***"))
        assertNull(ByokUtils.parseDataUrlImage("https://example.com/a.png"))
    }

    @Test
    fun isPureImageAcceptTypesDistinguishesImagesFromDocuments() {
        assertTrue(ByokUtils.isPureImageAcceptTypes(arrayOf("image/*")))
        assertTrue(ByokUtils.isPureImageAcceptTypes(arrayOf("image/png", "image/jpeg", "IMAGE/WEBP")))
        assertFalse(ByokUtils.isPureImageAcceptTypes(null))
        assertFalse(ByokUtils.isPureImageAcceptTypes(emptyArray()))
        assertFalse(ByokUtils.isPureImageAcceptTypes(arrayOf("*/*")))
        assertFalse(ByokUtils.isPureImageAcceptTypes(arrayOf("image/*", "application/pdf")))
        assertFalse(ByokUtils.isPureImageAcceptTypes(arrayOf(".pdf", ".md", ".txt", ".json")))
    }
}
