package expo.modules.mpvplayer

import android.os.Build

/**
 * The SoCs on which SDR is rendered through `mediacodec_embed` instead of gpu-next (see `MpvCore.sdrIsEmbed`),
 * as the start of their `Build.HARDWARE` / `Build.BOARD` / `ro.board.platform` (lowercase). Only a SoC where the gpu-next stall has been
 * reproduced belongs here, so every other device keeps gpu-next. To widen it, add an entry and a test.
 *
 * - `mt5889`: the MediaTek SoC in the TCL QM8. Docking the full-screen player into the guide's mini preview
 *   freezes the picture.
 *
 * Deliberately NOT a pattern such as `mt5xxx`: that would probably also catch Sony Bravia TVs, which `MpvCore`
 * lists as tested-good on gpu-next. The Google TV Streamer (also MediaTek) is not listed either: a similar
 * stall was seen there (see `MpvCore.detachSurface`), but this change has not been checked on it.
 */
private val EMBED_FOR_SDR_SOCS = setOf("mt5889")

/**
 * True when this device's SDR playback must use `mediacodec_embed` (see [EMBED_FOR_SDR_SOCS]). Compares
 * `Build.HARDWARE`, `Build.BOARD` and `ro.board.platform` against the list, ignoring case and surrounding
 * whitespace; `null` or blank never matches. `ro.board.platform` is the fallback for builds whose `Build.HARDWARE`
 * is not the SoC name (MediaTek TV builds put a vendor codename such as TCL's "C05" in `Build.BOARD`). Takes the strings, not `Build`, so it can be unit-tested on the JVM (where `android.os.Build`
 * is a stub).
 *
 * A prefix match, not equality, because the exact property string on the QM8 has not been re-checked: `mt5889`,
 * `MT5889` and `mt5889_tcl` all match. A digit straight after the part number means a different part
 * (`mt58890`), so that does not match, and neither does the part number buried inside a longer string.
 */
internal fun needsEmbedForSdr(hardware: String?, board: String?, platform: String? = null): Boolean =
  isListedSoc(hardware) || isListedSoc(board) || isListedSoc(platform)

private fun isListedSoc(value: String?): Boolean {
  val soc = value.orEmpty().trim()
  return EMBED_FOR_SDR_SOCS.any { id ->
    soc.startsWith(id, ignoreCase = true) && soc.getOrNull(id.length)?.isDigit() != true
  }
}

/** This device's answer to [needsEmbedForSdr], from `Build` and `ro.board.platform`. */
internal fun deviceSdrIsEmbed(): Boolean =
  needsEmbedForSdr(Build.HARDWARE, Build.BOARD, systemProperty("ro.board.platform"))

/**
 * A system property via the hidden `android.os.SystemProperties.get`, or null when it is unset or unreadable.
 * Used for `ro.board.platform`, which has no public `Build` field before API 31 (`Build.SOC_MODEL`) and is where
 * MediaTek TV builds keep the SoC name when `Build.BOARD` is a vendor codename (e.g. TCL's "C05").
 */
internal fun systemProperty(key: String): String? {
  val value = try {
    Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, key) as? String
  } catch (e: Exception) {
    null
  }
  return value?.takeIf { it.isNotBlank() }
}
