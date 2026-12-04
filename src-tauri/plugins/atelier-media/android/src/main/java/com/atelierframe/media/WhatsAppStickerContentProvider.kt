package com.atelierframe.media

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class StoredStickerEntry(
    val fileName: String,
    val emojis: List<String>
)

data class StoredStickerPack(
    val identifier: String,
    val name: String,
    val publisher: String,
    val trayImageFile: String,
    val imageDataVersion: String,
    val isAnimated: Boolean = false,
    val stickers: List<StoredStickerEntry>
)

object WhatsAppStickerStore {
    private const val MAX_STORED_PACKS = 8

    private fun rootDir(context: Context): File {
        return File(context.filesDir, "whatsapp_stickers").apply { mkdirs() }
    }

    private fun registryFile(context: Context): File {
        return File(rootDir(context), "packs.json")
    }

    @Synchronized
    fun loadPacks(context: Context): List<StoredStickerPack> {
        val file = registryFile(context)
        if (!file.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(file.readText())
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("identifier").trim()
                    if (id.isEmpty()) continue
                    val isAnimated = obj.optBoolean("isAnimated", false)
                    val stickersArr = obj.optJSONArray("stickers") ?: JSONArray()
                    val stickers = buildList {
                        for (j in 0 until stickersArr.length()) {
                            val st = stickersArr.optJSONObject(j) ?: continue
                            val fn = st.optString("fileName").trim()
                            if (fn.isEmpty()) continue
                            val emojisArr = st.optJSONArray("emojis")
                            val emojis = buildList {
                                if (emojisArr != null) {
                                    for (k in 0 until emojisArr.length()) {
                                        val em = emojisArr.optString(k).trim()
                                        if (em.isNotEmpty()) add(em)
                                    }
                                }
                            }.ifEmpty { listOf("😄") }
                            add(StoredStickerEntry(fn, emojis))
                        }
                    }
                    if (stickers.size >= 3) {
                        add(
                            StoredStickerPack(
                                identifier = id,
                                name = obj.optString("name", "Atelier Frame Stickers").ifBlank { "Atelier Frame Stickers" },
                                publisher = obj.optString("publisher", "Atelier Frame").ifBlank { "Atelier Frame" },
                                trayImageFile = obj.optString("trayImageFile", "tray.png").ifBlank { "tray.png" },
                                imageDataVersion = obj.optString("imageDataVersion", "1").ifBlank { "1" },
                                isAnimated = isAnimated,
                                stickers = stickers
                            )
                        )
                    }
                }
            }
        }.getOrDefault(emptyList())
    }

    @Synchronized
    fun savePack(
        context: Context,
        identifier: String,
        name: String,
        publisher: String,
        trayBytes: ByteArray,
        isAnimated: Boolean,
        stickers: List<Pair<ByteArray, List<String>>>
    ): StoredStickerPack {
        val cleanId = identifier.replace(Regex("[^a-zA-Z0-9_-]"), "_")
        val packDir = File(rootDir(context), cleanId)
        if (packDir.exists()) {
            packDir.deleteRecursively()
        }
        packDir.mkdirs()

        val trayFileName = "tray.png"
        File(packDir, trayFileName).writeBytes(trayBytes)

        val storedEntries = mutableListOf<StoredStickerEntry>()
        stickers.forEachIndexed { idx, (bytes, emojis) ->
            val fileName = "sticker_${String.format(java.util.Locale.US, "%02d", idx + 1)}.webp"
            File(packDir, fileName).writeBytes(bytes)
            storedEntries.add(
                StoredStickerEntry(
                    fileName = fileName,
                    emojis = emojis.ifEmpty { listOf("😄") }.take(3)
                )
            )
        }

        val newPack = StoredStickerPack(
            identifier = cleanId,
            name = name.ifBlank { "Atelier Frame Stickers" },
            publisher = publisher.ifBlank { "Atelier Frame" },
            trayImageFile = trayFileName,
            imageDataVersion = System.currentTimeMillis().toString(),
            isAnimated = isAnimated,
            stickers = storedEntries
        )

        val existing = loadPacks(context).filter { it.identifier != cleanId }.toMutableList()
        existing.add(0, newPack)

        // Evict oldest packs beyond MAX_STORED_PACKS
        while (existing.size > MAX_STORED_PACKS) {
            val removed = existing.removeAt(existing.lastIndex)
            runCatching { File(rootDir(context), removed.identifier).deleteRecursively() }
        }

        val arr = JSONArray()
        for (p in existing) {
            val sArr = JSONArray()
            for (s in p.stickers) {
                sArr.put(JSONObject().apply {
                    put("fileName", s.fileName)
                    put("emojis", JSONArray(s.emojis))
                })
            }
            arr.put(JSONObject().apply {
                put("identifier", p.identifier)
                put("name", p.name)
                put("publisher", p.publisher)
                put("trayImageFile", p.trayImageFile)
                put("imageDataVersion", p.imageDataVersion)
                put("isAnimated", p.isAnimated)
                put("stickers", sArr)
            })
        }
        registryFile(context).writeText(arr.toString())
        return newPack
    }

    fun getAssetFile(context: Context, packId: String, fileName: String): File? {
        if (packId.isBlank() || fileName.isBlank()) return null
        if (packId.contains("..") || packId.contains("/") || packId.contains("\\")) return null
        if (fileName.contains("..") || fileName.contains("/") || fileName.contains("\\")) return null
        val file = File(File(rootDir(context), packId), fileName)
        return file.takeIf { it.exists() && it.isFile }
    }
}

