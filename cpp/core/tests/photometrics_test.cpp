#include "rnscanner/photometrics.hpp"

#include <doctest/doctest.h>

#include <cmath>
#include <cstdint>
#include <vector>

using namespace rnscanner;

namespace {

// A grayscale image; `shade(x, y)` gives the value of pixel (x, y) in a scene of width `w`.
template <typename F>
std::vector<uint8_t> scene(int w, int h, F shade) {
  std::vector<uint8_t> px(static_cast<size_t>(w) * h);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) px[static_cast<size_t>(y) * w + x] = shade(x, y);
  }
  return px;
}

Plane plane(const std::vector<uint8_t>& px, int w) { return {px.data(), w, 1}; }

// 16 by 12 squares across the whole image, whatever its resolution.
std::vector<uint8_t> checkerboard(int w, int h) {
  return scene(w, h, [&](int x, int y) { return ((x * 16 / w + y * 12 / h) % 2) ? 255 : 0; });
}

// 40 by 30 soft-edged squares across the whole image, whatever its resolution: a blurred page.
std::vector<uint8_t> softSquares(int w, int h) {
  constexpr double kTau = 6.283185307179586;
  return scene(w, h, [&](int x, int y) {
    const double a = std::tanh(std::sin(kTau * 40 * (x + 0.5) / w));
    const double b = std::tanh(std::sin(kTau * 30 * (y + 0.5) / h));
    return static_cast<int>(std::lround(127.5 + 110 * a * b));
  });
}

constexpr Rect kAll{0.f, 0.f, 1.f, 1.f};

}  // namespace

TEST_CASE("measureLuma of a uniform mid-gray frame") {
  const auto px = scene(640, 480, [](int, int) { return 128; });
  const Photometrics m = measureLuma(plane(px, 640), 640, 480, kAll);
  CHECK(m.brightness == doctest::Approx(0.502f).epsilon(0.001));
  CHECK(m.glare == 0.f);
  CHECK(m.sharpness == 0.f);
}

TEST_CASE("measureLuma reports glare as the fraction of near-white samples") {
  // The left quarter is saturated.
  const auto px = scene(640, 480, [](int x, int) { return x < 160 ? 255 : 100; });
  const Photometrics m = measureLuma(plane(px, 640), 640, 480, kAll);
  CHECK(m.glare == doctest::Approx(0.25f).epsilon(0.02));
}

TEST_CASE("measureLuma is sharp on a checkerboard and flat when blurred") {
  const auto board = checkerboard(640, 480);
  CHECK(measureLuma(plane(board, 640), 640, 480, kAll).sharpness > 1000.f);

  const auto ramp = scene(640, 480, [](int x, int) { return x * 255 / 639; });
  CHECK(measureLuma(plane(ramp, 640), 640, 480, kAll).sharpness < 1.f);
}

TEST_CASE("measureLuma sharpness does not depend on the resolution") {
  const auto small = checkerboard(640, 480);
  const auto large = checkerboard(1280, 960);
  const float a = measureLuma(plane(small, 640), 640, 480, kAll).sharpness;
  const float b = measureLuma(plane(large, 1280), 1280, 960, kAll).sharpness;
  CHECK(a == doctest::Approx(b).epsilon(0.15));
}

TEST_CASE("measureLuma sharpness of a blurred page does not jump with the region width") {
  // The same page filling regions 639, 640 and 900 px wide. With a sampling step of
  // max(1, width / 320) px the step went from 1 to 2 px between 639 and 640 px, and the same
  // picture measured more than 10 times sharper at 640.
  float at640 = 0.f;
  for (int w : {640, 639, 900}) {
    const int h = w * 3 / 4;
    const auto page = softSquares(w, h);
    const float s = measureLuma(plane(page, w), w, h, kAll).sharpness;
    if (w == 640) at640 = s;
    CHECK(s == doctest::Approx(at640).epsilon(0.1));
  }

  // One image, the region widened by one pixel across the same boundary.
  const auto page = softSquares(1280, 960);
  const float narrow =
      measureLuma(plane(page, 1280), 1280, 960, {0.f, 0.f, 639.f / 1280, 1.f}).sharpness;
  const float wide =
      measureLuma(plane(page, 1280), 1280, 960, {0.f, 0.f, 640.f / 1280, 1.f}).sharpness;
  CHECK(narrow == doctest::Approx(wide).epsilon(0.05));
}

TEST_CASE("measureLuma honors the region and the strides") {
  // Left half black, right half white, rows padded to 700 bytes and samples 2 bytes apart.
  const int w = 300, h = 200, rowStride = 700;
  std::vector<uint8_t> px(static_cast<size_t>(rowStride) * h, 77);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) px[static_cast<size_t>(y) * rowStride + 2 * x] = x < 150 ? 0 : 255;
  }
  const Plane p{px.data(), rowStride, 2};
  CHECK(measureLuma(p, w, h, {0.f, 0.f, 0.5f, 1.f}).brightness == 0.f);
  const Photometrics right = measureLuma(p, w, h, {0.5f, 0.f, 0.5f, 1.f});
  CHECK(right.brightness == 1.f);
  CHECK(right.glare == 1.f);
  CHECK(measureLuma(p, w, h, {0.f, 0.f, 0.f, 0.f}).brightness == 0.f);
}
