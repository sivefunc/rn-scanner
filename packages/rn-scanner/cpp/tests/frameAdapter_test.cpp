// Host tests of planesToImageView: frames laid out the way VisionCamera 5 reports them on
// Android and iOS must give the core the same image as a tightly packed I420 reference, and each
// orientation must turn the frame upright.
#include "frameAdapter.hpp"

#include <doctest/doctest.h>

#include <cmath>
#include <cstdint>
#include <rnscanner/preprocess.hpp>
#include <vector>

using namespace rnscanner;

namespace {

uint8_t yAt(int x, int y) { return static_cast<uint8_t>((x * 5 + y * 3 + (x ^ y)) & 255); }
uint8_t uAt(int x, int y) { return static_cast<uint8_t>((x * 11 + y * 7 + 40) & 255); }
uint8_t vAt(int x, int y) { return static_cast<uint8_t>((x * 3 + y * 13 + 200) & 255); }

// Bytes VisionCamera never asks us to read: padding at row ends.
constexpr uint8_t kPadding = 0xAB;

InputSpec unitSpec(int w, int h) {
  return {w, h, Layout::NCHW, Channels::RGB, 1.f / 255.f, {0, 0, 0}, {1, 1, 1}, Resize::Stretch, 0};
}

// The core's tensor of the whole of `img` turned by `rot`, one output pixel per upright pixel, so
// every luma and chroma sample is read, the last column and row of odd sizes included.
std::vector<float> tensorOf(const ImageView& img, Rotation rot) {
  const bool sideways = rot == Rotation::R90 || rot == Rotation::R270;
  const int w = sideways ? img.height : img.width, h = sideways ? img.width : img.height;
  std::vector<float> out(static_cast<size_t>(w) * h * 3);
  preprocess(img, rot, {0.f, 0.f, 1.f, 1.f}, unitSpec(w, h), out.data());
  return out;
}

// The reference: tightly packed I420 planes and the tensor the core makes of them.
struct Reference {
  int w, h, cw, ch;
  std::vector<uint8_t> y, u, v;

  Reference(int width, int height)
      : w(width), h(height), cw((width + 1) / 2), ch((height + 1) / 2) {
    y.resize(static_cast<size_t>(w) * h);
    u.resize(static_cast<size_t>(cw) * ch);
    v.resize(u.size());
    for (int r = 0; r < h; ++r)
      for (int c = 0; c < w; ++c) y[r * w + c] = yAt(c, r);
    for (int r = 0; r < ch; ++r)
      for (int c = 0; c < cw; ++c) {
        u[r * cw + c] = uAt(c, r);
        v[r * cw + c] = vAt(c, r);
      }
  }

  std::vector<float> tensor(Rotation rot) const {
    const ImageView img{
        PixelFormat::Yuv420, w, h, {{y.data(), w, 1}, {u.data(), cw, 1}, {v.data(), cw, 1}}};
    return tensorOf(img, rot);
  }
};

float maxAbsDiff(const std::vector<float>& a, const std::vector<float>& b) {
  REQUIRE(a.size() == b.size());
  float d = 0.f;
  for (size_t i = 0; i < a.size(); ++i) d = std::fmax(d, std::fabs(a[i] - b[i]));
  return d;
}

// Android YUV_420_888 with interleaved chroma (pixelStride 2), as CameraX hands out NV21-backed
// images: one buffer of V U V U ... rows, the V plane starting at byte 0 and the U plane at byte
// 1, both ending at their last sample (short of a full row). Every row is padded.
struct AndroidInterleaved {
  std::vector<uint8_t> y, vu;
  CameraPlane planes[3];

  explicit AndroidInterleaved(const Reference& ref, int pad = 16) {
    const int yStride = ref.w + pad, cStride = ref.cw * 2 + pad;
    y.assign(static_cast<size_t>(yStride) * (ref.h - 1) + ref.w, kPadding);
    vu.assign(static_cast<size_t>(cStride) * (ref.ch - 1) + ref.cw * 2, kPadding);
    for (int r = 0; r < ref.h; ++r)
      for (int c = 0; c < ref.w; ++c) y[r * yStride + c] = ref.y[r * ref.w + c];
    for (int r = 0; r < ref.ch; ++r)
      for (int c = 0; c < ref.cw; ++c) {
        vu[r * cStride + c * 2] = ref.v[r * ref.cw + c];
        vu[r * cStride + c * 2 + 1] = ref.u[r * ref.cw + c];
      }
    // VisionCamera's FramePlane: width = rowStride / pixelStride, bytesPerRow = rowStride,
    // the buffer = the plane's ByteBuffer.
    const size_t chromaSize = vu.size() - 1;
    planes[0] = {y.data(), y.size(), static_cast<double>(yStride), static_cast<double>(yStride)};
    planes[1] = {vu.data() + 1, chromaSize, cStride / 2.0, static_cast<double>(cStride)};
    planes[2] = {vu.data(), chromaSize, cStride / 2.0, static_cast<double>(cStride)};
  }
};

// Android YUV_420_888 with planar chroma (pixelStride 1) and padded rows.
struct AndroidPlanar {
  std::vector<uint8_t> y, u, v;
  CameraPlane planes[3];

