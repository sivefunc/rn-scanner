#include "rnscanner/preprocess.hpp"

#include <doctest/doctest.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

using namespace rnscanner;

namespace {

InputSpec unitSpec(int w, int h, Resize resize = Resize::Stretch, Channels ch = Channels::RGB,
                   Layout layout = Layout::NCHW) {
  return {w, h, layout, ch, 1.f / 255.f, {0.f, 0.f, 0.f}, {1.f, 1.f, 1.f}, resize, 0};
}

float maxAbsDiff(const std::vector<float>& a, const std::vector<float>& b) {
  REQUIRE(a.size() == b.size());
  float d = 0.f;
  for (size_t i = 0; i < a.size(); ++i) d = std::max(d, std::fabs(a[i] - b[i]));
  return d;
}

// Forward BT.601 full range, the inverse of what the core applies.
void rgbToYuv(float r, float g, float b, uint8_t& y, uint8_t& u, uint8_t& v) {
  auto q = [](float x) { return static_cast<uint8_t>(std::clamp(std::lround(x), 0l, 255l)); };
  y = q(0.299f * r + 0.587f * g + 0.114f * b);
  u = q(-0.168736f * r - 0.331264f * g + 0.5f * b + 128.f);
  v = q(0.5f * r - 0.418688f * g - 0.081312f * b + 128.f);
}

ImageView i420(int w, int h, const std::vector<uint8_t>& y, const std::vector<uint8_t>& u,
               const std::vector<uint8_t>& v, int yStride, int cStride) {
  return {PixelFormat::Yuv420,
          w,
          h,
          {{y.data(), yStride, 1}, {u.data(), cStride, 1}, {v.data(), cStride, 1}}};
}

}  // namespace

TEST_CASE("solid colors convert to expected RGB within 2/255") {
  struct Color {
    float r, g, b;
  };
  const Color colors[] = {{255, 0, 0}, {0, 255, 0}, {0, 0, 255}, {255, 255, 255}, {0, 0, 0}};
  for (const Color& c : colors) {
    uint8_t yy, uu, vv;
    rgbToYuv(c.r, c.g, c.b, yy, uu, vv);
    const std::vector<uint8_t> y(16 * 16, yy), u(8 * 8, uu), v(8 * 8, vv);
    const ImageView img = i420(16, 16, y, u, v, 16, 8);
    std::vector<float> out(4 * 4 * 3);
    preprocess(img, Rotation::R0, {0, 0, 1, 1}, unitSpec(4, 4), out.data());
    for (int i = 0; i < 16; ++i) {
      CHECK(std::fabs(out[i] - c.r / 255.f) <= 2.f / 255.f);
      CHECK(std::fabs(out[16 + i] - c.g / 255.f) <= 2.f / 255.f);
      CHECK(std::fabs(out[32 + i] - c.b / 255.f) <= 2.f / 255.f);
    }
  }
}