class WhatsAppStickerContentProvider : ContentProvider() {
    companion object {
        private const val METADATA_CODE = 1
        private const val METADATA_CODE_FOR_SINGLE_PACK = 2
        private const val STICKERS_CODE = 3
        private const val STICKERS_ASSET_CODE = 4

        private val METADATA_COLUMNS = arrayOf(
            "sticker_pack_identifier",
            "sticker_pack_name",
            "sticker_pack_publisher",
            "sticker_pack_icon",
            "android_play_store_link",
            "ios_app_store_link",
            "publisher_email",
            "publisher_website",
            "privacy_policy_website",
            "license_agreement_website",
            "image_data_version",
            "avoid_cache",
            "animated_sticker_pack"
        )

        private val STICKER_COLUMNS = arrayOf(
            "sticker_file_name",
            "sticker_emoji"
        )
    }

    private val matcher = UriMatcher(UriMatcher.NO_MATCH)
    private var authority: String = ""

    override fun onCreate(): Boolean {
        val ctx = context ?: return false
        authority = "${ctx.packageName}.stickercontentprovider"
        matcher.addURI(authority, "metadata", METADATA_CODE)
        matcher.addURI(authority, "metadata/*", METADATA_CODE_FOR_SINGLE_PACK)
        matcher.addURI(authority, "stickers/*", STICKERS_CODE)
        matcher.addURI(authority, "stickers_asset/*/*", STICKERS_ASSET_CODE)
        return true
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor? {
        val ctx = context ?: return null
        return when (matcher.match(uri)) {
            METADATA_CODE -> buildMetadataCursor(WhatsAppStickerStore.loadPacks(ctx), uri)
            METADATA_CODE_FOR_SINGLE_PACK -> {
                val packId = uri.lastPathSegment.orEmpty()
                val matching = WhatsAppStickerStore.loadPacks(ctx).filter { it.identifier == packId }
                buildMetadataCursor(matching, uri)
            }
            STICKERS_CODE -> {
                val packId = uri.lastPathSegment.orEmpty()
                val pack = WhatsAppStickerStore.loadPacks(ctx).firstOrNull { it.identifier == packId }
                val cursor = MatrixCursor(STICKER_COLUMNS)
                if (pack != null) {
                    for (st in pack.stickers) {
                        cursor.addRow(arrayOf<Any>(st.fileName, st.emojis.joinToString(",")))
                    }
                }
                cursor.setNotificationUri(ctx.contentResolver, uri)
                cursor
            }
            else -> throw IllegalArgumentException("Unknown URI: $uri")
        }
    }

    private fun buildMetadataCursor(packs: List<StoredStickerPack>, uri: Uri): Cursor {
        val cursor = MatrixCursor(METADATA_COLUMNS)
        for (pack in packs) {
            cursor.addRow(
                arrayOf<Any>(
                    pack.identifier,
                    pack.name,
                    pack.publisher,
                    pack.trayImageFile,
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    pack.imageDataVersion,
                    1,
                    if (pack.isAnimated) 1 else 0
                )
            )
        }
        context?.let { cursor.setNotificationUri(it.contentResolver, uri) }
        return cursor
    }

    override fun getType(uri: Uri): String? {
        return when (matcher.match(uri)) {
            METADATA_CODE -> "vnd.android.cursor.dir/vnd.$authority.metadata"
            METADATA_CODE_FOR_SINGLE_PACK -> "vnd.android.cursor.item/vnd.$authority.metadata"
            STICKERS_CODE -> "vnd.android.cursor.dir/vnd.$authority.stickers"
            STICKERS_ASSET_CODE -> {
                val name = uri.lastPathSegment.orEmpty().lowercase()
                if (name.endsWith(".png")) "image/png" else "image/webp"
            }
            else -> throw IllegalArgumentException("Unknown URI: $uri")
        }
    }

    override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
        val ctx = context ?: return null
        if (matcher.match(uri) != STICKERS_ASSET_CODE) {
            throw IllegalArgumentException("Unknown asset URI: $uri")
        }
        val segments = uri.pathSegments
        if (segments.size < 3) return null
        val packId = segments[segments.size - 2]
        val fileName = segments[segments.size - 1]
        val assetFile = WhatsAppStickerStore.getAssetFile(ctx, packId, fileName) ?: return null
        val pfd = ParcelFileDescriptor.open(assetFile, ParcelFileDescriptor.MODE_READ_ONLY)
        return AssetFileDescriptor(pfd, 0, assetFile.length())
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? {
        throw UnsupportedOperationException("Not supported")
    }

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
        throw UnsupportedOperationException("Not supported")
    }

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?
    ): Int {
        throw UnsupportedOperationException("Not supported")
    }
}
