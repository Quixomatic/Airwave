package expo.modules.nativeguide

/**
 * How a row is kept (see [RowNodes]): in a texture of its own (a compositing layer) or only as a display list drawn straight onto the window. Pure, so
 * the rule is unit-tested. [RowNodes.LAYERS] is the one switch: layers have not been measured on a tile-based TV GPU yet, and plain display lists still
 * keep the per-row recording.
 */
internal class RowLayering private constructor(
  /** The row is kept in a compositing layer. */
  val layered: Boolean,
) {
  /** What a recording is made in, to tell it from one made the other way: 1 in a layer, 0 for a plain list. */
  val variant: Long get() = if (layered) 1L else 0L

  /** Pixels the row's node reaches past its box on every side (a layer holds only what is inside its bounds). */
  val edge: Int get() = if (layered) EDGE else 0

  companion object {
    /** Pixels a layered row's node reaches past its box on every side: a border of an odd width straddles the edge it is measured from. */
    const val EDGE = 2

    fun of(layered: Boolean): RowLayering = RowLayering(layered)
  }
}
