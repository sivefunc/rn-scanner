#include "rnscanner/geometry.hpp"

#include <doctest/doctest.h>

#include <cmath>

using namespace rnscanner;

namespace {

Quad quad(Point a, Point b, Point c, Point d) { return {{a, b, c, d}}; }

}  // namespace

TEST_CASE("isValidQuad accepts a trapezoid and rejects degenerate shapes") {
  CHECK(isValidQuad(quad({0.3f, 0.2f}, {0.7f, 0.2f}, {0.9f, 0.8f}, {0.1f, 0.8f})));

  // Bow-tie: the bottom corners are swapped.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.8f, 0.2f}, {0.2f, 0.8f}, {0.8f, 0.8f})));
  // Three collinear corners.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.5f, 0.2f}, {0.8f, 0.2f}, {0.5f, 0.8f})));
  // Concave: the bottom-right corner is pushed inside.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.8f, 0.2f}, {0.4f, 0.4f}, {0.2f, 0.8f})));
  // Too small.
  CHECK_FALSE(isValidQuad(quad({0.5f, 0.5f}, {0.52f, 0.5f}, {0.52f, 0.52f}, {0.5f, 0.52f})));
}

TEST_CASE("isValidQuad accepts a page turned upside down and rejects a mirrored one") {
  // Clockwise on screen, TL at the image's bottom right: a page upside down in the photo.
  CHECK(isValidQuad(quad({0.8f, 0.8f}, {0.2f, 0.8f}, {0.2f, 0.2f}, {0.8f, 0.2f})));
  // Counter-clockwise: TL and TR swapped sides, which paper cannot show.
  CHECK_FALSE(isValidQuad(quad({0.8f, 0.2f}, {0.2f, 0.2f}, {0.2f, 0.8f}, {0.8f, 0.8f})));
}

TEST_CASE("measureQuad: a full-frame rectangle covers everything and touches the edge") {
  const QuadMetrics m =
      measureQuad(quad({0.f, 0.f}, {1.f, 0.f}, {1.f, 1.f}, {0.f, 1.f}), 4.f / 3.f, 0.02f);
  CHECK(m.coverage == doctest::Approx(1.f));
  CHECK(m.maxAngleDevDeg == doctest::Approx(0.f).epsilon(1e-3));
  CHECK(m.touchesEdge);
}

TEST_CASE("measureQuad: a centered half-size rectangle on a 4:3 image") {
  const QuadMetrics m = measureQuad(
      quad({0.25f, 0.25f}, {0.75f, 0.25f}, {0.75f, 0.75f}, {0.25f, 0.75f}), 4.f / 3.f, 0.02f);
  CHECK(m.coverage == doctest::Approx(0.25f));
  CHECK(m.maxAngleDevDeg == doctest::Approx(0.f).epsilon(1e-3));
  CHECK_FALSE(m.touchesEdge);
}

TEST_CASE("measureQuad measures against the visible part of the image") {
  // A 3:4 camera image shown to fill a 9:19.5 view: only x 0.1923..0.8077 is visible.
  const float aspect = 3.f / 4.f;
  const float visibleW = (9.f / 19.5f) / aspect;
  const Rect visible{(1.f - visibleW) / 2.f, 0.f, visibleW, 1.f};
  // A page cut by the left edge of the view: its left corners are on that edge, far from the
  // image's own edge, and it fills about 60% of what the user sees.
  const Quad cut = quad({visible.x, 0.2f}, {0.75f, 0.2f}, {0.75f, 0.8f}, {visible.x, 0.8f});

  const QuadMetrics full = measureQuad(cut, aspect, 0.02f);
  CHECK_FALSE(full.touchesEdge);
  CHECK(full.coverage == doctest::Approx(0.6f * (0.75f - visible.x)));

  const QuadMetrics seen = measureQuad(cut, aspect, 0.02f, visible);
  CHECK(seen.touchesEdge);
  CHECK(seen.coverage == doctest::Approx(0.6f * (0.75f - visible.x) / visible.w));

  // Angles are those in the image, whatever the bounds. On a sheared quad, not a rectangle: with
  // an aspect of 3:4 its sides lean atan(0.1 * 0.75 / 0.4) = 10.62 degrees.
  const Quad lean = quad({0.3f, 0.3f}, {0.6f, 0.3f}, {0.7f, 0.7f}, {0.4f, 0.7f});
  CHECK(measureQuad(lean, aspect, 0.02f).maxAngleDevDeg == doctest::Approx(10.6197f));
  CHECK(measureQuad(lean, aspect, 0.02f, visible).maxAngleDevDeg == doctest::Approx(10.6197f));

  // Bounds that are not a positive, finite size fall back to the whole image.
  const QuadMetrics fallback = measureQuad(cut, aspect, 0.02f, {0.f, 0.f, 0.f, 1.f});
  CHECK(fallback.coverage == doctest::Approx(full.coverage));
}

TEST_CASE("measureQuad: a sheared quad registers an angle deviation") {
  const QuadMetrics sheared =
      measureQuad(quad({0.3f, 0.3f}, {0.7f, 0.3f}, {0.8f, 0.7f}, {0.4f, 0.7f}), 2.f, 0.02f);
  CHECK(sheared.maxAngleDevDeg == doctest::Approx(26.565f));
}
