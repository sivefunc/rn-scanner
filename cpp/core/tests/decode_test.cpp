#include "rnscanner/decode.hpp"

#include <doctest/doctest.h>

#include <cmath>
#include <vector>

using namespace rnscanner;

namespace {

constexpr int kSize = 128;
constexpr float kSigma = 2.f;

struct Center {
  float x, y;
};

// Four channels (TL, TR, BR, BL) of Gaussian blobs. `centers` are in heatmap pixel units, where
// pixel i has its center at i; `peak` scales each blob.
std::vector<float> blobs(const std::array<Center, 4>& centers,
                         std::array<float, 4> peak = {1.f, 1.f, 1.f, 1.f}) {
  std::vector<float> data(static_cast<size_t>(4) * kSize * kSize);
  for (int c = 0; c < 4; ++c) {
    for (int y = 0; y < kSize; ++y) {
      for (int x = 0; x < kSize; ++x) {
        const float dx = static_cast<float>(x) - centers[c].x;
        const float dy = static_cast<float>(y) - centers[c].y;
        data[(static_cast<size_t>(c) * kSize + y) * kSize + x] =
            peak[c] * std::exp(-(dx * dx + dy * dy) / (2.f * kSigma * kSigma));
      }
    }
  }
  return data;
}

constexpr InputTransform kIdentity{1.f, 1.f, 0.f, 0.f};

const std::array<Center, 4> kCorners = {
    {{20.f, 15.f}, {105.f, 18.f}, {110.f, 100.f}, {16.f, 108.f}}};

}  // namespace

TEST_CASE("decodeHeatmaps recovers sub-pixel corner positions") {
  // Offsets from the pixel grid, in both axes, of up to 0.25 px either way.
  const float offsets[][2] = {{0.f, 0.f}, {0.2f, -0.2f}, {-0.25f, 0.15f}, {0.1f, 0.25f}};
  for (const auto& o : offsets) {
    std::array<Center, 4> centers = kCorners;
    for (auto& c : centers) {
      c.x += o[0];
      c.y += o[1];
    }
    const std::vector<float> data = blobs(centers);
    const Detection d = decodeHeatmaps(data.data(), kSize, kSize, 0.15f, kIdentity);

    CHECK(d.found);
    CHECK(d.confidence >= 0.95f);
    for (int c = 0; c < 4; ++c) {
      // Back to heatmap pixels, where pixel i is centered at i: x = decoded * w - 0.5.
      CHECK(std::fabs(d.quad.p[c].x * kSize - 0.5f - centers[c].x) < 0.25f);
      CHECK(std::fabs(d.quad.p[c].y * kSize - 0.5f - centers[c].y) < 0.25f);
    }
  }
}

TEST_CASE("decodeHeatmaps maps the corners to the image with the transform of preprocess") {
  const std::vector<float> data = blobs(kCorners);
  const Detection model = decodeHeatmaps(data.data(), kSize, kSize, 0.15f, kIdentity);
  // A letterboxed crop: the model input covers x 0.1..0.9 and y -0.2..1.2 of the image.
  const InputTransform t{0.8f, 1.4f, 0.1f, -0.2f};
  const Detection image = decodeHeatmaps(data.data(), kSize, kSize, 0.15f, t);
  CHECK(image.found == model.found);
  for (int c = 0; c < 4; ++c) {
    CHECK(image.quad.p[c].x == doctest::Approx(0.8f * model.quad.p[c].x + 0.1f));
    CHECK(image.quad.p[c].y == doctest::Approx(1.4f * model.quad.p[c].y - 0.2f));
  }
}

TEST_CASE("decodeHeatmaps rejects a weak corner or an empty heatmap") {
  const std::vector<float> weak = blobs(kCorners, {1.f, 1.f, 0.1f, 1.f});
  const Detection d = decodeHeatmaps(weak.data(), kSize, kSize, 0.15f, kIdentity);
  CHECK_FALSE(d.found);
  CHECK(d.confidence == doctest::Approx(0.1f));

  const std::vector<float> flat(static_cast<size_t>(4) * kSize * kSize, 0.f);
  CHECK_FALSE(decodeHeatmaps(flat.data(), kSize, kSize, 0.15f, kIdentity).found);
}

TEST_CASE("decodeHeatmaps rejects a mirrored quad") {
  // The TL peak on the right and the TR peak on the left, BR and BL swapped the same way: a
  // convex quad, but counter-clockwise on screen.
  const std::array<Center, 4> mirrored = {
      {{105.f, 18.f}, {20.f, 15.f}, {16.f, 108.f}, {110.f, 100.f}}};
  const std::vector<float> data = blobs(mirrored);
  const Detection d = decodeHeatmaps(data.data(), kSize, kSize, 0.15f, kIdentity);
  CHECK(d.confidence >= 0.95f);
  CHECK_FALSE(d.found);
}

TEST_CASE("decodeHeatmaps rejects peaks that do not form a quad") {
  // Two corners swapped: a bow-tie.
  std::array<Center, 4> centers = kCorners;
  std::swap(centers[0], centers[1]);
  const std::vector<float> data = blobs(centers);
  CHECK_FALSE(decodeHeatmaps(data.data(), kSize, kSize, 0.15f, kIdentity).found);
}
