#include "rnscanner/geometry.hpp"

#include <doctest/doctest.h>

#include <cmath>

using namespace rnscanner;

namespace {

Quad quad(Point a, Point b, Point c, Point d) { return {{a, b, c, d}}; }

bool near(Point a, Point b) { return std::fabs(a.x - b.x) < 1e-5f && std::fabs(a.y - b.y) < 1e-5f; }

// Corners of a square of half-size 0.3 around (0.5, 0.5), turned clockwise on screen by `deg`.
// Returned in the order TL, TR, BR, BL of the unturned square, which is clockwise on screen.
Quad turnedSquare(float deg) {
  const float a = deg * 3.14159265358979f / 180.f;
  const float c = std::cos(a), s = std::sin(a);
  const float base[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
  Quad q;
  for (int i = 0; i < 4; ++i) {
    q.p[i] = {0.5f + 0.3f * (c * base[i][0] - s * base[i][1]),
              0.5f + 0.3f * (s * base[i][0] + c * base[i][1])};
  }
  return q;
}

}  // namespace

TEST_CASE("orderCorners returns TL, TR, BR, BL for a turned square in any input order") {
  const int shuffles[][4] = {{0, 1, 2, 3}, {2, 0, 3, 1}, {3, 2, 1, 0}, {1, 3, 0, 2}};
  for (float deg : {0.f, 30.f, 45.f, 60.f, 89.f}) {
    const Quad turned = turnedSquare(deg);
    for (const auto& sh : shuffles) {
      Quad in;
      for (int i = 0; i < 4; ++i) in.p[i] = turned.p[sh[i]];
      const Quad out = orderCorners(in);

      // The first corner is the one nearest the image's top-left...
      float minSum = 10.f;
      for (const Point& p : turned.p) minSum = std::fmin(minSum, p.x + p.y);
      CHECK(out.p[0].x + out.p[0].y == doctest::Approx(minSum).epsilon(1e-5));

      // ...and the others follow clockwise on screen, which is the order of `turned`. At exactly
      // 45 degrees two corners tie for first, so either start is accepted.
      int start = -1;
      for (int i = 0; i < 4; ++i) {
        if (near(turned.p[i], out.p[0])) start = i;
      }
      REQUIRE(start >= 0);
      for (int i = 0; i < 4; ++i) CHECK(near(out.p[i], turned.p[(start + i) % 4]));
    }
  }
}

TEST_CASE("orderCorners puts an upright rectangle's corners where their names say") {
  const Quad in = quad({0.8f, 0.9f}, {0.2f, 0.1f}, {0.8f, 0.1f}, {0.2f, 0.9f});
  const Quad out = orderCorners(in);
  CHECK(near(out.p[0], {0.2f, 0.1f}));
  CHECK(near(out.p[1], {0.8f, 0.1f}));
  CHECK(near(out.p[2], {0.8f, 0.9f}));
  CHECK(near(out.p[3], {0.2f, 0.9f}));
}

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
