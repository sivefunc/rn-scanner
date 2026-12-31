// macOS host tests of the Apple Vision runner (ios/visionRunner.mm) with the real Vision framework:
// the quad of a still image must match what Vision is known to answer, a crop must not move it,
// and a camera frame stored in each of the four orientations must give the quad of the upright
// image. The iOS simulator cannot check this: its Vision returns the same wrong outline for every
// image. Built only on Apple platforms (CMakeLists.txt).
#include "visionRunner.hpp"

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <rnscanner/geometry.hpp>
#include <string>
#include <utility>
#include <vector>

using namespace rnscanner;

namespace {

// An upright RGBA image decoded with ImageIO.
struct Rgba {
  int w = 0, h = 0;
  std::vector<uint8_t> px;
  ImageView view() const { return {PixelFormat::Rgba8, w, h, {{px.data(), 4 * w, 4}, {}, {}}}; }
};

Rgba load(const std::string& relative) {
  Rgba img;
  const std::string path = std::string(RNSCANNER_REPO_DIR) + "/" + relative;
  NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path.c_str()]];
  CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, nullptr);
  REQUIRE(src != nullptr);
  CGImageRef cg = CGImageSourceCreateImageAtIndex(src, 0, nullptr);
  CFRelease(src);
  REQUIRE(cg != nullptr);
  img.w = static_cast<int>(CGImageGetWidth(cg));
  img.h = static_cast<int>(CGImageGetHeight(cg));
  img.px.assign(static_cast<size_t>(img.w) * img.h * 4, 0);
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx =
      CGBitmapContextCreate(img.px.data(), img.w, img.h, 8, 4 * img.w, space,
                            static_cast<CGBitmapInfo>(kCGBitmapByteOrderDefault) |
                                static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast));
  CGContextDrawImage(ctx, CGRectMake(0, 0, img.w, img.h), cg);
  CGContextRelease(ctx);
  CGColorSpaceRelease(space);
  CGImageRelease(cg);
  return img;
}

// The upright pixel that lands on stored pixel (xs, ys) once the stored image is turned clockwise
// by `r` (types.hpp: the clockwise rotation that makes the stored image upright). For R90 the
// stored image's top-left pixel becomes the upright image's top-right one.
void uprightOf(Rotation r, int W, int H, int xs, int ys, int& u, int& v) {
  switch (r) {
    case Rotation::R0:
      u = xs, v = ys;
      return;
    case Rotation::R90:
      u = W - 1 - ys, v = xs;
      return;
    case Rotation::R180:
      u = W - 1 - xs, v = H - 1 - ys;
      return;
    case Rotation::R270:
      u = ys, v = H - 1 - xs;
      return;
  }
}

// A camera frame as planesToImageView leaves it: the upright image turned to its stored
// orientation and converted to BT.601 full-range YUV 4:2:0, with interleaved chroma (NV12, as on
// iOS) or planar chroma (I420).
struct Frame {
  int w = 0, h = 0;
  std::vector<uint8_t> y, u, v, uv;
  ImageView view;
};

Frame storedFrame(const Rgba& up, Rotation r, bool nv12) {
  Frame f;
  const bool sideways = r == Rotation::R90 || r == Rotation::R270;
  f.w = sideways ? up.h : up.w;
  f.h = sideways ? up.w : up.h;
  const int cw = (f.w + 1) / 2, ch = (f.h + 1) / 2;
  f.y.resize(static_cast<size_t>(f.w) * f.h);
  f.u.resize(static_cast<size_t>(cw) * ch);
  f.v.resize(f.u.size());
  const auto at = [&](int xs, int ys) {
    int u = 0, v = 0;
    uprightOf(r, up.w, up.h, xs, ys, u, v);
    return &up.px[(static_cast<size_t>(v) * up.w + u) * 4];
  };
  for (int ys = 0; ys < f.h; ++ys) {
    for (int xs = 0; xs < f.w; ++xs) {
      const uint8_t* p = at(xs, ys);
      f.y[static_cast<size_t>(ys) * f.w + xs] =
          static_cast<uint8_t>(std::lround(0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]));
    }
  }
  for (int r2 = 0; r2 < ch; ++r2) {
    for (int c = 0; c < cw; ++c) {
      const uint8_t* p = at(2 * c, 2 * r2);
      const double cb = 128 - 0.168736 * p[0] - 0.331264 * p[1] + 0.5 * p[2];
      const double cr = 128 + 0.5 * p[0] - 0.418688 * p[1] - 0.081312 * p[2];
      f.u[static_cast<size_t>(r2) * cw + c] = static_cast<uint8_t>(std::lround(cb));
      f.v[static_cast<size_t>(r2) * cw + c] = static_cast<uint8_t>(std::lround(cr));
    }
  }
  f.view = {PixelFormat::Yuv420, f.w, f.h, {{f.y.data(), f.w, 1}, {}, {}}};
  if (nv12) {
    f.uv.resize(f.u.size() * 2);
    for (size_t i = 0; i < f.u.size(); ++i) f.uv[2 * i] = f.u[i], f.uv[2 * i + 1] = f.v[i];
    f.view.planes[1] = {f.uv.data(), 2 * cw, 2};
    f.view.planes[2] = {f.uv.data() + 1, 2 * cw, 2};
  } else {
    f.view.planes[1] = {f.u.data(), cw, 1};
    f.view.planes[2] = {f.v.data(), cw, 1};
  }
  return f;
}

