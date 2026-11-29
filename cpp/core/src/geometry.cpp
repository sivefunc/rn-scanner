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

Quad orderCorners(const Quad& q) {
  Point cen{0.f, 0.f};
  for (const Point& p : q.p) {
    cen.x += p.x;
    cen.y += p.y;
  }
  cen.x *= 0.25f;
  cen.y *= 0.25f;

  std::array<Point, 4> pts = q.p;
  std::array<float, 4> ang;
  for (int i = 0; i < 4; ++i) ang[i] = std::atan2(pts[i].y - cen.y, pts[i].x - cen.x);

  // Insertion sort by angle: increasing angle is clockwise on screen, TL -> TR -> BR -> BL.
  for (int i = 1; i < 4; ++i) {
    for (int j = i; j > 0 && ang[j] < ang[j - 1]; --j) {
      std::swap(ang[j], ang[j - 1]);
      std::swap(pts[j], pts[j - 1]);
    }
  }

  int first = 0;
  for (int i = 1; i < 4; ++i) {
    if (pts[i].x + pts[i].y < pts[first].x + pts[first].y) first = i;
  }

  Quad out;
  for (int i = 0; i < 4; ++i) out.p[i] = pts[(first + i) % 4];
  return out;
}

bool isValidQuad(const Quad& q, float aspect) {
  if (!allFinite(q) || !std::isfinite(aspect) || aspect <= 0.f) return false;

  std::array<Vec, 4> v;
  for (int i = 0; i < 4; ++i) v[i] = scaled(q.p[i], aspect);

  // A closed 4-gon whose consecutive turns all go the same way is convex and simple: a bow-tie
  // has two turns of opposite sign, a concave quad has one.
  float sign = 0.f;
  for (int i = 0; i < 4; ++i) {
    const float c = cross(sub(v[(i + 1) % 4], v[i]), sub(v[(i + 2) % 4], v[(i + 1) % 4])) / aspect;
    if (std::fabs(c) <= kMinCross) return false;
    if (sign == 0.f) sign = c;
    if ((c > 0.f) != (sign > 0.f)) return false;
  }

  // Dividing by the aspect turns the area into a fraction of the image.
  return std::fabs(signedArea(v)) / aspect > kMinArea;
}

QuadMetrics measureQuad(const Quad& q, float aspect, float edgeMargin) {
  std::array<Vec, 4> v;
  for (int i = 0; i < 4; ++i) v[i] = scaled(q.p[i], aspect);

  QuadMetrics m;
  m.coverage = std::fabs(signedArea(v)) / aspect;

  m.maxAngleDevDeg = 0.f;
  for (int i = 0; i < 4; ++i) {
    const Vec a = sub(v[(i + 3) % 4], v[i]);
    const Vec b = sub(v[(i + 1) % 4], v[i]);
    const float deg = std::atan2(std::fabs(cross(a, b)), dot(a, b)) * kRadToDeg;
    m.maxAngleDevDeg = std::max(m.maxAngleDevDeg, std::fabs(deg - 90.f));
  }

  m.touchesEdge = false;
  for (const Point& p : q.p) {
    if (p.x <= edgeMargin || p.x >= 1.f - edgeMargin || p.y <= edgeMargin ||
        p.y >= 1.f - edgeMargin) {
      m.touchesEdge = true;
    }
  }
  return m;
}

}  // namespace rnscanner
