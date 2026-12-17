package expo.modules.mpvplayer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MpvSubtitlesTest {
  @Test
  fun audioTrackIsAFileLocalAidOrAuto() {
    assertEquals("aid=2", audioLoadOption(2))
    assertEquals("aid=auto", audioLoadOption(0))
    assertEquals("aid=auto", audioLoadOption(-1))
  }

  @Test
  fun noSubtitleIsAFileLocalSidNo() {
    assertEquals(listOf("sid=no"), subtitleLoadOptions(0, null))
    assertEquals(listOf("sid=no"), subtitleLoadOptions(0, "http://plex/x.srt"))
  }

  @Test
  fun embeddedTrackSelectsItsSid() {
    assertEquals(listOf("sid=3"), subtitleLoadOptions(3, null))
    assertEquals(listOf("sid=3"), subtitleLoadOptions(3, ""))
  }

  @Test
  fun sidecarIsLengthQuotedAndLoadedBeforeTheSelection() {
    val url = "http://plex:32400/library/streams/9.srt?encoding=utf-8&X-Plex-Token=a,b=c"
    assertEquals(listOf("sub-files-append=%${url.length}%$url", "sid=4"), subtitleLoadOptions(4, url))
  }

  @Test
  fun quotingCountsBytesNotCharacters() {
    val url = "http://plex/é.srt"
    assertEquals("sub-files-append=%18%$url", subtitleLoadOptions(1, url)[0])
  }

  @Test
  fun embedVideoOutputCantDrawSubtitles() {
    assertTrue(drawsSubtitles(hdr = false, sdrIsEmbed = false))
    assertFalse(drawsSubtitles(hdr = true, sdrIsEmbed = false))
    assertFalse(drawsSubtitles(hdr = false, sdrIsEmbed = true))
    assertFalse(drawsSubtitles(hdr = true, sdrIsEmbed = true))
  }

  @Test
  fun picksTheFirstAvailableFont() {
    assertEquals("Roboto", pickSubtitleFont(SYSTEM_SUBTITLE_FONTS) { true }?.family)
    assertEquals("Droid Sans", pickSubtitleFont(SYSTEM_SUBTITLE_FONTS) { it.endsWith("DroidSans.ttf") }?.family)
    assertNull(pickSubtitleFont(SYSTEM_SUBTITLE_FONTS) { false })
  }
}
