// Frame to model-input conversion: crop, rotate, resize, color convert and normalize in one pass.
#pragma once

#include <array>
#include <cstdint>

#include "rnscanner/types.hpp"

namespace rnscanner {

/// Order of the values in the output tensor.
enum class Layout {
  /// out[(c * height + v) * width + u]: all of channel 0, then channel 1, then channel 2.
  NCHW,
  /// out[(v * width + u) * 3 + c]: the three channels of a pixel are adjacent.
  NHWC,
};

/// Channel order of the output tensor.
enum class Channels { RGB, BGR };

/// How the cropped region is fitted into the model input.
enum class Resize {
  /// Fill the whole input; the aspect ratio changes.
  Stretch,
  /// Keep the aspect ratio, center the region and fill the remaining border with `pad`.
  Letterbox,
};

/// What the model expects as input.
struct InputSpec {
  /// Input width in pixels.
  int width;
  /// Input height in pixels.
  int height;
  Layout layout;
  Channels channels;
  /// Multiplies each 0..255 pixel value before `mean` is subtracted (1/255 maps to 0..1).
  float scale;
  /// Subtracted from the scaled value of each output channel, indexed in output order (after
  /// `channels` is applied: index 0 is R for RGB and B for BGR).
  std::array<float, 3> mean;
  /// The scaled, mean-subtracted value of each output channel is divided by this. Must be non-zero.
  std::array<float, 3> std;
  Resize resize;
  /// Source value 0..255 of the letterbox border, normalized like any other pixel.
  uint8_t pad;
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

/// Produces the model input tensor from a camera frame.
///
/// The region `crop` of the upright image (the stored image turned by `rot`) is resized into an
/// `spec.width` by `spec.height` input, converted to RGB (YUV: BT.601 full range) and written to
/// `out` as `(pixel * spec.scale - spec.mean[c]) / spec.std[c]`. Luma is sampled bilinearly,
/// chroma with nearest neighbor.
///
/// Per-frame hot path: it does not allocate and does not throw. It may be called from any thread
/// as long as `out` is not shared. `src` is only read.
///
/// @param src  Stored (sensor-oriented) frame; width, height and planes must be valid.
/// @param rot  Clockwise rotation that makes `src` upright.
/// @param crop Region of the upright image to feed the model, normalized; use {0, 0, 1, 1} for
///             all of it.
/// @param spec Model input description.
/// @param out  Caller-owned buffer of `spec.width * spec.height * 3` floats.
/// @return The transform from model-input coordinates back to the upright image. If any size in
///         `src`, `crop` or `spec` is not positive, nothing is written and the identity is
///         returned.
InputTransform preprocess(const ImageView& src, Rotation rot, Rect crop, const InputSpec& spec,
                          float* out);

}  // namespace rnscanner