TEST_CASE("NV12, I420 and padded YUV_420_888 produce identical tensors") {
  constexpr int W = 64, H = 48, CW = W / 2, CH = H / 2;
  auto yAt = [](int x, int yy) { return static_cast<uint8_t>((x * 5 + yy * 3 + (x ^ yy)) & 255); };
  auto uAt = [](int x, int yy) { return static_cast<uint8_t>((x * 11 + yy * 7 + 40) & 255); };
  auto vAt = [](int x, int yy) { return static_cast<uint8_t>((x * 3 + yy * 13 + 200) & 255); };

  // I420: tightly packed planes.
  std::vector<uint8_t> y(W * H), u(CW * CH), v(CW * CH);
  for (int r = 0; r < H; ++r)
    for (int c = 0; c < W; ++c) y[r * W + c] = yAt(c, r);
  for (int r = 0; r < CH; ++r)
    for (int c = 0; c < CW; ++c) {
      u[r * CW + c] = uAt(c, r);
      v[r * CW + c] = vAt(c, r);
    }
  const ImageView planar = i420(W, H, y, u, v, W, CW);

  // NV12: one interleaved CbCr plane (U first), as Apple documents.
  std::vector<uint8_t> cbcr(CW * 2 * CH);
  for (int r = 0; r < CH; ++r)
    for (int c = 0; c < CW; ++c) {
      cbcr[r * CW * 2 + c * 2] = u[r * CW + c];
      cbcr[r * CW * 2 + c * 2 + 1] = v[r * CW + c];
    }
  const ImageView nv12{PixelFormat::Yuv420,
                       W,
                       H,
                       {{y.data(), W, 1}, {cbcr.data(), CW * 2, 2}, {cbcr.data() + 1, CW * 2, 2}}};

  // Padded YUV_420_888: rowStride = width + 16, padding filled with a marker value that must
  // never be read.
  constexpr int pad = 16;
  std::vector<uint8_t> yp((W + pad) * H, 0xAB), up((CW + pad) * CH, 0xAB),
      vp((CW + pad) * CH, 0xAB);
  for (int r = 0; r < H; ++r)
    for (int c = 0; c < W; ++c) yp[r * (W + pad) + c] = y[r * W + c];
  for (int r = 0; r < CH; ++r)
    for (int c = 0; c < CW; ++c) {
      up[r * (CW + pad) + c] = u[r * CW + c];
      vp[r * (CW + pad) + c] = v[r * CW + c];
    }
  const ImageView padded = i420(W, H, yp, up, vp, W + pad, CW + pad);

  // Exercise rotation, crop and letterbox too, so strides are used on every path.
  const InputSpec spec = unitSpec(40, 40, Resize::Letterbox);
  const Rect crop{0.1f, 0.05f, 0.9f, 0.95f};
  for (Rotation rot : {Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270}) {
    std::vector<float> a(40 * 40 * 3), b(a.size()), c(a.size());
    preprocess(planar, rot, crop, spec, a.data());
    preprocess(nv12, rot, crop, spec, b.data());
    preprocess(padded, rot, crop, spec, c.data());
    CHECK(maxAbsDiff(a, b) <= 1e-6f);
    CHECK(maxAbsDiff(a, c) <= 1e-6f);
  }
}

TEST_CASE("BGR is RGB with channels swapped") {
  constexpr int W = 8, H = 6;
  std::vector<uint8_t> px(W * H * 4);
  for (int i = 0; i < W * H; ++i) {
    px[i * 4] = static_cast<uint8_t>(i * 5);
    px[i * 4 + 1] = static_cast<uint8_t>(i * 3 + 50);
    px[i * 4 + 2] = static_cast<uint8_t>(255 - i * 4);
    px[i * 4 + 3] = 255;
  }
  const ImageView img{PixelFormat::Rgba8, W, H, {{px.data(), W * 4, 4}, {}, {}}};
  for (Layout layout : {Layout::NCHW, Layout::NHWC}) {
    std::vector<float> rgb(W * H * 3), bgr(rgb.size());
    preprocess(img, Rotation::R0, {0, 0, 1, 1},
               unitSpec(W, H, Resize::Stretch, Channels::RGB, layout), rgb.data());
    preprocess(img, Rotation::R0, {0, 0, 1, 1},
               unitSpec(W, H, Resize::Stretch, Channels::BGR, layout), bgr.data());
    for (int i = 0; i < W * H; ++i) {
      const int r = layout == Layout::NCHW ? i : i * 3;
      const int stride = layout == Layout::NCHW ? W * H : 1;
      CHECK(bgr[r] == rgb[r + 2 * stride]);
      CHECK(bgr[r + stride] == rgb[r + stride]);
      CHECK(bgr[r + 2 * stride] == rgb[r]);
    }
  }
  // Sanity: the source is not symmetric in R and B, so a no-op swap would be caught above.
  CHECK(px[0] != px[2]);
}

