#include "rnscanner/luma.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>

namespace rnscanner {
namespace {

constexpr int kGridCells = 320;
constexpr int kGlareLevel = 250;

// Video-range luma (black 16, white 235) expanded to full range: (v - 16) * 255 / 219, rounded,
// clamped to 0..255. A table, so expanding costs one load per sample.
constexpr std::array<uint8_t, 256> kVideoToFull = [] {
  std::array<uint8_t, 256> table{};
  for (int v = 0; v < 256; ++v) {
    const int scaled = (v - 16) * 255;
    const int full = scaled <= 0 ? 0 : (scaled + 109) / 219;
    table[static_cast<size_t>(v)] = static_cast<uint8_t>(std::min(full, 255));
  }
  return table;
}();

inline int sampleAt(const Plane& p, int col, int row) {
  return p.data[static_cast<std::ptrdiff_t>(row) * p.rowStride +
                static_cast<std::ptrdiff_t>(col) * p.pixelStride];
}

}  // namespace

Photometrics measureLuma(const Plane& y, int width, int height, Rotation rot, Rect region,
                         LumaRange range) {
  const Photometrics none{0.f, 0.f, 0.f};
  if (y.data == nullptr || width <= 0 || height <= 0) return none;
  if (!std::isfinite(region.x) || !std::isfinite(region.y) || !std::isfinite(region.w) ||
      !std::isfinite(region.h)) {
    return none;
  }
  // An empty region measures nothing. Checked before the rounding below, which would widen
  // {x, y, 0, h} to the one pixel column at x.
  if (region.w <= 0.f || region.h <= 0.f) return none;

  // The region in the stored plane, normalized: the inverse of the turn by `rot`, as in
  // preprocess. Doubles, so no sum of finite floats overflows.
  const double ux = region.x, uy = region.y, uw = region.w, uh = region.h;
  double sx = ux, sy = uy, sw = uw, sh = uh;
  switch (rot) {
    case Rotation::R0:
      break;
    case Rotation::R90:
      sx = uy, sy = 1.0 - (ux + uw), sw = uh, sh = uw;
      break;
    case Rotation::R180:
      sx = 1.0 - (ux + uw), sy = 1.0 - (uy + uh);
      break;
    case Rotation::R270:
      sx = 1.0 - (uy + uh), sy = ux, sw = uh, sh = uw;
      break;
  }

  // Pixel bounds [x0, x1) by [y0, y1) of the region, clamped to the plane before the conversion
  // to int (a float outside the int range does not convert).
  const auto bound = [](double v, int size) {
    return static_cast<int>(std::clamp(v, 0.0, static_cast<double>(size)));
  };
  const int x0 = bound(std::floor(sx * width), width);
  const int x1 = bound(std::ceil((sx + sw) * width), width);
  const int y0 = bound(std::floor(sy * height), height);
  const int y1 = bound(std::ceil((sy + sh) * height), height);
  const int rw = x1 - x0;
  const int rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return none;

  // At most kGridCells cells across the region's upright width, the same spacing on both axes.
  // Sample k along an axis is at pixel offset k * across / cells, rounded down, so the spacing is
  // a fixed fraction of the region whatever its size in pixels.
  const bool swap = rot == Rotation::R90 || rot == Rotation::R270;
  const long long across = swap ? rh : rw;
  const long long cells = std::min<long long>(across, kGridCells);
  const int nx = static_cast<int>((rw * cells + across - 1) / across);
  const int ny = static_cast<int>((rh * cells + across - 1) / across);
  const auto col = [&](int i) { return x0 + static_cast<int>(i * across / cells); };
  const auto row = [&](int j) { return y0 + static_cast<int>(j * across / cells); };
  const bool video = range == LumaRange::Video;
  const auto at = [&](int c, int r) {
    const int v = sampleAt(y, c, r);
    return video ? static_cast<int>(kVideoToFull[static_cast<size_t>(v)]) : v;
  };

  long long sum = 0;
  long long glared = 0;
  for (int j = 0; j < ny; ++j) {
    for (int i = 0; i < nx; ++i) {
      const int v = at(col(i), row(j));
      sum += v;
      if (v >= kGlareLevel) ++glared;
    }
  }
  const double count = static_cast<double>(nx) * ny;

  Photometrics out{static_cast<float>(sum / count / 255.0), static_cast<float>(glared / count),
                   0.f};

  if (nx >= 3 && ny >= 3) {
    // The rounded positions are 1 px apart more or less than `spacing` now and then. The second
    // difference is taken for the actual distances and scaled to `spacing`, so an uneven step does
    // not turn a gradient into Laplacian.
    const double spacing = static_cast<double>(across) / static_cast<double>(cells);
    const auto second = [&](int prev, int mid, int next, int dPrev, int dNext) {
      return spacing * spacing * 2.0 *
             (static_cast<double>(next - mid) / dNext - static_cast<double>(mid - prev) / dPrev) /
             (dPrev + dNext);
    };
    double lapSum = 0.0;
    double lapSumSq = 0.0;
    for (int j = 1; j < ny - 1; ++j) {
      const int r = row(j), up = row(j - 1), down = row(j + 1);
      for (int i = 1; i < nx - 1; ++i) {
        const int c = col(i), left = col(i - 1), right = col(i + 1);
        const int v = at(c, r);
        const double lap = -second(at(left, r), v, at(right, r), c - left, right - c) -
                           second(at(c, up), v, at(c, down), r - up, down - r);
        lapSum += lap;
        lapSumSq += lap * lap;
      }
    }
    const double n = static_cast<double>(nx - 2) * (ny - 2);
    const double mean = lapSum / n;
    out.sharpness = static_cast<float>(std::max(0.0, lapSumSq / n - mean * mean));
  }
  return out;
}

}  // namespace rnscanner