// Largest distance between corresponding corners of two quads, normalized units.
float maxGap(const Quad& a, const Quad& b) {
  float m = 0;
  for (size_t i = 0; i < 4; ++i) {
    m = std::max(m, std::hypot(a.p[i].x - b.p[i].x, a.p[i].y - b.p[i].y));
  }
  return m;
}

// Qualified: macOS headers also declare a `Rect`.
constexpr rnscanner::Rect kWhole{0.f, 0.f, 1.f, 1.f};

}  // namespace

TEST_CASE("Vision on a still image: the tilted page, upright, TL first, clockwise") {
  const Rgba img = load("apps/example/assets/replay/page-tilted.png");
  VisionAnswer a;
  REQUIRE_FALSE(visionDetectStill(img.view(), kWhole, a));
  REQUIRE(a.any);
  CHECK(a.confidence > 0.9f);
  // The answer seen on macOS 26 (and drawn on the page by hand: its short top edge near y 0.19),
  // within Vision's mask step (about 1/144 of the width, 1/256 of the height).
  const Quad want{
      {{{0.2569f, 0.1875f}, {0.7222f, 0.1992f}, {0.8472f, 0.8008f}, {0.1458f, 0.7930f}}}};
  CHECK(maxGap(a.quad, want) < 0.02f);
  CHECK(isValidQuad(a.quad));
}

TEST_CASE("Vision on a crop of a still image places the quad in the whole image") {
  const Rgba img = load("apps/example/assets/replay/page-tilted.png");
  VisionAnswer whole, cropped;
  REQUIRE_FALSE(visionDetectStill(img.view(), kWhole, whole));
  REQUIRE_FALSE(visionDetectStill(img.view(), rnscanner::Rect{0.05f, 0.1f, 0.9f, 0.8f}, cropped));
  REQUIRE(cropped.any);
  CHECK(maxGap(whole.quad, cropped.quad) < 0.02f);
}

TEST_CASE("Vision on camera frames: each stored orientation gives the upright quad") {
  for (const char* file : {"apps/example/assets/replay/page-tilted.png",
                           "apps/example/assets/replay/page-rotated.png"}) {
    CAPTURE(file);
    const Rgba img = load(file);
    VisionAnswer still;
    REQUIRE_FALSE(visionDetectStill(img.view(), kWhole, still));
    REQUIRE(still.any);

    VisionFrameDetector frames;
    for (const auto& [r, nv12] :
         {std::pair{Rotation::R0, true}, std::pair{Rotation::R90, true},
          std::pair{Rotation::R180, false}, std::pair{Rotation::R270, true}}) {
      CAPTURE(static_cast<int>(r));
      const Frame f = storedFrame(img, r, nv12);
      VisionAnswer a;
      double copyMs = -1, visionMs = -1;
      REQUIRE_FALSE(frames.detect(f.view, r, a, copyMs, visionMs));
      REQUIRE(a.any);
      CHECK(a.confidence > 0.9f);
      CHECK(copyMs >= 0);
      CHECK(visionMs > 0);
      // Same corners, in the same order, as on the upright still image: YUV and the turn only
      // move them by Vision's mask step.
      CHECK(maxGap(a.quad, still.quad) < 0.02f);
      CHECK(isValidQuad(a.quad));
    }
  }
}

TEST_CASE("Vision refuses a frame that is not YUV and a still image that is not RGBA") {
  const Rgba img = load("apps/example/assets/replay/page-straight.png");
  VisionFrameDetector frames;
  VisionAnswer a;
  double copyMs = 0, visionMs = 0;
  // By message: without a format check, a later step fails with another one.
  CHECK(frames.detect(img.view(), Rotation::R0, a, copyMs, visionMs).value_or("") ==
        "Apple Vision: camera frames must be YUV 4:2:0");
  const Frame f = storedFrame(img, Rotation::R0, true);
  CHECK(visionDetectStill(f.view, kWhole, a).value_or("") ==
        "Apple Vision: only RGBA and BGRA images are read");
}