  explicit AndroidPlanar(const Reference& ref, int pad = 8) {
    const int yStride = ref.w + pad, cStride = ref.cw + pad;
    y.assign(static_cast<size_t>(yStride) * ref.h, kPadding);
    u.assign(static_cast<size_t>(cStride) * ref.ch, kPadding);
    v.assign(u.size(), kPadding);
    for (int r = 0; r < ref.h; ++r)
      for (int c = 0; c < ref.w; ++c) y[r * yStride + c] = ref.y[r * ref.w + c];
    for (int r = 0; r < ref.ch; ++r)
      for (int c = 0; c < ref.cw; ++c) {
        u[r * cStride + c] = ref.u[r * ref.cw + c];
        v[r * cStride + c] = ref.v[r * ref.cw + c];
      }
    planes[0] = {y.data(), y.size(), static_cast<double>(yStride), static_cast<double>(yStride)};
    planes[1] = {u.data(), u.size(), static_cast<double>(cStride), static_cast<double>(cStride)};
    planes[2] = {v.data(), v.size(), static_cast<double>(cStride), static_cast<double>(cStride)};
  }
};

// iOS NV12 (kCVPixelFormatType_420YpCbCr8BiPlanar*): a Y plane and one CbCr plane, rows padded
// to 64 bytes; plane widths are the real widths (CVPixelBufferGetWidthOfPlane).
struct IosNv12 {
  std::vector<uint8_t> y, cbcr;
  CameraPlane planes[2];

  explicit IosNv12(const Reference& ref) {
    auto align64 = [](int n) { return (n + 63) / 64 * 64; };
    const int yStride = align64(ref.w), cStride = align64(ref.cw * 2);
    y.assign(static_cast<size_t>(yStride) * ref.h, kPadding);
    cbcr.assign(static_cast<size_t>(cStride) * ref.ch, kPadding);
    for (int r = 0; r < ref.h; ++r)
      for (int c = 0; c < ref.w; ++c) y[r * yStride + c] = ref.y[r * ref.w + c];
    for (int r = 0; r < ref.ch; ++r)
      for (int c = 0; c < ref.cw; ++c) {
        cbcr[r * cStride + c * 2] = ref.u[r * ref.cw + c];
        cbcr[r * cStride + c * 2 + 1] = ref.v[r * ref.cw + c];
      }
    planes[0] = {y.data(), y.size(), static_cast<double>(ref.w), static_cast<double>(yStride)};
    planes[1] = {cbcr.data(), cbcr.size(), static_cast<double>(ref.cw),
                 static_cast<double>(cStride)};
  }
};

}  // namespace

TEST_CASE("Android and iOS plane layouts give the same tensor as packed I420") {
  // Even and odd sizes: odd ones have a chroma column and row covering one luma column/row.
  // 72 wide: its NV12 chroma rows, 72 bytes, are padded to 128.
  for (auto [w, h] : {std::pair{64, 48}, std::pair{63, 47}, std::pair{72, 48}}) {
    CAPTURE(w);
    const Reference ref(w, h);
    const AndroidInterleaved interleaved(ref);
    const AndroidPlanar planar(ref);
    const IosNv12 nv12(ref);
    for (Rotation rot : {Rotation::R0, Rotation::R90, Rotation::R180, Rotation::R270}) {
      const std::vector<float> expected = ref.tensor(rot);
      PlaneCopies copies;
      AdaptedFrame f{};
      REQUIRE(planesToImageView(interleaved.planes, 3, w, h, CameraOrientation::Up, copies, f));
      CHECK(f.image.planes[1].pixelStride == 2);
      CHECK(maxAbsDiff(tensorOf(f.image, rot), expected) <= 1e-6f);
      REQUIRE(planesToImageView(planar.planes, 3, w, h, CameraOrientation::Up, copies, f));
      CHECK(f.image.planes[1].pixelStride == 1);
      CHECK(maxAbsDiff(tensorOf(f.image, rot), expected) <= 1e-6f);
      REQUIRE(planesToImageView(nv12.planes, 2, w, h, CameraOrientation::Up, copies, f));
      CHECK(maxAbsDiff(tensorOf(f.image, rot), expected) <= 1e-6f);
    }
  }
}

