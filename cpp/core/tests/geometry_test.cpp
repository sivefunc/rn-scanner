#include "rnscanner/geometry.hpp"

#include <doctest/doctest.h>

#include <cmath>

using namespace rnscanner;

namespace {

Quad quad(Point a, Point b, Point c, Point d) { return {{a, b, c, d}}; }

}  // namespace

TEST_CASE("isValidQuad accepts a trapezoid and rejects degenerate shapes") {
  CHECK(isValidQuad(quad({0.3f, 0.2f}, {0.7f, 0.2f}, {0.9f, 0.8f}, {0.1f, 0.8f}), 1.f));
  CHECK(isValidQuad(quad({0.3f, 0.2f}, {0.7f, 0.2f}, {0.9f, 0.8f}, {0.1f, 0.8f}), 4.f / 3.f));

  // Bow-tie: the bottom corners are swapped.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.8f, 0.2f}, {0.2f, 0.8f}, {0.8f, 0.8f}), 1.f));
  // Three collinear corners.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.5f, 0.2f}, {0.8f, 0.2f}, {0.5f, 0.8f}), 1.f));
  // Concave: the bottom-right corner is pushed inside.
  CHECK_FALSE(isValidQuad(quad({0.2f, 0.2f}, {0.8f, 0.2f}, {0.4f, 0.4f}, {0.2f, 0.8f}), 1.f));
  // Too small.
  CHECK_FALSE(isValidQuad(quad({0.5f, 0.5f}, {0.52f, 0.5f}, {0.52f, 0.52f}, {0.5f, 0.52f}), 1.f));
}

TEST_CASE("isValidQuad accepts a page turned upside down and rejects a mirrored one") {
  // Clockwise on screen, TL at the image's bottom right: a page upside down in the photo.
  CHECK(isValidQuad(quad({0.8f, 0.8f}, {0.2f, 0.8f}, {0.2f, 0.2f}, {0.8f, 0.2f}), 1.f));
  // Counter-clockwise: TL and TR swapped sides, which paper cannot show.
  CHECK_FALSE(isValidQuad(quad({0.8f, 0.2f}, {0.2f, 0.2f}, {0.2f, 0.8f}, {0.8f, 0.8f}), 1.f));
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

TEST_CASE("measureQuad: a sheared quad registers an angle deviation") {
  const QuadMetrics sheared =
      measureQuad(quad({0.3f, 0.3f}, {0.7f, 0.3f}, {0.8f, 0.7f}, {0.4f, 0.7f}), 2.f, 0.02f);
  CHECK(sheared.maxAngleDevDeg > 5.f);
}
