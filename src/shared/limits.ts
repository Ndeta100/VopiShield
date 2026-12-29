/** Logical drawing surface shared by the preview, the masks and the demo. */
export const CANVAS_WIDTH = 1280
export const CANVAS_HEIGHT = 720

/** Keep in step with visibleAreas() in native/capture/masks.hpp. */
export const MAX_MASKS = 64

/**
 * How long an approval stays alive without a fresh frame. Keep in step with
 * Gate::timeout in native/guard/gate.hpp and the native recorder watchdog.
 */
export const APPROVAL_TIMEOUT_MS = 250

/** Largest demo recording chunk accepted from the renderer. */
export const MAX_CHUNK_BYTES = 32 * 1024 * 1024
