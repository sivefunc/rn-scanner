#include "rnscanner/decode.hpp"

#include <algorithm>
#include <cstddef>

#include "rnscanner/geometry.hpp"

namespace rnscanner {

Detection decodeHeatmaps(const float* data, int h, int w, float threshold,
                         const InputTransform& toImage) {
  Detection det{};  // found == false, everything zero
  if (data == nullptr || h <= 0 || w <= 0) return det;

  const size_t plane = static_cast<size_t>(h) * static_cast<size_t>(w);
  bool allAbove = true;

  for (int c = 0; c < 4; ++c) {
    const float* ch = data + static_cast<size_t>(c) * plane;

    // First maximum in row-major order. NaN never wins; a channel of only NaN keeps index 0 and
    // peak -1, so it is below any threshold.
    int bestX = 0, bestY = 0;
    float best = -1.f;
    for (int y = 0; y < h; ++y) {
      const float* row = ch + static_cast<size_t>(y) * static_cast<size_t>(w);
      for (int x = 0; x < w; ++x) {
        if (row[x] > best) {
          best = row[x];
          bestX = x;
          bestY = y;
        }
      }
    }

    // Probability-weighted centroid of the 3x3 neighborhood, clipped at the heatmap borders.
    float sum = 0.f, sx = 0.f, sy = 0.f;
    for (int y = std::max(bestY - 1, 0); y <= std::min(bestY + 1, h - 1); ++y) {
      for (int x = std::max(bestX - 1, 0); x <= std::min(bestX + 1, w - 1); ++x) {
        const float p = std::max(ch[static_cast<size_t>(y) * static_cast<size_t>(w) + x], 0.f);
        sum += p;
        sx += p * static_cast<float>(x);
        sy += p * static_cast<float>(y);
      }
    }
    const float cx = sum > 0.f ? sx / sum : static_cast<float>(bestX);
    const float cy = sum > 0.f ? sy / sum : static_cast<float>(bestY);

    det.quad.p[c] = {(cx + 0.5f) / static_cast<float>(w), (cy + 0.5f) / static_cast<float>(h)};
    det.peaks[c] = best;
    if (!(best >= threshold)) allAbove = false;
  }

  det.confidence = *std::min_element(det.peaks.begin(), det.peaks.end());
  // The heatmap aspect is not known to be the image aspect, so validity is judged in heatmap
  // space, where convexity and self-intersection are unaffected by any stretch.
  det.found = allAbove && isValidQuad(det.quad, static_cast<float>(w) / static_cast<float>(h));
  for (Point& p : det.quad.p) p = toImage.toSource(p);
  return det;
}

}  // namespace rnscanner
