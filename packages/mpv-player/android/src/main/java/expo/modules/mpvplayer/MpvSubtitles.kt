package expo.modules.mpvplayer

import java.io.File

/**
 * Subtitles drawn by mpv itself (libass), from the server's delivery instruction: select the file's own track
 * `sid`, or load a sidecar file next to the video, where it becomes track `sid`. A transcode with Plex's burn-in
 * needs nothing from the player. Pure helpers here so the rules are unit-tested on the JVM.
 */

/**
 * The per-file `loadfile` options for a subtitle: the sidecar first (`sub-files-append`, so it exists when the
 * file opens), then the track to select. The file's value goes through mpv's fixed-length quoting
 * (`%<bytes>%value`), so a `,` `=` or `:` in a URL can never split into another option. No subtitle → an
 * explicit file-local `sid=no`: an in-place pick on that file then ends with it, instead of carrying into the next.
 */
internal fun subtitleLoadOptions(sid: Int, file: String?): List<String> {
  if (sid <= 0) return listOf("sid=no")
  val opts = mutableListOf<String>()
  if (!file.isNullOrEmpty()) opts.add("sub-files-append=%${file.toByteArray(Charsets.UTF_8).size}%$file")
  opts.add("sid=$sid")
  return opts
}

/**
 * The per-file `loadfile` option for the audio track the server chose: track `aid`, or an explicit file-local
 * `aid=auto` (mpv's own choice), so an in-place switch on one file ends with it instead of carrying into the next.
 */
internal fun audioLoadOption(aid: Int): String = if (aid > 0) "aid=$aid" else "aid=auto"

/**
 * Whether mpv can draw subtitles over a program on this device. `mediacodec_embed` shows MediaCodec output
 * straight on the surface and draws nothing of mpv's own (no OSD, no subtitles), and it renders every HDR program
 * and, on the SoCs in `needsEmbedForSdr`, SDR too (the same rule as `MpvCore.applyVoForLoad`). There the app
 * asks the server to burn the subtitle in instead.
 */
internal fun drawsSubtitles(hdr: Boolean, sdrIsEmbed: Boolean): Boolean = !hdr && !sdrIsEmbed

/** A system font for libass, and the family name mpv asks for (`sub-font`). */
internal data class SubtitleFont(val path: String, val family: String)

/**
 * The system fonts to draw subtitles with, best first. This libmpv build's libass has no system font provider
 * (no fontconfig), so it only sees fonts it is handed: one of these, copied into `sub-fonts-dir` and named as the
 * default family, plus any fonts a file embeds (ASS attachments). Roboto is on every Android TV and Fire OS build;
 * the others cover older builds. One font only: libass reads every file in that directory into memory.
 */
internal val SYSTEM_SUBTITLE_FONTS = listOf(
  SubtitleFont("/system/fonts/Roboto-Regular.ttf", "Roboto"),
  SubtitleFont("/system/fonts/NotoSans-Regular.ttf", "Noto Sans"),
  SubtitleFont("/system/fonts/DroidSans.ttf", "Droid Sans"),
)

internal fun pickSubtitleFont(candidates: List<SubtitleFont>, exists: (String) -> Boolean): SubtitleFont? =
  candidates.firstOrNull { exists(it.path) }

/**
 * Copy the first available system font into `<filesDir>/mpv-fonts` (once; again only when the system font
 * changed size after an OS update) and return that directory with the font's family, or null when none is found
 * or the copy fails (subtitles then only show with fonts the file embeds). Other files in the directory are
 * removed so libass never loads a stale font. Does file IO: call it off the main thread.
 */
internal fun prepareSubtitleFont(filesDir: File): Pair<String, String>? = runCatching {
  val font = pickSubtitleFont(SYSTEM_SUBTITLE_FONTS) { File(it).canRead() } ?: return null
  val src = File(font.path)
  val dir = File(filesDir, "mpv-fonts").apply { mkdirs() }
  val target = File(dir, src.name)
  dir.listFiles()?.filter { it.name != target.name }?.forEach { it.delete() }
  if (!target.exists() || target.length() != src.length()) src.copyTo(target, overwrite = true)
  dir.absolutePath to font.family
}.getOrNull()

/** The mpv properties the subtitle style may set (appearance only: never track selection or discovery like sub-auto). */
val SUBTITLE_STYLE_PROPERTIES = setOf(
  "sub-scale", "sub-color", "sub-border-style", "sub-border-size", "sub-border-color",
  "sub-back-color", "sub-shadow-offset", "sub-pos", "sub-ass-override",
)
