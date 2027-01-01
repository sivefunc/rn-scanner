// Shared value types of the scanner core. Pure C++20, standard library only.
//
// Coordinate convention used by every public API of the core: positions are normalized to the
// upright image (the image as the user sees it, after applying the sensor rotation), x to the
// right, y down, both in 0..1. Quad corners are always ordered TL, TR, BR, BL (see `Quad`).
#pragma once

#include <array>
#include <cstdint>

namespace rnscanner {

/// A position in the upright image, normalized: x right, y down, both 0..1.
struct Point {
  float x;
  float y;
};

/// A quadrilateral in the upright image, normalized 0..1. Corners are ordered TL, TR, BR, BL as
/// the detector labels them. The built-in model, like Apple Vision, labels them by their place in
/// the image (TL is the corner at the image's top left), so the straightened page comes out as it
/// lies in the image: a page turned a quarter turn or upside down stays turned. Whatever the
/// turn, the four corners go clockwise on screen: a counter-clockwise quad would be a mirrored
/// page, which paper cannot show, and is not valid.
struct Quad {
  std::array<Point, 4> p;
};

/// A rectangle in the upright image, normalized 0..1: (x, y) is the top-left corner, w and h are
/// the width and height, all as fractions of the upright image size.
struct Rect {
  float x;
  float y;
  float w;
  float h;
};

/// Maps positions in the model input back to the upright source image:
/// `source = (sx * m.x + tx, sy * m.y + ty)`.
struct InputTransform {
  /// Horizontal scale from model-input to upright-image coordinates.
  float sx;
  /// Vertical scale from model-input to upright-image coordinates.
  float sy;
  /// Horizontal offset in normalized upright-image coordinates.
  float tx;
  /// Vertical offset in normalized upright-image coordinates.
  float ty;

  /// Converts a point of the model input, normalized 0..1 (x right, y down, whole input
  /// including any letterbox border), to a point of the upright source image, normalized 0..1.
  /// The result lies outside 0..1 for points that fall in the border or outside the crop.
  Point toSource(Point modelPt) const { return {sx * modelPt.x + tx, sy * modelPt.y + ty}; }
};

/// One plane of a camera or bitmap buffer. The core only reads it; the caller keeps the memory
/// alive for the duration of the call.
///
/// Sample (column c, row r) of the plane is at `data[r * rowStride + c * pixelStride]`.
struct Plane {
  /// First byte of the plane.
  const uint8_t* data;
  /// Distance in bytes between the start of two consecutive rows. May exceed the visible row
  /// width because of alignment padding; the padding bytes are never read.
  int rowStride;
  /// Distance in bytes between two horizontally adjacent samples of this plane.
  int pixelStride;
};

/// Pixel layout of an `ImageView`.
enum class PixelFormat {
  /// 8-bit full-range YCbCr 4:2:0 with BT.601 coefficients, chroma subsampled by 2 in both
  /// directions. `planes[0]` is Y (pixelStride 1), `planes[1]` is Cb (U) and `planes[2]` is
  /// Cr (V); U and V are `(width + 1) / 2` by `(height + 1) / 2` samples.
  ///
  /// The three planes with explicit strides describe every layout the platforms hand out:
  ///  - Android `ImageFormat.YUV_420_888`: three planes with a per-plane rowStride and a chroma
  ///    pixelStride of 1 (planar) or 2 (interleaved, V and U share one buffer). Rows may be padded.
  ///    https://developer.android.com/reference/android/graphics/ImageFormat#YUV_420_888
  ///  - Apple `kCVPixelFormatType_420YpCbCr8BiPlanarFullRange` (NV12): a Y plane and one
  ///    interleaved CbCr plane. Pass `planes[1].data = cbcr`, `planes[2].data = cbcr + 1` and
  ///    pixelStride 2 for both.
  ///    https://developer.apple.com/documentation/corevideo/kcvpixelformattype_420ypcbcr8biplanarfullrange
  ///  - Plain I420: three planes, chroma pixelStride 1.
  Yuv420,
  /// 8-bit R, G, B, A in memory order, in `planes[0]` only (pixelStride normally 4). Alpha is
  /// ignored.
  Rgba8,
  /// 8-bit B, G, R, A in memory order, in `planes[0]` only (pixelStride normally 4). Alpha is
  /// ignored. Apple bitmaps (`kCVPixelFormatType_32BGRA`) and some Android bitmaps use it.
  Bgra8,
};

/// A read-only view of one camera frame or bitmap in its stored (sensor) orientation.
struct ImageView {
  PixelFormat format;
  /// Width in pixels of the stored image, before any rotation.
  int width;
  /// Height in pixels of the stored image, before any rotation.
  int height;
  /// Planes as described by `PixelFormat`. Unused planes are ignored.
  Plane planes[3];
};

/// Clockwise rotation, in degrees, that turns the stored image upright.
enum class Rotation { R0, R90, R180, R270 };

}  // namespace rnscanner
