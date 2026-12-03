// Decoding of the four corner heatmaps of a document-corner model into a quad.
#pragma once

#include <array>

#include "rnscanner/types.hpp"

namespace rnscanner {

/// Result of `decodeHeatmaps`.
struct Detection {
  /// True when every corner peak reached the threshold and the corners form a valid quad
  /// (`isValidQuad`: convex and clockwise on screen). When false, `quad` and `peaks` are still
  /// filled but should not be shown.
  bool found;
  /// Corners in order TL, TR, BR, BL, normalized 0..1 in the upright image (heatmap positions
  /// mapped through the `InputTransform` given to `decodeHeatmaps`).
  Quad quad;
  /// The weakest corner peak (the minimum of `peaks`), 0..1.
  float confidence;
  /// Peak value of the TL, TR, BR and BL heatmap.
  std::array<float, 4> peaks;
};

/// Turns four corner heatmaps into a quad.
///
/// `data` holds four channels in order TL, TR, BR, BL, each `h * w` floats in row-major order
/// (channel c, row y, column x at `data[(c * h + y) * w + x]`), already in 0..1 (the model applies
/// the sigmoid). Each corner is the argmax of its channel, refined to sub-pixel precision by the
/// probability-weighted centroid of its 3x3 neighborhood (clipped at the borders). A position
/// `(cx, cy)` in heatmap pixels is at `((cx + 0.5) / w, (cy + 0.5) / h)` of the model input (the
/// heatmaps cover the whole input), and is mapped to the upright image with `toImage`. Validity is
/// judged before that mapping, in heatmap space.
///
/// Upstream (DocAligner) resizes the heatmaps, applies Otsu thresholding and keeps the largest
/// blob at a 0.3 threshold. Argmax plus centroid is a deliberate, cheaper choice. The centroid of
/// a wide peak is pulled slightly toward the argmax pixel: with a Gaussian of sigma 2 px the
/// error stays below about 0.35 heatmap pixels, and reaches about 0.47 for a corner on the
/// heatmap's border, where the window is clipped.
///
/// Per-frame hot path: it does not allocate and does not throw.
///
/// @param data      `4 * h * w` floats; only read.
/// @param h         Heatmap height in pixels.
/// @param w         Heatmap width in pixels.
/// @param threshold Minimum peak value of every corner; 0.15 for DocAligner.
/// @param toImage   The transform `preprocess` returned for the frame the heatmaps came from;
///                  the identity {1, 1, 0, 0} gives positions in the model input.
/// @return A detection with `found == false` if `data` is null, `h` or `w` is not positive, a peak
///         is below `threshold` or the quad is not valid (a mirrored quad included: the channels
///         are taken as TL, TR, BR, BL as the model labels them and never reordered).
Detection decodeHeatmaps(const float* data, int h, int w, float threshold,
                         const InputTransform& toImage);

}  // namespace rnscanner
