// Camera frame planes to a core `ImageView`, copied into reusable buffers. Standard library and
// the core only, so it builds and is tested on the host (tests/frameAdapter_test.cpp); the code
// that reads VisionCamera's Frame is `copyFrame` in detectorCommon.cpp.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <rnscanner/types.hpp>
#include <vector>

namespace rnscanner {

/// One plane of an 8-bit YUV 4:2:0 camera frame, as VisionCamera 5 reports it (`FramePlane`).
struct CameraPlane {
  /// First byte of the plane's buffer (`getPixelBuffer()`); only valid until the frame is disposed.
  const uint8_t* data;
  /// Size of that buffer in bytes. An Android chroma buffer may end before a full last row.
  size_t size;
  /// `getWidth()`. Android reports rowStride / pixelStride (VisionCamera's HybridFramePlane.kt),
  /// iOS the plane's width in samples (CVPixelBufferGetWidthOfPlane).
  double width;
  /// `getBytesPerRow()`: the distance in bytes between the starts of two rows.
  double bytesPerRow;
};

/// Orientation of a frame's pixels relative to the upright output, as VisionCamera's
/// `CameraOrientation`: `Left` means the content is turned 90 degrees to the left (its top is on
/// the left), `Right` 90 degrees to the right, `Down` upside down.
enum class CameraOrientation { Up, Right, Down, Left };

/// The clockwise rotation that makes a frame with orientation `o` upright: Left → R90,
/// Right → R270, Down → R180. On Android VisionCamera derives the orientation from CameraX's
/// `rotationDegrees` (90 → Left, 270 → Right; CameraOrientation+degrees.kt), the clockwise turn
/// that makes the image upright. Pinned by the host test; not yet confirmed on a real iPhone.
Rotation rotationFor(CameraOrientation o);

/// Buffers that hold copies of a frame's planes. Reused for every frame: once they have held the
/// largest frame, copying allocates nothing.
struct PlaneCopies {
  std::array<std::vector<uint8_t>, 3> bytes;
};

/// A camera frame ready for the core: the stored image (pointing into `PlaneCopies`) and the
/// rotation that makes it upright.
struct AdaptedFrame {
  ImageView image;
  Rotation rotation;
};

/// Copies the planes of an 8-bit YUV 4:2:0 frame into `copies` and describes them in `out`.
///
/// Layouts, by plane count:
///  - 3 (Android `YUV_420_888`): Y, U, V, each with its own row stride; the pixel stride of a
///    plane is `round(bytesPerRow / width)` (1 for planar chroma, 2 when U and V interleave).
///  - 2 (Apple NV12): Y with pixel stride 1 and one interleaved CbCr plane with pixel stride 2;
///    `width` is not used for the stride, because iOS reports the real plane width and
///    `bytesPerRow` may exceed it by any padding.
///
/// Only the bytes the core can read are copied: for each plane, up to the last sample of its
/// last row (chroma is `(width + 1) / 2` by `(height + 1) / 2`). Strides are kept, so padding
/// inside rows is copied but never read.
///
/// Per-frame path: does not throw; allocates only when a plane is larger than any before.
///
/// @param planes     `count` planes in the order VisionCamera returns them.
/// @param width      Frame width in pixels (`getWidth()`), stored orientation.
/// @param height     Frame height in pixels (`getHeight()`), stored orientation.
/// @param orient     The frame's `getOrientation()`.
/// @return false when the plane count is not 2 or 3, a size or stride is not positive, or a
///         buffer is too small for the frame size; `out` must not be used then.
bool planesToImageView(const CameraPlane* planes, size_t count, int width, int height,
                       CameraOrientation orient, PlaneCopies& copies, AdaptedFrame& out) noexcept;

}  // namespace rnscanner
