#include "rnscanner/imageops.hpp"

#include <algorithm>
#include <array>
#include <climits>
#include <cmath>
#include <cstddef>
#include <vector>

#include "rnscanner/geometry.hpp"

namespace rnscanner {
namespace {

constexpr double kBradleyT = 0.15;
constexpr int kBradleyDivisor = 16;
constexpr double kLowPercentile = 0.01;
constexpr double kHighPercentile = 0.99;

double edgeLength(Point a, Point b, int w, int h) {
  const double dx = (static_cast<double>(b.x) - a.x) * w;
  const double dy = (static_cast<double>(b.y) - a.y) * h;
  return std::hypot(dx, dy);
}

// Solves the 8x8 system `m` (row-major, 8 rows of 8 coefficients and the right-hand side in the
// 9th column) by Gaussian elimination with partial pivoting. False if it is singular.
bool solve8(std::array<std::array<double, 9>, 8>& m, std::array<double, 8>& x) {
  for (int col = 0; col < 8; ++col) {
    int pivot = col;
    for (int r = col + 1; r < 8; ++r) {
      if (std::fabs(m[r][col]) > std::fabs(m[pivot][col])) pivot = r;
    }
    if (std::fabs(m[pivot][col]) < 1e-12) return false;
    std::swap(m[pivot], m[col]);
    for (int r = col + 1; r < 8; ++r) {
      const double f = m[r][col] / m[col][col];
      for (int c = col; c < 9; ++c) m[r][c] -= f * m[col][c];
    }
  }
  for (int r = 7; r >= 0; --r) {
    double s = m[r][8];
    for (int c = r + 1; c < 8; ++c) s -= m[r][c] * x[c];
    x[r] = s / m[r][r];
  }
  return true;
}

// Homography h (with h[8] = 1) that maps (u, v) to (x, y) = ((h0 u + h1 v + h2) / w,
// (h3 u + h4 v + h5) / w), w = h6 u + h7 v + 1, for the four pairs `from[i]` -> `to[i]`.
bool homography(const std::array<std::array<double, 2>, 4>& from,
                const std::array<std::array<double, 2>, 4>& to, std::array<double, 8>& h) {
  std::array<std::array<double, 9>, 8> m{};
  for (int i = 0; i < 4; ++i) {
    const double u = from[i][0], v = from[i][1], x = to[i][0], y = to[i][1];
    m[2 * i] = {u, v, 1, 0, 0, 0, -u * x, -v * x, x};
    m[2 * i + 1] = {0, 0, 0, u, v, 1, -u * y, -v * y, y};
  }
  return solve8(m, h);
}

inline uint8_t toByte(double v) {
  return static_cast<uint8_t>(std::clamp(static_cast<int>(v + 0.5), 0, 255));
}

// `r` is the offset of red in the pixel: 0 for RGBA, 2 for BGRA.
inline uint8_t luma601(const uint8_t* px, int r = 0) {
  return static_cast<uint8_t>((77 * px[r] + 150 * px[1] + 29 * px[2 - r] + 128) >> 8);
}

void toGray(RgbaImage& img) {
  for (int y = 0; y < img.height; ++y) {
    uint8_t* row = img.data + static_cast<std::ptrdiff_t>(y) * img.rowStride;
    for (int x = 0; x < img.width; ++x) {
      uint8_t* px = row + 4 * x;
      px[0] = px[1] = px[2] = luma601(px);
    }
  }
}

// Bradley adaptive threshold.
//
// The integral image wraps past 2^32 on purpose: only window differences are read, unsigned
// arithmetic is exact modulo 2^32, and a window's sum (at most 255 * (min(w, h) / 16 + 1)^2) fits
// 32 bits while the shorter side is below about 65,000 px. Do not widen it.
void bradley(RgbaImage& img) {
  const int w = img.width, h = img.height;
  const std::size_t stride = static_cast<std::size_t>(w) + 1;
  std::vector<uint32_t> integral(stride * (static_cast<std::size_t>(h) + 1), 0);
  for (int y = 0; y < h; ++y) {
    const uint8_t* row = img.data + static_cast<std::ptrdiff_t>(y) * img.rowStride;
    uint32_t rowSum = 0;
    for (int x = 0; x < w; ++x) {
      rowSum += luma601(row + 4 * x);
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + rowSum;
    }
  }

  const int half = std::max(1, std::min(w, h) / kBradleyDivisor) / 2;
  for (int y = 0; y < h; ++y) {
    uint8_t* row = img.data + static_cast<std::ptrdiff_t>(y) * img.rowStride;
    const int ya = std::max(0, y - half), yb = std::min(h, y + half + 1);
    for (int x = 0; x < w; ++x) {
      const int xa = std::max(0, x - half), xb = std::min(w, x + half + 1);
      const uint32_t sum = integral[yb * stride + xb] - integral[ya * stride + xb] -
                           integral[yb * stride + xa] + integral[ya * stride + xa];
      const double count = static_cast<double>(xb - xa) * (yb - ya);
      uint8_t* px = row + 4 * x;
      const bool black = luma601(px) * count <= static_cast<double>(sum) * (1.0 - kBradleyT);
      px[0] = px[1] = px[2] = black ? 0 : 255;
    }
  }
}

void stretchColor(RgbaImage& img) {
  std::array<std::array<std::size_t, 256>, 3> hist{};
  for (int y = 0; y < img.height; ++y) {
    const uint8_t* row = img.data + static_cast<std::ptrdiff_t>(y) * img.rowStride;
    for (int x = 0; x < img.width; ++x) {
      for (int c = 0; c < 3; ++c) ++hist[c][row[4 * x + c]];
    }
  }

  const double total = static_cast<double>(img.width) * img.height;
  std::array<std::array<uint8_t, 256>, 3> lut;
  for (int c = 0; c < 3; ++c) {
    // Smallest value whose cumulative count reaches the percentile.
    int lo = 0, hi = 255;
    double cum = 0;
    bool haveLo = false;
    for (int v = 0; v < 256; ++v) {
      cum += static_cast<double>(hist[c][v]);
      if (!haveLo && cum >= kLowPercentile * total) {
        lo = v;
        haveLo = true;
      }
      if (cum >= kHighPercentile * total) {
        hi = v;
        break;
      }
    }
    for (int v = 0; v < 256; ++v) {
      lut[c][v] = hi > lo ? toByte((v - lo) * 255.0 / (hi - lo)) : static_cast<uint8_t>(v);
    }
  }

  for (int y = 0; y < img.height; ++y) {
    uint8_t* row = img.data + static_cast<std::ptrdiff_t>(y) * img.rowStride;
    for (int x = 0; x < img.width; ++x) {
      for (int c = 0; c < 3; ++c) row[4 * x + c] = lut[c][row[4 * x + c]];
    }
  }
}

}  // namespace

std::pair<int, int> warpSize(const Quad& q, int srcWidth, int srcHeight) {
  if (srcWidth <= 0 || srcHeight <= 0) return {0, 0};
  // Checked per corner: std::max below drops a NaN that comes as its second argument. Finite
  // floats give finite edge lengths in double.
  for (const Point& p : q.p) {
    if (!std::isfinite(p.x) || !std::isfinite(p.y)) return {0, 0};
  }
  const double w = std::max(edgeLength(q.p[0], q.p[1], srcWidth, srcHeight),
                            edgeLength(q.p[3], q.p[2], srcWidth, srcHeight));
  const double h = std::max(edgeLength(q.p[0], q.p[3], srcWidth, srcHeight),
                            edgeLength(q.p[1], q.p[2], srcWidth, srcHeight));
  const double maxSide = std::min(2.0 * std::max(srcWidth, srcHeight), double{INT_MAX});
  return {static_cast<int>(std::clamp(std::round(w), 1.0, maxSide)),
          static_cast<int>(std::clamp(std::round(h), 1.0, maxSide))};
}

bool warpPerspective(const ImageView& src, const Quad& q, RgbaImage& dst) {
  const Plane& plane = src.planes[0];
  if (src.format != PixelFormat::Rgba8 || plane.data == nullptr || src.width <= 0 ||
      src.height <= 0 || plane.pixelStride <= 0) {
    return false;
  }
  if (dst.data == nullptr || dst.width <= 0 || dst.height <= 0) return false;
  if (!isValidQuad(q)) return false;

  // Continuous coordinates: pixel i covers [i, i + 1), so the destination corners are the
  // corners of the rectangle and a pixel is sampled at its center.
  const double dw = dst.width, dh = dst.height;
  const std::array<std::array<double, 2>, 4> from = {{{0, 0}, {dw, 0}, {dw, dh}, {0, dh}}};
  std::array<std::array<double, 2>, 4> to;
  for (int i = 0; i < 4; ++i) {
    to[i] = {static_cast<double>(q.p[i].x) * src.width, static_cast<double>(q.p[i].y) * src.height};
  }
  std::array<double, 8> h;
  if (!homography(from, to, h)) return false;

  const double maxX = src.width - 1, maxY = src.height - 1;
  for (int j = 0; j < dst.height; ++j) {
    uint8_t* out = dst.data + static_cast<std::ptrdiff_t>(j) * dst.rowStride;
    const double v = j + 0.5;
    for (int i = 0; i < dst.width; ++i) {
      const double u = i + 0.5;
      const double wgt = h[6] * u + h[7] * v + 1.0;
      // Tap position in pixel indices (center of pixel k is k + 0.5), edges repeated.
      const double sx = std::clamp((h[0] * u + h[1] * v + h[2]) / wgt - 0.5, 0.0, maxX);
      const double sy = std::clamp((h[3] * u + h[4] * v + h[5]) / wgt - 0.5, 0.0, maxY);
      const int x0 = static_cast<int>(sx), y0 = static_cast<int>(sy);
      const int x1 = std::min(x0 + 1, src.width - 1), y1 = std::min(y0 + 1, src.height - 1);
      const double fx = sx - x0, fy = sy - y0;
      const uint8_t* r0 = plane.data + static_cast<std::ptrdiff_t>(y0) * plane.rowStride;
      const uint8_t* r1 = plane.data + static_cast<std::ptrdiff_t>(y1) * plane.rowStride;
      const uint8_t* p00 = r0 + static_cast<std::ptrdiff_t>(x0) * plane.pixelStride;
      const uint8_t* p01 = r0 + static_cast<std::ptrdiff_t>(x1) * plane.pixelStride;
      const uint8_t* p10 = r1 + static_cast<std::ptrdiff_t>(x0) * plane.pixelStride;
      const uint8_t* p11 = r1 + static_cast<std::ptrdiff_t>(x1) * plane.pixelStride;
      for (int c = 0; c < 4; ++c) {
        const double top = p00[c] + (p01[c] - p00[c]) * fx;
        const double bottom = p10[c] + (p11[c] - p10[c]) * fx;
        out[4 * i + c] = toByte(top + (bottom - top) * fy);
      }
    }
  }
  return true;
}

void lumaPlane(const ImageView& src, uint8_t* out) {
  const Plane& plane = src.planes[0];
  if (src.format == PixelFormat::Yuv420 || plane.data == nullptr || out == nullptr) return;
  const int r = src.format == PixelFormat::Bgra8 ? 2 : 0;
  for (int y = 0; y < src.height; ++y) {
    const uint8_t* row = plane.data + static_cast<std::ptrdiff_t>(y) * plane.rowStride;
    uint8_t* dst = out + static_cast<std::ptrdiff_t>(y) * src.width;
    for (int x = 0; x < src.width; ++x) dst[x] = luma601(row + 4 * x, r);
  }
}

void enhance(RgbaImage& img, Enhance mode) {
  if (img.data == nullptr || img.width <= 0 || img.height <= 0) return;
  switch (mode) {
    case Enhance::Gray:
      toGray(img);
      break;
    case Enhance::BlackWhite:
      bradley(img);
      break;
    case Enhance::Color:
      stretchColor(img);
      break;
  }
}

}  // namespace rnscanner