TEST_CASE("rotation moves an asymmetric marker to the expected corner") {
  // 16x12 stored image, black, with a white 4x4 block at its top-left.
  constexpr int W = 16, H = 12;
  std::vector<uint8_t> px(W * H * 4, 0);
  for (int i = 0; i < W * H; ++i) px[i * 4 + 3] = 255;
  for (int r = 0; r < 4; ++r)
    for (int c = 0; c < 4; ++c)
      for (int k = 0; k < 3; ++k) px[(r * W + c) * 4 + k] = 255;
  const ImageView img{PixelFormat::Rgba8, W, H, {{px.data(), W * 4, 4}, {}, {}}};

  constexpr int S = 8;
  struct Case {
    Rotation rot;
    int cornerU, cornerV;  // the corner pixel expected to be white
  };
  const Case cases[] = {{Rotation::R0, 0, 0},
                        {Rotation::R90, S - 1, 0},
                        {Rotation::R180, S - 1, S - 1},
                        {Rotation::R270, 0, S - 1}};
  for (const Case& cs : cases) {
    std::vector<float> out(S * S * 3);
    preprocess(img, cs.rot, {0, 0, 1, 1}, unitSpec(S, S), out.data());
    const int corners[4][2] = {{0, 0}, {S - 1, 0}, {S - 1, S - 1}, {0, S - 1}};
    for (const auto& corner : corners) {
      const float red = out[corner[1] * S + corner[0]];
      const bool expected = corner[0] == cs.cornerU && corner[1] == cs.cornerV;
      CHECK(red == doctest::Approx(expected ? 1.f : 0.f));
    }
  }
}

TEST_CASE("InputTransform round-trips") {
  struct Case {
    Rotation rot;
    int w, h;  // stored size
  };
  // 1000x500 upright after R0, 500x1000 stored -> 1000x500 upright after R90.
  const Case cases[] = {{Rotation::R0, 1000, 500}, {Rotation::R90, 500, 1000}};
  const Rect crop{0.25f, 0.1f, 0.5f, 0.8f};  // 500x400 px in the upright image
  for (const Case& cs : cases) {
    std::vector<uint8_t> px(static_cast<size_t>(cs.w) * cs.h * 4, 0);
    const ImageView img{PixelFormat::Rgba8, cs.w, cs.h, {{px.data(), cs.w * 4, 4}, {}, {}}};
    std::vector<float> out(224 * 224 * 3);

    // Letterbox: scale 224/500, the crop fills the width and 0.8 of the height, centered.
    const InputTransform t =
        preprocess(img, cs.rot, crop, unitSpec(224, 224, Resize::Letterbox), out.data());
    // Source point (0.3, 0.2) is at crop-relative (0.1, 0.125) -> model (0.1, 0.1 + 0.8 * 0.125).
    const Point back = t.toSource({0.1f, 0.2f});
    CHECK(back.x == doctest::Approx(0.3f).epsilon(1e-5));
    CHECK(back.y == doctest::Approx(0.2f).epsilon(1e-5));
    // The crop corners map to the model corners of the covered area.
    const Point tl = t.toSource({0.f, 0.1f});
    const Point br = t.toSource({1.f, 0.9f});
    CHECK(tl.x == doctest::Approx(crop.x).epsilon(1e-5));
    CHECK(tl.y == doctest::Approx(crop.y).epsilon(1e-5));
    CHECK(br.x == doctest::Approx(crop.x + crop.w).epsilon(1e-5));
    CHECK(br.y == doctest::Approx(crop.y + crop.h).epsilon(1e-5));
  }
}

TEST_CASE("InputTransform agrees with the sampled pixels") {
  // A horizontal ramp (R = column) makes the output value reveal which source x was sampled.
  constexpr int W = 256, H = 64;
  std::vector<uint8_t> px(W * H * 4, 255);
  for (int r = 0; r < H; ++r)
    for (int c = 0; c < W; ++c) px[(r * W + c) * 4] = static_cast<uint8_t>(c);
  const ImageView img{PixelFormat::Rgba8, W, H, {{px.data(), W * 4, 4}, {}, {}}};

  constexpr int S = 32;
  std::vector<float> out(S * S * 3);
  const Rect crop{0.25f, 0.f, 0.5f, 1.f};  // 128x64 px: letterboxed into 32x32 as 32x16
  const InputTransform t =
      preprocess(img, Rotation::R0, crop, unitSpec(S, S, Resize::Letterbox), out.data());
  const int row = S / 2;
  for (int u = 0; u < S; ++u) {
    const Point src = t.toSource({(static_cast<float>(u) + 0.5f) / S, 0.5f});
    const float expected = (src.x * W - 0.5f) / 255.f;  // ramp value at that source x
    CHECK(out[row * S + u] == doctest::Approx(expected).epsilon(1e-4));
  }
  // The border rows are padding (0 here), the content rows are not.
  CHECK(out[0] == 0.f);
  CHECK(out[row * S + 1] > 0.f);
}