TEST_CASE("orientation maps to the rotation that makes the frame upright") {
  CHECK(rotationFor(CameraOrientation::Up) == Rotation::R0);
  CHECK(rotationFor(CameraOrientation::Left) == Rotation::R90);
  CHECK(rotationFor(CameraOrientation::Down) == Rotation::R180);
  CHECK(rotationFor(CameraOrientation::Right) == Rotation::R270);

  // An upright 48x32 gray scene, dark, with a bright block in its top-left quarter: the only
  // asymmetric feature, so it lands in a different corner for each wrong rotation.
  constexpr int UW = 48, UH = 32;
  auto bright = [](int u, int v) { return u < UW / 4 && v < UH / 4; };

  struct Case {
    CameraOrientation orient;
    int sw, sh;
    // Where the upright pixel (u, v) is stored in a frame with this orientation.
    int (*sx)(int u, int v);
    int (*sy)(int u, int v);
  };
  const Case cases[] = {
      {CameraOrientation::Up, UW, UH, [](int u, int) { return u; }, [](int, int v) { return v; }},
      // Content turned 90 degrees left: its top-left corner is stored at the bottom left.
      {CameraOrientation::Left, UH, UW, [](int, int v) { return v; },
       [](int u, int) { return UW - 1 - u; }},
      // Turned 90 degrees right: the top-left corner is stored at the top right.
      {CameraOrientation::Right, UH, UW, [](int, int v) { return UH - 1 - v; },
       [](int u, int) { return u; }},
      {CameraOrientation::Down, UW, UH, [](int u, int) { return UW - 1 - u; },
       [](int, int v) { return UH - 1 - v; }},
  };
  for (const Case& c : cases) {
    CAPTURE(static_cast<int>(c.orient));
    std::vector<uint8_t> y(static_cast<size_t>(c.sw) * c.sh, 16);
    for (int v = 0; v < UH; ++v)
      for (int u = 0; u < UW; ++u)
        if (bright(u, v)) y[c.sy(u, v) * c.sw + c.sx(u, v)] = 235;
    const std::vector<uint8_t> chroma(static_cast<size_t>(c.sw / 2) * (c.sh / 2), 128);
    const CameraPlane planes[3] = {
        {y.data(), y.size(), static_cast<double>(c.sw), static_cast<double>(c.sw)},
        {chroma.data(), chroma.size(), c.sw / 2.0, c.sw / 2.0},
        {chroma.data(), chroma.size(), c.sw / 2.0, c.sw / 2.0}};

    PlaneCopies copies;
    AdaptedFrame f{};
    REQUIRE(planesToImageView(planes, 3, c.sw, c.sh, c.orient, copies, f));
    std::vector<float> out(16 * 16 * 3);
    preprocess(f.image, f.rotation, {0, 0, 1, 1}, unitSpec(16, 16), out.data());
    // Channel R of a 16x16 upright input: the block covers its top-left 4x4. Sample inside each
    // corner, away from the block's blurred border.
    auto at = [&](int x, int yy) { return out[yy * 16 + x]; };
    CHECK(at(1, 1) > 0.8f);
    CHECK(at(14, 1) < 0.2f);
    CHECK(at(14, 14) < 0.2f);
    CHECK(at(1, 14) < 0.2f);
  }
}

TEST_CASE("plane copies reuse their buffers") {
  const Reference big(64, 48), small(32, 24);
  const AndroidInterleaved a(big), b(small);
  PlaneCopies copies;
  AdaptedFrame f{};
  REQUIRE(planesToImageView(a.planes, 3, 64, 48, CameraOrientation::Up, copies, f));
  const uint8_t* first[3] = {copies.bytes[0].data(), copies.bytes[1].data(),
                             copies.bytes[2].data()};
  // Same size again, then a smaller frame: no new allocation, so the buffers stay in place.
  REQUIRE(planesToImageView(a.planes, 3, 64, 48, CameraOrientation::Up, copies, f));
  REQUIRE(planesToImageView(b.planes, 3, 32, 24, CameraOrientation::Up, copies, f));
  for (int i = 0; i < 3; ++i) CHECK(copies.bytes[i].data() == first[i]);
  CHECK(maxAbsDiff(tensorOf(f.image, Rotation::R0), small.tensor(Rotation::R0)) <= 1e-6f);
}

TEST_CASE("unusable frames are refused") {
  const Reference ref(64, 48);
  PlaneCopies copies;
  AdaptedFrame f{};

  AndroidInterleaved frame(ref);
  CHECK_FALSE(planesToImageView(frame.planes, 1, 64, 48, CameraOrientation::Up, copies, f));
  CHECK_FALSE(planesToImageView(frame.planes, 3, 0, 48, CameraOrientation::Up, copies, f));
  // A frame size larger than the planes hold.
  CHECK_FALSE(planesToImageView(frame.planes, 3, 64, 50, CameraOrientation::Up, copies, f));

  AndroidInterleaved shortY(ref);
  shortY.planes[0].size -= 1;
  CHECK_FALSE(planesToImageView(shortY.planes, 3, 64, 48, CameraOrientation::Up, copies, f));

  AndroidInterleaved noData(ref);
  noData.planes[2].data = nullptr;
  CHECK_FALSE(planesToImageView(noData.planes, 3, 64, 48, CameraOrientation::Up, copies, f));

  AndroidInterleaved noStride(ref);
  noStride.planes[1].bytesPerRow = 0;
  CHECK_FALSE(planesToImageView(noStride.planes, 3, 64, 48, CameraOrientation::Up, copies, f));

  IosNv12 nv12(ref);
  nv12.planes[1].size -= 1;
  CHECK_FALSE(planesToImageView(nv12.planes, 2, 64, 48, CameraOrientation::Up, copies, f));
}
