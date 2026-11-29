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

  const int step = std::max(1, rw / kGridCells);
  const int nx = (rw - 1) / step + 1;
  const int ny = (rh - 1) / step + 1;

  long long sum = 0;
  long long glared = 0;
  for (int j = 0; j < ny; ++j) {
    for (int i = 0; i < nx; ++i) {
      const int v = sampleAt(y, x0 + i * step, y0 + j * step);
      sum += v;
      if (v >= kGlareLevel) ++glared;
    }
  }
  const double count = static_cast<double>(nx) * ny;

  Photometrics out{static_cast<float>(sum / count / 255.0), static_cast<float>(glared / count),
                   0.f};

  if (nx >= 3 && ny >= 3) {
    double lapSum = 0.0;
    double lapSumSq = 0.0;
    for (int j = 1; j < ny - 1; ++j) {
      const int row = y0 + j * step;
      for (int i = 1; i < nx - 1; ++i) {
        const int col = x0 + i * step;
        const int lap = 4 * sampleAt(y, col, row) - sampleAt(y, col - step, row) -
                        sampleAt(y, col + step, row) - sampleAt(y, col, row - step) -
                        sampleAt(y, col, row + step);
        lapSum += lap;
        lapSumSq += static_cast<double>(lap) * lap;
      }
    }
    const double n = static_cast<double>(nx - 2) * (ny - 2);
    const double mean = lapSum / n;
    out.sharpness = static_cast<float>(std::max(0.0, lapSumSq / n - mean * mean));
  }
  return out;
}

}  // namespace rnscanner
