// Quad geometry: validity and quality metrics. Pure C++20, standard library only.
//
// Quads are in normalized upright-image coordinates (see types.hpp). The image is generally not
// square, so angles and lengths are measured in pixel-proportional space: x multiplied by the
// image aspect ratio (width / height), y unchanged. Every function here is allocation-free and
// does not throw, so it can run on the per-frame path.
#pragma once

#include "rnscanner/types.hpp"

namespace rnscanner {

/// True when `q` is a usable quad: all values finite, convex, not self-intersecting (so no
/// bow-tie), clockwise on screen (see `Quad`), no three consecutive corners collinear and an area
/// above 1e-3 of the image.
///
/// Corners are checked in pixel-proportional space (x scaled by `aspect`, the image width divided
/// by its height). Which corner comes first is not checked: a page turned upside down is valid.
bool isValidQuad(const Quad& q, float aspect);

/// Quality measurements of a quad, used to decide whether a detection is worth showing.
struct QuadMetrics {
  /// Area of the quad as a fraction of the image area: 1 for a quad covering the whole image.
  /// Larger than 1 if the quad extends past the image.
  float coverage;
  /// Largest deviation, in degrees, of an interior angle from 90, measured in pixel-proportional
  /// space. 0 for a rectangle; a document seen head-on is close to it.
  float maxAngleDevDeg;
  /// True when a corner lies within `edgeMargin` of an image border (or outside the image).
  bool touchesEdge;
};

/// Measures `q`.
///
/// @param q          Corners in order TL, TR, BR, BL.
/// @param aspect     Image width divided by height; angles are measured with x scaled by it.
/// @param edgeMargin Normalized distance (fraction of the image width or height) from a border
///                   within which a corner counts as touching the edge.
QuadMetrics measureQuad(const Quad& q, float aspect, float edgeMargin);

}  // namespace rnscanner
