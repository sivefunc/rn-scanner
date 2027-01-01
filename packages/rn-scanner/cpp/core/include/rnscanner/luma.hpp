// Cheap exposure and focus measurements of a camera frame. Pure C++20, standard library only.
#pragma once

#include "rnscanner/types.hpp"

namespace rnscanner {

/// Measurements of the luma plane inside a region.
struct Photometrics {
  /// Mean luma divided by 255: 0 for black, 1 for white.
  float brightness;
  /// Fraction (0..1) of the sampled pixels with a luma of 250 or more.
  float glare;
  /// Variance of the 4-neighbour Laplacian of the luma. 0 for a flat region; a sharp page of
  /// text is in the hundreds or thousands, a blurred one is near 0.
  float sharpness;
};

/// The code range of a luma plane. `Full`: black 0, white 255 (JPEG, Android's full range, the
/// web's canvas). `Video`, also called limited or studio range: black 16, white 235 (BT.601 and
/// BT.709 video, `YUV_420_8_BIT_VIDEO` frames of VisionCamera).
enum class LumaRange { Full, Video };

/// Measures the luma of a camera frame inside `region`.
///
/// The luma is sampled on a grid of at most 320 cells across the region's upright width, with
/// the same spacing on both axes (region width / cells, in pixels; 1 px for a region narrower than
/// 320 px). The spacing is a fixed fraction of the region, so for a region at least 320 px wide
/// the values depend on what the region shows, not on the camera resolution or on how many pixels
/// the region spans. The Laplacian of a sample is `4 * c - left - right - up - down` between grid
/// neighbours (scaled to the spacing where rounding puts a neighbour 1 px nearer or farther), so
/// it is only evaluated for samples that have all four. A region with fewer than 3 samples on
/// either axis has sharpness 0. Sampling is not low-pass filtered: detail finer than the spacing
/// aliases, which changes the value of a sharp region but not of a blurred one.
///
/// `region` is in the upright image, like every other coordinate of the core; it is turned into
/// the stored plane with `rot`. It is clamped to the image; an empty or non-finite region, a null
/// plane or a non-positive size gives all zeros.
///
/// With `range` `Video`, each sample is first expanded to full range ((v - 16) * 255 / 219,
/// rounded and clamped to 0..255), so a video-range frame gives the brightness, glare and
/// sharpness of the same picture in full range.
///
/// Per-frame hot path: it does not allocate and does not throw. `y` is only read.
///
/// @param y      Luma plane in stored (sensor) orientation; its `pixelStride` and `rowStride` are
///               honored.
/// @param width  Width in pixels of the stored plane.
/// @param height Height in pixels of the stored plane.
/// @param rot    Clockwise rotation that makes the plane upright.
/// @param region Region to measure, normalized 0..1 in the upright image; {0, 0, 1, 1} for all of
///               it.
/// @param range  The plane's code range.
Photometrics measureLuma(const Plane& y, int width, int height, Rotation rot, Rect region,
                         LumaRange range = LumaRange::Full);

}  // namespace rnscanner
