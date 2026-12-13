package expo.modules.nativeguide

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** How a row is kept: in a texture or as a plain list. */
class RowLayeringTest {
  @Test fun aLayeredRowReachesPastItsBox() {
    val l = RowLayering.of(layered = true)
    assertTrue(l.layered)
    assertEquals(RowLayering.EDGE, l.edge)
  }

  @Test fun aPlainListIsDrawnAtTheRowsOwnBox() {
    val l = RowLayering.of(layered = false)
    assertFalse(l.layered)
    assertEquals(0, l.edge)
    assertEquals(0L, l.variant)
  }

  @Test fun aRecordingMadeOneWayIsNotTakenForOneMadeTheOther() {
    assertNotEquals(RowLayering.of(true).variant, RowLayering.of(false).variant)
  }
}
