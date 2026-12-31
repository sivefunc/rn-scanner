#include "rnscanner/imageops.hpp"

#include <doctest/doctest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <vector>

#include "rnscanner/geometry.hpp"

using namespace rnscanner;

namespace {

struct Image {
  int w, h;
  std::vector<uint8_t> px;  // RGBA, rows tightly packed

  Image(int w_, int h_) : w(w_), h(h_), px(static_cast<size_t>(w_) * h_ * 4) {}
  uint8_t* at(int x, int y) { return &px[(static_cast<size_t>(y) * w + x) * 4]; }
  void set(int x, int y, uint8_t r, uint8_t g, uint8_t b) {
    uint8_t* p = at(x, y);
    p[0] = r;
    p[1] = g;
    p[2] = b;
    p[3] = 255;
  }
  ImageView view() const { return {PixelFormat::Rgba8, w, h, {{px.data(), w * 4, 4}, {}, {}}}; }
  RgbaImage rgba() { return {px.data(), w, h, w * 4}; }
};

Quad quad(Point a, Point b, Point c, Point d) { return {{a, b, c, d}}; }

// 3x3 homography; used to build a perspective-distorted test image independently of the code
// under test.
using Mat3 = std::array<double, 9>;

std::array<double, 2> apply(const Mat3& m, double u, double v) {
  const double w = m[6] * u + m[7] * v + m[8];
  return {(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w};
}

Mat3 inverse(const Mat3& m) {
  const double a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7],
               i = m[8];
  const double det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return {(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
          (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
          (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det};
}

}  // namespace

TEST_CASE("warpSize is the larger of the opposite edges, in pixels") {
  const Quad q = quad({0.1f, 0.1f}, {0.6f, 0.1f}, {0.7f, 0.5f}, {0.1f, 0.6f});
  const auto [w, h] = warpSize(q, 1000, 500);
  CHECK(w == 602);  // bottom edge, sqrt(600^2 + 50^2), longer than the top edge, 500
  CHECK(h == 250);  // left edge, 0.5 * 500, longer than the right edge, about 224

  // A valid quad reaching far outside the image: each side stops at twice the longer source side.
  const Quad far = quad({-50.f, -50.f}, {50.f, -50.f}, {50.f, 50.f}, {-50.f, 50.f});
  CHECK(warpSize(far, 4000, 3000) == std::pair{8000, 8000});

  // Any corner that is not finite gives {0, 0}.
  const float nan = std::nanf("");
  for (int corner = 0; corner < 4; ++corner) {
    Quad inX = q, inY = q;
    inX.p[corner].x = nan;
    inY.p[corner].y = nan;
    CAPTURE(corner);
    CHECK(warpSize(inX, 1000, 500) == std::pair{0, 0});
    CHECK(warpSize(inY, 1000, 500) == std::pair{0, 0});
  }
}

TEST_CASE("lumaPlane is BT.601 luma, in RGBA and BGRA, without the row padding") {
  // Two pixels per row and 4 bytes of padding: (200, 100, 50) and pure red, green and blue.
  const std::vector<uint8_t> rgba = {200, 100, 50, 255, 255, 0, 0,   255, 9, 9, 9, 9,
                                     0,   255, 0,  255, 0,   0, 255, 255, 9, 9, 9, 9};
  const std::vector<uint8_t> bgra = {50, 100, 200, 255, 0,   0, 255, 255, 9, 9, 9, 9,
                                     0,  255, 0,   255, 255, 0, 0,   255, 9, 9, 9, 9};
  // (77 R + 150 G + 29 B + 128) / 256, rounded down: 31978 / 256 for the first pixel.
  const std::vector<uint8_t> want = {124, 77, 149, 29};
  for (const auto& [format, px] :
       {std::pair{PixelFormat::Rgba8, &rgba}, std::pair{PixelFormat::Bgra8, &bgra}}) {
    CAPTURE(static_cast<int>(format));
    std::vector<uint8_t> luma(4);
    lumaPlane({format, 2, 2, {{px->data(), 12, 4}, {}, {}}}, luma.data());
    CHECK(luma == want);
  }
}

TEST_CASE("warpPerspective of an axis-aligned quad is a crop") {
  Image src(64, 48);
  for (int y = 0; y < 48; ++y) {
    for (int x = 0; x < 64; ++x) {
      src.set(x, y, static_cast<uint8_t>(x * 4), static_cast<uint8_t>(y * 5),
              static_cast<uint8_t>((x * 31 + y * 17) % 256));
    }
  }
  // Pixels (8, 6) to (40, 30): every coordinate is exact in binary floating point.
  const Quad q = quad({0.125f, 0.125f}, {0.625f, 0.125f}, {0.625f, 0.625f}, {0.125f, 0.625f});
  Image dst(32, 24);
  RgbaImage out = dst.rgba();
  REQUIRE(warpPerspective(src.view(), q, out));
  int worst = 0;
  for (int y = 0; y < 24; ++y) {
    for (int x = 0; x < 32; ++x) {
      for (int c = 0; c < 4; ++c) {
        worst = std::max(worst, std::abs(dst.at(x, y)[c] - src.at(x + 8, y + 6)[c]));
      }
    }
  }
  CHECK(worst <= 1);
}

TEST_CASE("warpPerspective rejects what it cannot warp") {
  Image src(64, 48);
  Image dst(32, 24);
  RgbaImage out = dst.rgba();
  const Quad bowTie = quad({0.1f, 0.1f}, {0.9f, 0.9f}, {0.9f, 0.1f}, {0.1f, 0.9f});
  CHECK_FALSE(warpPerspective(src.view(), bowTie, out));
  const Quad mirrored = quad({0.9f, 0.1f}, {0.1f, 0.1f}, {0.1f, 0.9f}, {0.9f, 0.9f});
  CHECK_FALSE(warpPerspective(src.view(), mirrored, out));

  const Quad ok = quad({0.1f, 0.1f}, {0.9f, 0.1f}, {0.9f, 0.9f}, {0.1f, 0.9f});
  ImageView yuv = src.view();
  yuv.format = PixelFormat::Yuv420;
  CHECK_FALSE(warpPerspective(yuv, ok, out));
}

TEST_CASE("warpPerspective straightens a distorted checkerboard") {
  // A 400 by 300 board of 40 px squares, seen through a perspective transform in a 640 by 480
  // image. The source image is rendered by mapping each pixel back onto the board.
  const int boardW = 400, boardH = 300, cell = 40, srcW = 640, srcH = 480;
  const Mat3 boardToSrc = {0.9, 0.2, 60, 0.05, 0.85, 40, 0.0003, 0.0004, 1};
  const Mat3 srcToBoard = inverse(boardToSrc);

  Image src(srcW, srcH);
  for (int y = 0; y < srcH; ++y) {
    for (int x = 0; x < srcW; ++x) {
      const auto b = apply(srcToBoard, x + 0.5, y + 0.5);
      const bool inside = b[0] >= 0 && b[0] < boardW && b[1] >= 0 && b[1] < boardH;
      const uint8_t v = !inside ? 128
                        : ((static_cast<int>(b[0]) / cell + static_cast<int>(b[1]) / cell) % 2)
                            ? 255
                            : 0;
      src.set(x, y, v, v, v);
    }
  }

  Quad q;
  const double corner[4][2] = {{0, 0}, {boardW, 0}, {boardW, boardH}, {0, boardH}};
  for (int i = 0; i < 4; ++i) {
    const auto p = apply(boardToSrc, corner[i][0], corner[i][1]);
    q.p[i] = {static_cast<float>(p[0] / srcW), static_cast<float>(p[1] / srcH)};
  }
  REQUIRE(isValidQuad(q));

  const auto [w, h] = warpSize(q, srcW, srcH);
  Image dst(w, h);
  RgbaImage out = dst.rgba();
  REQUIRE(warpPerspective(src.view(), q, out));

  // Every output pixel more than 2 px from a grid line (the outer border included, where the
  // source image falls back to its gray background) has the color of its square: the
  // transitions are on the straight grid to within 2 px.
  const double sx = static_cast<double>(boardW) / w, sy = static_cast<double>(boardH) / h;
  int checked = 0, wrong = 0;
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const double bx = (x + 0.5) * sx, by = (y + 0.5) * sy;
      // Distance in output pixels to the nearest vertical and horizontal grid line.
      const double dx = std::fabs(std::remainder(bx, cell)) / sx;
      const double dy = std::fabs(std::remainder(by, cell)) / sy;
      const bool onBorder = x < 3 || y < 3 || x >= w - 3 || y >= h - 3;
      if (dx < 2.5 || dy < 2.5 || onBorder) continue;
      const uint8_t want =
          ((static_cast<int>(bx) / cell + static_cast<int>(by) / cell) % 2) ? 255 : 0;
      ++checked;
      if (std::abs(dst.at(x, y)[0] - want) > 8) ++wrong;
    }
  }
  CHECK(checked > w * h / 2);
  CHECK(wrong == 0);
}

TEST_CASE("enhance BlackWhite keeps text black and paper white across a shadow") {
  // Paper that fades from 230 to 110 left to right, with 3 px dark strokes at 30% of the local
  // paper value, in a 320 by 240 image (window 15 px).
  const int w = 320, h = 240;
  Image img(w, h);
  auto paper = [&](int x) { return 230 - x * 120 / (w - 1); };
  auto isText = [](int x, int y) {
    return (y % 24) >= 10 && (y % 24) < 13 && (x % 40) >= 4 && (x % 40) < 32;
  };
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const int v = isText(x, y) ? paper(x) * 3 / 10 : paper(x);
      img.set(x, y, static_cast<uint8_t>(v), static_cast<uint8_t>(v), static_cast<uint8_t>(v));
    }
  }
  RgbaImage out = img.rgba();
  enhance(out, Enhance::BlackWhite);

  int textTotal = 0, textBlack = 0, paperTotal = 0, paperWhite = 0;
  for (int y = 20; y < h - 20; ++y) {
    for (int x = 20; x < w - 20; ++x) {
      const uint8_t v = img.at(x, y)[0];
      CHECK((v == 0 || v == 255));
      CHECK(img.at(x, y)[3] == 255);
      if (isText(x, y)) {
        ++textTotal;
        textBlack += v == 0;
      } else {
        ++paperTotal;
        paperWhite += v == 255;
      }
    }
  }
  CHECK(textBlack >= textTotal * 98 / 100);
  CHECK(paperWhite >= paperTotal * 99 / 100);
}

TEST_CASE("enhance Color stretches each channel's 1st to 99th percentile on its own") {
  // 100 pixels: red runs 50..149, green is flat 80, blue runs 149..50; alpha 200.
  Image img(100, 1);
  for (int x = 0; x < 100; ++x) {
    img.set(x, 0, static_cast<uint8_t>(50 + x), 80, static_cast<uint8_t>(149 - x));
    img.at(x, 0)[3] = 200;
  }
  RgbaImage out = img.rgba();
  enhance(out, Enhance::Color);
  // Red: 1st percentile 50, 99th 148, so 50 -> 0, 99 -> 128 (rounded), 148 and above -> 255.
  CHECK(img.at(0, 0)[0] == 0);
  CHECK(img.at(49, 0)[0] == 128);
  CHECK(img.at(98, 0)[0] == 255);
  CHECK(img.at(99, 0)[0] == 255);
  // Blue is the same stretch, mirrored; green has no spread and is left as it is.
  CHECK(img.at(99, 0)[2] == 0);
  CHECK(img.at(1, 0)[2] == 255);
  for (int x = 0; x < 100; ++x) {
    CHECK(img.at(x, 0)[1] == 80);
    CHECK(img.at(x, 0)[3] == 200);
  }
}
