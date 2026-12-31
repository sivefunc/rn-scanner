// Decoding of a document-corner model's output into a quad: four corner heatmaps
// (`decodeHeatmaps`) or the corners as numbers (`decodeCoords`).
#pragma once

#include <array>
#include <cstdint>

#include "rnscanner/types.hpp"

namespace rnscanner {

/// Result of `decodeHeatmaps` and `decodeCoords`.
struct Detection {
  /// True when the model's score reached the threshold and the corners form a valid quad
  /// (`isValidQuad`: convex and clockwise on screen). When false, `quad` and `peaks` are still
  /// filled but should not be shown.
  bool found;
  /// Corners in order TL, TR, BR, BL, normalized 0..1 in the upright image (positions in the
  /// model input mapped through the `InputTransform` given to the decoder).
  Quad quad;
  /// Heatmaps: the weakest corner peak (the minimum of `peaks`), 0..1. Coordinates: the presence
  /// score, or 1 for a model without one.
  float confidence;
  /// Heatmaps: the peak value of the TL, TR, BR and BL heatmap. Coordinates: `confidence` four
  /// times (no per-corner score).
  std::array<float, 4> peaks;
};

/// A corner of a quad, by its place: TL is the corner at the top left (see `Quad`).
enum class Corner : uint8_t { TL, TR, BR, BL };

/// The order in which a model gives the four corners: `order[i]` is the place of its i-th corner.
/// A valid order names each of the four corners once.
using CornerOrder = std::array<Corner, 4>;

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
/// error on each axis is at most about 0.42 heatmap pixels for a corner between the centers of
/// pixel 1 and pixel `size - 2`. In a border pixel, where the window is clipped, it is about 0.47
/// with the corner at the pixel's center and rises to about 0.94 at the heatmap's edge.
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

/// Turns the four corners a model outputs as numbers (output kind `coords`) into a quad.
///
/// The i-th corner is `points[2 * i]`, `points[2 * i + 1]`: x, y (or y, x when `yx`), normalized
/// to the model input (0..1 across its whole width and height), and lies at place `order[i]` of
/// the quad. A model regresses its corners freely, so they may fall outside the input; such a
/// quad is not found. Validity is judged in model-input space, before the mapping with `toImage`
/// (a stretch changes neither convexity nor winding).
///
/// Per-frame hot path: it does not allocate and does not throw.
///
/// @param points    8 floats; only read.
/// @param presence  The model's score that a page is present, 0..1 (a probability: the model
///                  applies the sigmoid), or null for a model without one.
/// @param threshold Lowest `presence` for a page to count as found; ignored without `presence`.
///                  0.5 for DocAligner PReg-LC050-XAtt.
/// @param order     Place of each of the model's corners.
/// @param yx        True when each corner is given as y, x.
/// @param toImage   The transform `preprocess` returned for the frame; the identity {1, 1, 0, 0}
///                  gives positions in the model input.
/// @return A detection with `found == false` if `points` is null, `order` is not a permutation of
///         the four corners, `presence` is below `threshold` (or NaN), a corner is not finite or
///         outside 0..1 of the model input, or the quad is not valid (a mirrored quad included).
///         `confidence` is `*presence`, or 1 without it; `peaks` repeat it.
Detection decodeCoords(const float* points, const float* presence, float threshold,
                       const CornerOrder& order, bool yx, const InputTransform& toImage);

}  // namespace rnscanner
