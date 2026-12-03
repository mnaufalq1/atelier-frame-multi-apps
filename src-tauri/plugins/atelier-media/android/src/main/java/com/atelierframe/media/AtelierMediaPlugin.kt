package com.atelierframe.media

import android.app.Activity
import android.content.ContentValues
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.yausername.aria2c.Aria2c
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

@InvokeArg
class InspectMediaArgs {
    lateinit var url: String
    var cookiesTxt: String? = null
}

@InvokeArg
class DownloadMediaArgs {
    lateinit var url: String
    var mode: String = "video"
    var maxHeight: Int? = null
    var title: String? = null
    var outputDir: String? = null
    var cookiesTxt: String? = null
}

@InvokeArg
class ConvertVideoArgs {
    lateinit var inputPath: String
    lateinit var outputPath: String
    var args: List<String> = emptyList()
}

@InvokeArg
class SaveExportedFileArgs {
    lateinit var fileName: String
    var mimeType: String = "application/octet-stream"
    var base64Data: String? = null
    var sourceUrl: String? = null
}

@TauriPlugin
class AtelierMediaPlugin(private val activity: Activity) : Plugin(activity) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var initialized = false

    @Volatile
    private var initInProgress = false

    override fun load(webView: WebView) {
        super.load(webView)
        triggerBackgroundInit()
    }

    private fun triggerBackgroundInit() {
        if (initialized || initInProgress) return
        initInProgress = true
        scope.launch {
            try {
                runCatching { ensureInitialized() }
            } finally {
                initInProgress = false
            }
        }
    }

    @Synchronized
    private fun ensureInitialized() {
        if (initialized) return
        val app = activity.application
        YoutubeDL.getInstance().init(app)
        FFmpeg.getInstance().init(app)
        runCatching { Aria2c.getInstance().init(app) }
        initialized = true
    }

    private fun writeTempCookies(cookiesTxt: String?): File? {
        val trimmed = cookiesTxt?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val file = File(activity.cacheDir, "atelier_cookies_${UUID.randomUUID()}.txt")
        file.writeText(trimmed)
        return file
    }

    private fun saveFileToPublicMediaStore(sourceFile: File, fileName: String, mimeType: String, isAudio: Boolean): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val subDir = if (isAudio) Environment.DIRECTORY_MUSIC else Environment.DIRECTORY_MOVIES
            val targetDir = File(Environment.getExternalStoragePublicDirectory(subDir), "AtelierFrame")
            targetDir.mkdirs()
            val dest = File(targetDir, fileName)
            sourceFile.copyTo(dest, overwrite = true)
            return dest.absolutePath
        }

        val resolver = activity.contentResolver
        val collection = if (isAudio) {
            MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val relativeDir = if (isAudio) "${Environment.DIRECTORY_MUSIC}/AtelierFrame" else "${Environment.DIRECTORY_MOVIES}/AtelierFrame"

        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }

        val uri = resolver.insert(collection, values) ?: return null
        resolver.openOutputStream(uri)?.use { out ->
            sourceFile.inputStream().use { input ->
                input.copyTo(out)
            }
        }
        values.clear()
        values.put(MediaStore.MediaColumns.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        return uri.toString()
    }

    @Command
    fun getEngineStatus(invoke: Invoke) {
        triggerBackgroundInit()
        val version = runCatching {
            if (initialized) YoutubeDL.getInstance().version(activity.application) else null
        }.getOrNull()
        val ret = JSObject().apply {
            put("initialized", initialized)
            put("hasYtdlp", true)
            put("hasFfmpeg", true)
            put("isAndroid", true)
            put("ytdlpVersion", version ?: JSONObject.NULL)
        }
        invoke.resolve(ret)
    }

    @Command
    fun inspectMedia(invoke: Invoke) {
        val args = invoke.parseArgs(InspectMediaArgs::class.java)
        scope.launch {
            var cookieFile: File? = null
            try {
                ensureInitialized()
                cookieFile = writeTempCookies(args.cookiesTxt)

                val req = YoutubeDLRequest(args.url).apply {
                    addOption("--dump-single-json")
                    addOption("--no-warnings")
                    addOption("--no-playlist")
                    addOption("--socket-timeout", "20")
                    if (cookieFile != null) {
                        addOption("--cookies", cookieFile.absolutePath)
                    }
                }

                val response = YoutubeDL.getInstance().execute(req)
                val rawOut = response.out.trim()
                val jsonStart = rawOut.indexOf('{')
                if (jsonStart < 0) {
                    val detail = response.err.trim().ifEmpty { "Device extractor returned empty media metadata." }
                    throw IllegalStateException(detail)
                }
                val json = JSONObject(rawOut.substring(jsonStart))
                fun optClean(key: String): String? {
                    if (json.isNull(key)) return null
                    val v = json.optString(key, "").trim()
                    return v.takeIf { it.isNotEmpty() && !it.equals("null", ignoreCase = true) }
                }
                val title = optClean("title") ?: "Media Clip"
                val author = optClean("uploader") ?: optClean("channel")
                val durationSec = if (!json.isNull("duration")) {
                    json.optDouble("duration").takeIf { !it.isNaN() && !it.isInfinite() }
                } else {
                    null
                }
                val sourceHost = optClean("webpage_url_domain") ?: "social"
                val thumbnailUrl = optClean("thumbnail")

                val formats = json.optJSONArray("formats")
                val heights = sortedSetOf(compareByDescending<Int> { it })
                var previewUrl = args.url

                if (formats != null) {
                    for (i in 0 until formats.length()) {
                        val fmt = formats.optJSONObject(i) ?: continue
                        val vc = fmt.optString("vcodec", "none")
                        val ac = fmt.optString("acodec", "none")
                        val fUrl = fmt.optString("url")
                        val h = fmt.optInt("height", 0)
                        if (vc != "none" && h in 144..1080) {
                            heights.add(h)
                        }
                        if (fUrl.isNotEmpty() && vc != "none" && ac != "none") {
                            previewUrl = fUrl
                        }
                    }
                }

                val streams = JSArray()
                if (heights.isNotEmpty()) {
                    heights.take(3).forEach { h ->
                        streams.put(JSObject().apply {
                            put("label", "Universal MP4 (${h}p · All Devices)")
                            put("format", "MP4")
                            put("quality", "${h}p")
                            put("maxHeight", h)
                            put("mode", "video")
                            put("sizeBytes", JSONObject.NULL)
                            put("downloadUrl", previewUrl)
                            put("mimeType", "video/mp4")
                            put("isAudioOnly", false)
                            put("isImage", false)
                        })
                    }
                } else {
                    streams.put(JSObject().apply {
                        put("label", "Universal MP4 (Best Quality · All Devices)")
                        put("format", "MP4")
                        put("quality", "Best")
                        put("mode", "video")
                        put("sizeBytes", JSONObject.NULL)
                        put("downloadUrl", previewUrl)
                        put("mimeType", "video/mp4")
                        put("isAudioOnly", false)
                        put("isImage", false)
                    })
                }

                streams.put(JSObject().apply {
                    put("label", "Audio Only (MP3 192kbps)")
                    put("format", "MP3")
                    put("quality", "192k")
                    put("mode", "audio")
                    put("sizeBytes", JSONObject.NULL)
                    put("downloadUrl", previewUrl)
                    put("mimeType", "audio/mpeg")
                    put("isAudioOnly", true)
                    put("isImage", false)
                })

                if (thumbnailUrl != null) {
                    streams.put(JSObject().apply {
                        put("label", "Cover Thumbnail (JPG)")
                        put("format", "JPG")
                        put("quality", "Cover")
                        put("mode", "image")
                        put("sizeBytes", JSONObject.NULL)
                        put("downloadUrl", thumbnailUrl)
                        put("mimeType", "image/jpeg")
                        put("isAudioOnly", false)
                        put("isImage", true)
                    })
                }

                val ret = JSObject().apply {
                    put("title", title)
                    put("author", author)
                    put("durationSec", durationSec)
                    put("sourceHost", sourceHost)
                    put("thumbnailUrl", thumbnailUrl)
                    put("streams", streams)
                }
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Failed to inspect media on device.")
            } finally {
                cookieFile?.delete()
            }
        }
    }

    @Command
    fun downloadUniversalMp4(invoke: Invoke) {
        val args = invoke.parseArgs(DownloadMediaArgs::class.java)
        scope.launch {
            var cookieFile: File? = null
            val workDir = File(activity.cacheDir, "atelier_dl_${UUID.randomUUID()}").apply { mkdirs() }
            try {
                ensureInitialized()
                cookieFile = writeTempCookies(args.cookiesTxt)

                val isAudio = args.mode == "audio"
                val template = "${workDir.absolutePath}/%(title).60s.%(ext)s"

                val req = YoutubeDLRequest(args.url).apply {
                    addOption("--no-warnings")
                    addOption("--no-playlist")
                    if (cookieFile != null) {
                        addOption("--cookies", cookieFile.absolutePath)
                    }
                    if (isAudio) {
                        addOption("-f", "bestaudio/best")
                        addOption("-x")
                        addOption("--audio-format", "mp3")
                        addOption("--audio-quality", "192K")
                    } else {
                        val h = args.maxHeight ?: 1080
                        addOption("-f", "bv*[height<=$h]+ba/b[height<=$h]/bv*+ba/b")
                        addOption("--merge-output-format", "mp4")
                        addOption("--remux-video", "mp4")
                        addOption(
                            "--postprocessor-args",
                            "ffmpeg:-c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart"
                        )
                    }
                    addOption("--print", "after_move:filepath")
                    addOption("-o", template)
                }

                val res = YoutubeDL.getInstance().execute(req)
                val savedLocalPath = res.out.lines().lastOrNull { it.trim().isNotEmpty() }?.trim()
                val outFile = if (!savedLocalPath.isNullOrEmpty()) File(savedLocalPath) else workDir.listFiles()?.firstOrNull()

                if (outFile == null || !outFile.exists() || outFile.length() < 4096L) {
                    invoke.reject("Downloaded file verification failed on device.")
                    return@launch
                }

                val mimeType = if (isAudio) "audio/mpeg" else "video/mp4"
                val galleryUri = runCatching {
                    saveFileToPublicMediaStore(outFile, outFile.name, mimeType, isAudio)
                }.getOrNull()

                val ret = JSObject().apply {
                    put("filePath", galleryUri ?: outFile.absolutePath)
                    put("fileName", outFile.name)
                    put("fileSizeBytes", outFile.length())
                    put("mimeType", mimeType)
                    put("savedToGallery", galleryUri != null)
                }
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Device download failed.")
            } finally {
                cookieFile?.delete()
                workDir.deleteRecursively()
            }
        }
    }

    private fun findBundledBinary(binaryName: String): File? {
        val nativeDir = File(activity.applicationInfo.nativeLibraryDir)
        val direct = File(nativeDir, binaryName)
        if (direct.exists() && direct.canExecute()) return direct
        return null
    }

    private fun buildNativeLibraryPath(): String {
        val candidates = listOfNotNull(
            activity.applicationInfo.nativeLibraryDir,
            File(activity.noBackupFilesDir, "youtubedl-android/packages/ffmpeg/usr/lib").takeIf { it.exists() }?.absolutePath,
            File(activity.noBackupFilesDir, "youtubedl-android/packages/python/usr/lib").takeIf { it.exists() }?.absolutePath,
            File(activity.filesDir, "youtubedl-android/packages/ffmpeg/usr/lib").takeIf { it.exists() }?.absolutePath,
            File(activity.filesDir, "youtubedl-android/packages/python/usr/lib").takeIf { it.exists() }?.absolutePath,
        )
        return candidates.distinct().joinToString(File.pathSeparator)
    }

    @Command
    fun convertVideo(invoke: Invoke) {
        val args = invoke.parseArgs(ConvertVideoArgs::class.java)
        scope.launch {
            try {
                ensureInitialized()
                val ffmpegBin = findBundledBinary("libffmpeg.so")
                if (ffmpegBin == null) {
                    invoke.reject("Bundled video converter binary was not found on this device.")
                    return@launch
                }

                val cmdArgs = mutableListOf(ffmpegBin.absolutePath, "-y", "-i", args.inputPath)
                cmdArgs.addAll(args.args)
                cmdArgs.add(args.outputPath)

                val pb = ProcessBuilder(cmdArgs).redirectErrorStream(true)
                val ldPath = buildNativeLibraryPath()
                if (ldPath.isNotEmpty()) {
                    pb.environment()["LD_LIBRARY_PATH"] = ldPath
                }

                val process = pb.start()
                val processOutput = process.inputStream.bufferedReader().readText()
                val exitCode = process.waitFor()

                val dest = File(args.outputPath)
                if (exitCode != 0 || !dest.exists() || dest.length() == 0L) {
                    invoke.reject("Video conversion failed: ${processOutput.takeLast(400)}")
                    return@launch
                }

                val ret = JSObject().apply {
                    put("outputPath", dest.absolutePath)
                    put("fileSizeBytes", dest.length())
                }
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Video conversion failed.")
            }
        }
    }

    @Command
    fun updateExtractor(invoke: Invoke) {
        scope.launch {
            try {
                ensureInitialized()
                val status = YoutubeDL.getInstance().updateYoutubeDL(
                    activity.application,
                    YoutubeDL.UpdateChannel._STABLE
                )
                val version = runCatching { YoutubeDL.getInstance().version(activity.application) }.getOrNull()
                val ret = JSObject().apply {
                    put("updated", status == YoutubeDL.UpdateStatus.DONE)
                    put("status", status?.name ?: "ALREADY_UP_TO_DATE")
                    put("version", version)
                }
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Could not update downloader database.")
            }
        }
    }

    private fun sanitizeFileName(raw: String): String {
        val cleaned = raw.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_").replace(Regex("_+"), "_")
        return cleaned.ifEmpty { "atelier_export_${System.currentTimeMillis()}" }
    }

    private fun resolveDestinationKind(fileName: String, mimeType: String): String {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        val mime = mimeType.lowercase()
        return when {
            mime.startsWith("image/") || ext in setOf("png", "jpg", "jpeg", "webp", "gif", "bmp", "ico") -> "image"
            mime.startsWith("video/") || ext in setOf("mp4", "webm", "mov", "mkv", "m4v") -> "video"
            mime.startsWith("audio/") || ext in setOf("mp3", "wav", "m4a", "aac", "ogg") -> "audio"
            else -> "download"
        }
    }

    private fun saveAnyFileToDeviceStorage(
        sourceFile: File,
        fileName: String,
        mimeType: String
    ): Triple<String, String, Boolean> {
        val kind = resolveDestinationKind(fileName, mimeType)

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val (subDir, label, isGallery) = when (kind) {
                "image" -> Triple(Environment.DIRECTORY_PICTURES, "Galeri (Pictures/AtelierFrame)", true)
                "video" -> Triple(Environment.DIRECTORY_MOVIES, "Galeri (Movies/AtelierFrame)", true)
                "audio" -> Triple(Environment.DIRECTORY_MUSIC, "Musik (Music/AtelierFrame)", true)
                else -> Triple(Environment.DIRECTORY_DOWNLOADS, "Folder Download (AtelierFrame)", false)
            }
            val targetDir = File(Environment.getExternalStoragePublicDirectory(subDir), "AtelierFrame")
            targetDir.mkdirs()
            val dest = File(targetDir, fileName)
            sourceFile.copyTo(dest, overwrite = true)
            MediaScannerConnection.scanFile(activity, arrayOf(dest.absolutePath), arrayOf(mimeType), null)
            return Triple(dest.absolutePath, label, isGallery)
        }

        data class MediaStoreTarget(
            val collection: android.net.Uri,
            val relDir: String,
            val label: String,
            val isGallery: Boolean
        )

        val resolver = activity.contentResolver
        val target = when (kind) {
            "image" -> MediaStoreTarget(
                MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                "${Environment.DIRECTORY_PICTURES}/AtelierFrame",
                "Galeri (Pictures/AtelierFrame)",
                true
            )
            "video" -> MediaStoreTarget(
                MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                "${Environment.DIRECTORY_MOVIES}/AtelierFrame",
                "Galeri (Movies/AtelierFrame)",
                true
            )
            "audio" -> MediaStoreTarget(
                MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                "${Environment.DIRECTORY_MUSIC}/AtelierFrame",
                "Musik (Music/AtelierFrame)",
                true
            )
            else -> MediaStoreTarget(
                MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                "${Environment.DIRECTORY_DOWNLOADS}/AtelierFrame",
                "Folder Download (AtelierFrame)",
                false
            )
        }

        fun writeToCollection(
            collectionUri: android.net.Uri,
            relDir: String,
            targetMime: String
        ): String? {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                put(MediaStore.MediaColumns.MIME_TYPE, targetMime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, relDir)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = resolver.insert(collectionUri, values) ?: return null
            return try {
                val out = resolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Cannot open destination MediaStore stream")
                out.use { stream ->
                    sourceFile.inputStream().use { input ->
                        input.copyTo(stream)
                    }
                }
                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                uri.toString()
            } catch (e: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                null
            }
        }

        val primaryUri = runCatching {
            writeToCollection(target.collection, target.relDir, mimeType)
        }.getOrNull()

        if (primaryUri != null) {
            return Triple(primaryUri, target.label, target.isGallery)
        }

        // Fallback to Downloads collection (handles .ico, .bmp, .webm on strict OEM MediaStore providers)
        val downloadsUri = writeToCollection(
            MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
            "${Environment.DIRECTORY_DOWNLOADS}/AtelierFrame",
            "application/octet-stream"
        ) ?: throw IllegalStateException("Gagal menyimpan berkas ke penyimpanan perangkat.")

        return Triple(downloadsUri, "Folder Download (AtelierFrame)", false)
    }

    @Command
    fun saveExportedFile(invoke: Invoke) {
        val args = invoke.parseArgs(SaveExportedFileArgs::class.java)
        scope.launch {
            val tempFile = File(activity.cacheDir, "atelier_export_${UUID.randomUUID()}.tmp")
            try {
                val cleanName = sanitizeFileName(args.fileName)
                val b64 = args.base64Data?.trim().orEmpty()
                val srcUrl = args.sourceUrl?.trim().orEmpty()

                if (b64.isNotEmpty()) {
                    val cleanB64 = b64.substringAfter("base64,", b64)
                    val bytes = Base64.decode(cleanB64, Base64.DEFAULT)
                    tempFile.writeBytes(bytes)
                } else if (srcUrl.isNotEmpty()) {
                    val conn = (URL(srcUrl).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 25000
                        readTimeout = 60000
                        instanceFollowRedirects = true
                        setRequestProperty("User-Agent", "Mozilla/5.0 AtelierFrame/2.0")
                    }
                    try {
                        val code = conn.responseCode
                        if (code !in 200..299) {
                            throw IllegalStateException("Server merespons HTTP $code saat mengunduh berkas.")
                        }
                        conn.inputStream.use { input ->
                            tempFile.outputStream().use { out ->
                                input.copyTo(out)
                            }
                        }
                    } finally {
                        conn.disconnect()
                    }
                } else {
                    throw IllegalArgumentException("Tidak ada data berkas atau URL sumber untuk disimpan.")
                }

                if (!tempFile.exists() || tempFile.length() == 0L) {
                    throw IllegalStateException("Berkas hasil ekspor kosong.")
                }

                val (savedPath, destLabel, savedToGallery) = saveAnyFileToDeviceStorage(
                    tempFile,
                    cleanName,
                    args.mimeType
                )

                val ret = JSObject().apply {
                    put("filePath", savedPath)
                    put("fileName", cleanName)
                    put("fileSizeBytes", tempFile.length())
                    put("destinationLabel", destLabel)
                    put("savedToGallery", savedToGallery)
                }
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Gagal menyimpan berkas ke perangkat.")
            } finally {
                tempFile.delete()
            }
        }
    }
}
