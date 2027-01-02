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
/// Checked on the normalized corners, so no aspect ratio is needed: stretching an image changes
/// neither convexity nor winding, nor the fraction of it a quad covers. Which corner comes first
/// is not checked: a page turned upside down is valid.
bool isValidQuad(const Quad& q);

/// Quality measurements of a quad, used to decide whether a detection is worth showing.
struct QuadMetrics {
  /// Area of the quad as a fraction of the area of `bounds`: 1 for a quad covering all of it.
  /// Larger than 1 if the quad extends past it.
  float coverage;
  /// Largest deviation, in degrees, of an interior angle from 90, measured in pixel-proportional
  /// space. 0 for a rectangle; a document seen head-on is close to it.
  float maxAngleDevDeg;
  /// True when a corner lies within `edgeMargin` of a border of `bounds` (or outside them).
  bool touchesEdge;
};

/// Measures `q` against `bounds`, the part of the image the user sees.
///
/// When the model sees only what the preview shows (a camera image cropped to fill a view of
/// another shape), coverage and edge contact are only meaningful against that crop: a page cut
/// by the edge of the preview has its corners well inside the full image.
///
/// @param q          Corners in order TL, TR, BR, BL, normalized in the upright image.
/// @param aspect     Image width divided by height; angles are measured with x scaled by it.
/// @param edgeMargin Distance from a border of `bounds`, as a fraction of their width or height,
///                   within which a corner counts as touching the edge.
/// @param bounds     The visible part of the upright image, normalized; the whole image by
///                   default, and also when its size is not positive and finite.
QuadMetrics measureQuad(const Quad& q, float aspect, float edgeMargin,
                        Rect bounds = {0.f, 0.f, 1.f, 1.f});

}  // namespace rnscanner
