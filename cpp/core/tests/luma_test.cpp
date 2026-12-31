#include "rnscanner/luma.hpp"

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

// The stored plane that, turned clockwise by `rot`, gives the `uw` by `uh` upright image whose
// pixel (x, y) is `upright(x, y)`; a quarter turn stores it `uh` by `uw`.
template <typename F>
std::vector<uint8_t> stored(int uw, int uh, Rotation rot, F upright) {
  const bool swap = rot == Rotation::R90 || rot == Rotation::R270;
  const int w = swap ? uh : uw, h = swap ? uw : uh;
  // Each stored pixel takes the value of the upright pixel it turns into under `rot`.
  return scene(w, h, [&](int x, int y) {
    switch (rot) {
      case Rotation::R90:
        return upright(h - 1 - y, x);
      case Rotation::R180:
        return upright(w - 1 - x, h - 1 - y);
      case Rotation::R270:
        return upright(y, w - 1 - x);
      default:
        return upright(x, y);
    }
  });
}

constexpr Rect kAll{0.f, 0.f, 1.f, 1.f};

}  // namespace

TEST_CASE("measureLuma of a uniform mid-gray frame") {
  const auto px = scene(640, 480, [](int, int) { return 128; });
  const Photometrics m = measureLuma(plane(px, 640), 640, 480, Rotation::R0, kAll);
  CHECK(m.brightness == doctest::Approx(0.502f).epsilon(0.001));
  CHECK(m.glare == 0.f);
  CHECK(m.sharpness == 0.f);
}

TEST_CASE("measureLuma reports glare as the fraction of near-white samples") {
  // The left quarter is saturated.
  const auto px = scene(640, 480, [](int x, int) { return x < 160 ? 255 : 100; });
  const Photometrics m = measureLuma(plane(px, 640), 640, 480, Rotation::R0, kAll);
  CHECK(m.glare == doctest::Approx(0.25f).epsilon(0.02));
}

TEST_CASE("measureLuma is sharp on a checkerboard and flat when blurred") {
  const auto board = checkerboard(640, 480);
  CHECK(measureLuma(plane(board, 640), 640, 480, Rotation::R0, kAll).sharpness > 1000.f);

  const auto ramp = scene(640, 480, [](int x, int) { return x * 255 / 639; });
  CHECK(measureLuma(plane(ramp, 640), 640, 480, Rotation::R0, kAll).sharpness < 1.f);
}

TEST_CASE("measureLuma sharpness does not depend on the resolution") {
  const auto small = checkerboard(640, 480);
  const auto large = checkerboard(1280, 960);
  const float a = measureLuma(plane(small, 640), 640, 480, Rotation::R0, kAll).sharpness;
  const float b = measureLuma(plane(large, 1280), 1280, 960, Rotation::R0, kAll).sharpness;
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
    const float s = measureLuma(plane(page, w), w, h, Rotation::R0, kAll).sharpness;
    if (w == 640) at640 = s;
    CHECK(s == doctest::Approx(at640).epsilon(0.1));
  }

  // One image, the region widened by one pixel across the same boundary.
  const auto page = softSquares(1280, 960);
  const float narrow =
      measureLuma(plane(page, 1280), 1280, 960, Rotation::R0, {0.f, 0.f, 639.f / 1280, 1.f})
          .sharpness;
  const float wide =
      measureLuma(plane(page, 1280), 1280, 960, Rotation::R0, {0.f, 0.f, 640.f / 1280, 1.f})
          .sharpness;
  CHECK(narrow == doctest::Approx(wide).epsilon(0.05));
}

TEST_CASE("measureLuma takes the region in the upright image, whatever the rotation") {
  // Upright 120 by 80: a white block in the top-left quarter (30 by 20 px) over a dark texture.
  const int uw = 120, uh = 80;
  const auto upright = [](int ux, int uy) {
    return ux < 30 && uy < 20 ? 255 : (ux * 7 + uy * 13) % 50;
  };
  float sharpnessR0 = 0.f;
  for (Rotation rot : {Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270}) {
    const bool swap = rot == Rotation::R90 || rot == Rotation::R270;
    const int w = swap ? uh : uw, h = swap ? uw : uh;  // stored size
    const auto px = stored(uw, uh, rot, upright);
    CAPTURE(static_cast<int>(rot));
    const Photometrics block = measureLuma(plane(px, w), w, h, rot, {0.f, 0.f, 0.25f, 0.25f});
    CHECK(block.brightness == 1.f);
    CHECK(block.glare == 1.f);
    CHECK(measureLuma(plane(px, w), w, h, rot, {0.75f, 0.75f, 0.25f, 0.25f}).glare == 0.f);
    CHECK(measureLuma(plane(px, w), w, h, rot, {0.f, 0.f, 0.5f, 0.5f}).glare ==
          doctest::Approx(0.25f));

    // Narrower than 320 px, so the grid is every pixel and the measurement does not depend on
    // the rotation at all.
    const float sharpness = measureLuma(plane(px, w), w, h, rot, kAll).sharpness;
    if (rot == Rotation::R0) sharpnessR0 = sharpness;
    CHECK(sharpness == doctest::Approx(sharpnessR0).epsilon(1e-5));
  }
}

