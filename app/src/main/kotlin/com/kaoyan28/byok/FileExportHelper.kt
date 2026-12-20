package com.kaoyan28.byok

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONObject
import java.io.File
import java.io.IOException

object FileExportHelper {

    data class ExportResult(
        val ok: Boolean,
        val path: String? = null,
        val error: String? = null
    ) {
        fun toJson(): String {
            val obj = JSONObject()
            obj.put("ok", ok)
            if (ok && path != null) {
                obj.put("path", path)
            } else if (!ok) {
                obj.put("error", error ?: "导出失败")
            }
            return obj.toString()
        }

        companion object {
            fun success(path: String) = ExportResult(ok = true, path = path)
            fun failure(error: String) = ExportResult(ok = false, error = error)
        }
    }

    fun saveTextToDownloads(
        context: Context,
        filename: String?,
        mimeType: String?,
        content: String?
    ): ExportResult {
        return try {
            val appCtx = context.applicationContext
            val defaultExt = ByokUtils.inferTextExtension(mimeType)
            val fallbackName = "kaoyan_export_${System.currentTimeMillis()}$defaultExt"
            var safeName = ByokUtils.sanitizeFilename(filename, fallbackName)
            if (!safeName.contains('.')) {
                safeName += defaultExt
            }
            val resolvedMime = ByokUtils.inferTextMimeType(safeName, mimeType)
            val bytes = (content ?: "").toByteArray(Charsets.UTF_8)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = appCtx.contentResolver
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                    put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        "${Environment.DIRECTORY_DOWNLOADS}/KaoyanBYOK"
                    )
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IOException("无法创建下载文件")
                try {
                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(bytes)
                    } ?: throw IOException("无法写入下载输出流")
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                } catch (err: Exception) {
                    resolver.delete(uri, null, null)
                    throw err
                }
            } else {
                val base = appCtx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: appCtx.filesDir
                val dir = File(base, "KaoyanBYOK").apply { mkdirs() }
                File(dir, safeName).writeBytes(bytes)
            }

            ExportResult.success("Download/KaoyanBYOK/$safeName")
        } catch (exc: Exception) {
            ExportResult.failure(ByokUtils.redactSecrets(exc.message ?: "保存文本文件失败"))
        }
    }

    fun saveDataUrlToGallery(
        context: Context,
        dataUrl: String?,
        filename: String?
    ): ExportResult {
        return try {
            val appCtx = context.applicationContext
            val parsed = ByokUtils.parseDataUrlImage(dataUrl)
                ?: return ExportResult.failure("无效的图片 Data URL")

            val fallbackName = "kaoyan_image_${System.currentTimeMillis()}${parsed.extension}"
            val sanitized = ByokUtils.sanitizeFilename(filename, fallbackName)
            val safeName = ByokUtils.ensureExtension(sanitized, parsed.extension)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = appCtx.contentResolver
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                    put(MediaStore.Images.Media.MIME_TYPE, parsed.mimeType)
                    put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        "${Environment.DIRECTORY_PICTURES}/KaoyanBYOK"
                    )
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val itemUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw IOException("无法写入系统相册")
                try {
                    resolver.openOutputStream(itemUri)?.use { out ->
                        out.write(parsed.bytes)
                    } ?: throw IOException("无法打开相册输出流")
                    values.clear()
                    values.put(MediaStore.Images.Media.IS_PENDING, 0)
                    resolver.update(itemUri, values, null, null)
                } catch (err: Exception) {
                    resolver.delete(itemUri, null, null)
                    throw err
                }
            } else {
                val base = appCtx.getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: appCtx.filesDir
                val dir = File(base, "KaoyanBYOK").apply { mkdirs() }
                val outFile = File(dir, safeName)
                outFile.writeBytes(parsed.bytes)
                MediaScannerConnection.scanFile(
                    appCtx,
                    arrayOf(outFile.absolutePath),
                    arrayOf(parsed.mimeType),
                    null
                )
            }

            ExportResult.success("Pictures/KaoyanBYOK/$safeName")
        } catch (exc: Exception) {
            ExportResult.failure(ByokUtils.redactSecrets(exc.message ?: "保存图片失败"))
        }
    }
}
