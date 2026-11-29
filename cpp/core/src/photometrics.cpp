#include "rnscanner/photometrics.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>

namespace rnscanner {
namespace {

constexpr int kGridCells = 320;
constexpr int kGlareLevel = 250;

inline int sampleAt(const Plane& p, int col, int row) {
  return p.data[static_cast<std::ptrdiff_t>(row) * p.rowStride +
                static_cast<std::ptrdiff_t>(col) * p.pixelStride];
}

}  // namespace

Photometrics measureLuma(const Plane& y, int width, int height, Rect region) {
  const Photometrics none{0.f, 0.f, 0.f};
  if (y.data == nullptr || width <= 0 || height <= 0) return none;
  if (!std::isfinite(region.x) || !std::isfinite(region.y) || !std::isfinite(region.w) ||
      !std::isfinite(region.h)) {
    return none;
  }

  // Pixel bounds [x0, x1) by [y0, y1) of the region, clamped to the plane.
  const int x0 = std::clamp(static_cast<int>(std::floor(region.x * width)), 0, width);
  const int x1 = std::clamp(static_cast<int>(std::ceil((region.x + region.w) * width)), 0, width);
  const int y0 = std::clamp(static_cast<int>(std::floor(region.y * height)), 0, height);
  const int y1 = std::clamp(static_cast<int>(std::ceil((region.y + region.h) * height)), 0, height);
  const int rw = x1 - x0;
  const int rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return none;

  // At most kGridCells cells across the region, the same spacing (rw / cells pixels) on both
  // axes. Sample k along an axis is at pixel offset k * rw / cells, rounded down, so the spacing is
  // a fixed fraction of the region whatever its size in pixels.
  const long long across = rw;
  const long long cells = std::min<long long>(across, kGridCells);
  const int nx = static_cast<int>((rw * cells + across - 1) / across);
  const int ny = static_cast<int>((rh * cells + across - 1) / across);
  const auto col = [&](int i) { return x0 + static_cast<int>(i * across / cells); };
  const auto row = [&](int j) { return y0 + static_cast<int>(j * across / cells); };

  long long sum = 0;
  long long glared = 0;
  for (int j = 0; j < ny; ++j) {
    for (int i = 0; i < nx; ++i) {
      const int v = sampleAt(y, col(i), row(j));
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
        const int v = sampleAt(y, c, r);
        const double lap =
            -second(sampleAt(y, left, r), v, sampleAt(y, right, r), c - left, right - c) -
            second(sampleAt(y, c, up), v, sampleAt(y, c, down), r - up, down - r);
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