TEST_CASE("measureLuma spaces the grid of a wide region by its upright width in every rotation") {
  // Upright 640 by 400, so the samples are 2 px apart. The texture is in blocks of 2 by 2 px: a
  // turn counts the grid from the other end, landing on the other pixel of each block, and reads
  // the same values.
  const auto upright = [](int ux, int uy) { return ((ux / 2) * 7 + (uy / 2) * 13) % 50; };
  float sharpnessR0 = 0.f;
  for (Rotation rot : {Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270}) {
    const bool swap = rot == Rotation::R90 || rot == Rotation::R270;
    const int w = swap ? 400 : 640, h = swap ? 640 : 400;  // stored size
    const auto px = stored(640, 400, rot, upright);
    const float sharpness = measureLuma(plane(px, w), w, h, rot, kAll).sharpness;
    if (rot == Rotation::R0) sharpnessR0 = sharpness;
    CAPTURE(static_cast<int>(rot));
    CHECK(sharpness > 1000.f);
    CHECK(sharpness == doctest::Approx(sharpnessR0).epsilon(1e-5));
  }
}

TEST_CASE("measureLuma honors the region and the strides") {
  // Left half black, right half white, rows padded to 700 bytes and samples 2 bytes apart.
  const int w = 300, h = 200, rowStride = 700;
  std::vector<uint8_t> px(static_cast<size_t>(rowStride) * h, 77);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) px[static_cast<size_t>(y) * rowStride + 2 * x] = x < 150 ? 0 : 255;
  }
  const Plane p{px.data(), rowStride, 2};
  CHECK(measureLuma(p, w, h, Rotation::R0, {0.f, 0.f, 0.5f, 1.f}).brightness == 0.f);
  const Photometrics right = measureLuma(p, w, h, Rotation::R0, {0.5f, 0.f, 0.5f, 1.f});
  CHECK(right.brightness == 1.f);
  CHECK(right.glare == 1.f);
}

TEST_CASE("measureLuma clamps a region far outside the plane before converting it") {
  // 1e30 * width does not fit an int; converting it before clamping is undefined.
  const auto px = scene(16, 16, [](int, int) { return 90; });
  for (Rotation rot : {Rotation::R0, Rotation::R90}) {
    CHECK(measureLuma(plane(px, 16), 16, 16, rot, {1e30f, 0.f, 1.f, 1.f}).brightness == 0.f);
    const Photometrics all =
        measureLuma(plane(px, 16), 16, 16, rot, {-1e30f, -1e30f, 3e38f, 3e38f});
    CHECK(all.brightness == doctest::Approx(90.f / 255.f));
  }
}

TEST_CASE("measureLuma of an empty region is all zeros") {
  // Away from a pixel border, rounding the bounds outward would sample one column or row.
  const auto px = scene(16, 16, [](int, int) { return 255; });
  for (Rotation rot : {Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270}) {
    for (const Rect r : {Rect{0.1f, 0.1f, 0.f, 0.5f}, Rect{0.1f, 0.1f, 0.5f, 0.f},
                         Rect{0.1f, 0.1f, 0.f, 0.f}, Rect{0.5f, 0.5f, -0.2f, 0.3f}}) {
      const Photometrics m = measureLuma(plane(px, 16), 16, 16, rot, r);
      CHECK(m.brightness == 0.f);
      CHECK(m.glare == 0.f);
      CHECK(m.sharpness == 0.f);
    }
  }
}

TEST_CASE("measureLuma expands video-range luma to full range") {
  // Video white (235) is full white: brightness 1 and glare, which full-range 235 is not.
  const auto white = scene(64, 48, [](int, int) { return 235; });
  const Photometrics video =
      measureLuma(plane(white, 64), 64, 48, Rotation::R0, kAll, LumaRange::Video);
  CHECK(video.brightness == 1.f);
  CHECK(video.glare == 1.f);
  const Photometrics full = measureLuma(plane(white, 64), 64, 48, Rotation::R0, kAll);
  CHECK(full.brightness == doctest::Approx(235.f / 255.f));
  CHECK(full.glare == 0.f);

  // Video black (16) and below is full black; mid-gray maps to (126 - 16) * 255 / 219 = 128.
  const auto black = scene(64, 48, [](int x, int) { return x % 2 ? 16 : 4; });
  CHECK(measureLuma(plane(black, 64), 64, 48, Rotation::R0, kAll, LumaRange::Video).brightness ==
        0.f);
  const auto gray = scene(64, 48, [](int, int) { return 126; });
  CHECK(measureLuma(plane(gray, 64), 64, 48, Rotation::R0, kAll, LumaRange::Video).brightness ==
        doctest::Approx(128.f / 255.f));

  // The same checkerboard in video range (16 and 235) has the sharpness of the full-range one.
  const auto board = checkerboard(640, 480);
  const auto videoBoard = scene(
      640, 480, [&](int x, int yy) { return board[static_cast<size_t>(yy) * 640 + x] ? 235 : 16; });
  const float sharpFull = measureLuma(plane(board, 640), 640, 480, Rotation::R0, kAll).sharpness;
  const float sharpVideo =
      measureLuma(plane(videoBoard, 640), 640, 480, Rotation::R0, kAll, LumaRange::Video).sharpness;
  CHECK(sharpVideo == doctest::Approx(sharpFull));
}
