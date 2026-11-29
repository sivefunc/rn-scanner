// Quad geometry: corner ordering, validity and quality metrics. Pure C++20, standard library only.
//
// Quads are in normalized upright-image coordinates (see types.hpp). The image is generally not
// square, so angles and lengths are measured in pixel-proportional space: x multiplied by the
// image aspect ratio (width / height), y unchanged. Every function here is allocation-free and
// does not throw, so it can run on the per-frame path.
#pragma once

#include "rnscanner/types.hpp"

namespace rnscanner {

/// Orders four corners as top-left, top-right, bottom-right, bottom-left.
///
/// The corners are sorted by the angle of `atan2` around their centroid (clockwise on screen,
/// since y points down) and the sequence starts at the corner with the smallest `x + y`. The
/// sum/difference shortcut is deliberately not used: it collapses for quads rotated near 45
/// degrees. For a convex quad the result is the same cycle whatever the input order. When two
/// corners tie for the smallest `x + y` (a square turned exactly 45 degrees), either may come
/// first.
Quad orderCorners(const Quad& q);

/// True when `q` is a usable quad: all values finite, convex, not self-intersecting (so no
/// bow-tie), no three consecutive corners collinear and an area above 1e-3 of the image.
///
/// Corners are checked in pixel-proportional space (x scaled by `aspect`, the image width divided
/// by its height). The corners are expected in order (as returned by `orderCorners`); either
/// winding direction is accepted.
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
