#include "rnscanner/geometry.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace rnscanner {
namespace {

constexpr float kMinArea = 1e-3f;
// Smallest turn, as the cross product of two consecutive edges in image-fraction units, that
// still counts as a corner rather than three collinear points.
constexpr float kMinCross = 1e-7f;
constexpr float kRadToDeg = 57.29577951308232f;

struct Vec {
  float x, y;
};

inline Vec scaled(Point p, float aspect) { return {p.x * aspect, p.y}; }

inline float cross(Vec a, Vec b) { return a.x * b.y - a.y * b.x; }

inline float dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y; }

inline Vec sub(Vec a, Vec b) { return {a.x - b.x, a.y - b.y}; }

// Signed area (shoelace) of the corners in pixel-proportional space.
float signedArea(const std::array<Vec, 4>& v) {
  float a = 0.f;
  for (int i = 0; i < 4; ++i) a += cross(v[i], v[(i + 1) % 4]);
  return 0.5f * a;
}

bool allFinite(const Quad& q) {
  for (const Point& p : q.p) {
    if (!std::isfinite(p.x) || !std::isfinite(p.y)) return false;
  }
  return true;
}

}  // namespace

bool isValidQuad(const Quad& q, float aspect) {
  if (!allFinite(q) || !std::isfinite(aspect) || aspect <= 0.f) return false;

  std::array<Vec, 4> v;
  for (int i = 0; i < 4; ++i) v[i] = scaled(q.p[i], aspect);

  // A closed 4-gon whose consecutive turns all go the same way is convex and simple: a bow-tie
  // has two turns of opposite sign, a concave quad has one. With y pointing down, a positive turn
  // is clockwise on screen; a quad whose turns are all negative is mirrored.
  for (int i = 0; i < 4; ++i) {
    const float c = cross(sub(v[(i + 1) % 4], v[i]), sub(v[(i + 2) % 4], v[(i + 1) % 4])) / aspect;
    if (!(c > kMinCross)) return false;
  }

  // Dividing by the aspect turns the area into a fraction of the image.
  return std::fabs(signedArea(v)) / aspect > kMinArea;
}

QuadMetrics measureQuad(const Quad& q, float aspect, float edgeMargin, Rect bounds) {
  if (!std::isfinite(bounds.x) || !std::isfinite(bounds.y) || !std::isfinite(bounds.w) ||
      !std::isfinite(bounds.h) || !(bounds.w > 0.f) || !(bounds.h > 0.f)) {
    bounds = {0.f, 0.f, 1.f, 1.f};
  }
  // Everything is measured in coordinates normalized to `bounds`. Their aspect is the image
  // aspect times bounds.w / bounds.h, which keeps x * aspect proportional to pixels, so the angles
  // are the same as in the image.
  const float boundsAspect = aspect * bounds.w / bounds.h;
  Quad local;
  for (int i = 0; i < 4; ++i) {
    local.p[i] = {(q.p[i].x - bounds.x) / bounds.w, (q.p[i].y - bounds.y) / bounds.h};
  }
  std::array<Vec, 4> v;
  for (int i = 0; i < 4; ++i) v[i] = scaled(local.p[i], boundsAspect);

  QuadMetrics m;
  m.coverage = std::fabs(signedArea(v)) / boundsAspect;

  m.maxAngleDevDeg = 0.f;
  for (int i = 0; i < 4; ++i) {
    const Vec a = sub(v[(i + 3) % 4], v[i]);
    const Vec b = sub(v[(i + 1) % 4], v[i]);
    const float deg = std::atan2(std::fabs(cross(a, b)), dot(a, b)) * kRadToDeg;
    m.maxAngleDevDeg = std::max(m.maxAngleDevDeg, std::fabs(deg - 90.f));
  }

  m.touchesEdge = false;
  for (const Point& p : local.p) {
    if (p.x <= edgeMargin || p.x >= 1.f - edgeMargin || p.y <= edgeMargin ||
        p.y >= 1.f - edgeMargin) {
      m.touchesEdge = true;
    }
  }
  return m;
}

}  // namespace rnscanner
