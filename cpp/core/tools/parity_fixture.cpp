// Writes the host-build reference for the WebAssembly parity test
// (packages/rn-scanner/src/web/core.test.ts): preprocess() of a fixed RGBA gradient under a few
// input specs, computed by the native build of the core.
//
// Regenerate after a change to preprocess (from the repository root):
//
//   bun run cpp:test
//   ./build/rnscanner_parity_fixture packages/rn-scanner/src/web/fixtures
//   bun fmt packages/rn-scanner/src/web/fixtures
//
// Output: preprocess-parity.json (image size, specs, transforms) and one little-endian float32
// tensor file per case. The gradient formula is repeated in core.test.ts; keep the two in sync.
#include <array>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

#include "rnscanner/preprocess.hpp"

using namespace rnscanner;

namespace {

// Odd sizes so the resize weights are fractional.
constexpr int kWidth = 37;
constexpr int kHeight = 29;

std::vector<uint8_t> gradient() {
  std::vector<uint8_t> px(static_cast<size_t>(kWidth) * kHeight * 4);
  for (int y = 0; y < kHeight; ++y) {
    for (int x = 0; x < kWidth; ++x) {
      uint8_t* p = &px[(static_cast<size_t>(y) * kWidth + x) * 4];
      p[0] = static_cast<uint8_t>(x * 255 / (kWidth - 1));
      p[1] = static_cast<uint8_t>(y * 255 / (kHeight - 1));
      p[2] = static_cast<uint8_t>((x * 7 + y * 13) % 256);
      p[3] = 255;
    }
  }
  return px;
}

struct Case {
  const char* name;
  InputSpec spec;
};

const char* layoutName(Layout l) { return l == Layout::NCHW ? "NCHW" : "NHWC"; }
const char* channelsName(Channels c) { return c == Channels::RGB ? "RGB" : "BGR"; }
const char* resizeName(Resize r) { return r == Resize::Stretch ? "stretch" : "letterbox"; }

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::fprintf(stderr, "usage: %s <output directory>\n", argv[0]);
    return 2;
  }
  const std::string dir = argv[1];

  const std::array<Case, 2> cases{{
      // The DocAligner input: stretch, BGR, NCHW, 0..1.
      {"stretch-bgr-nchw",
       {16,
        16,
        Layout::NCHW,
        Channels::BGR,
        1.f / 255.f,
        {0, 0, 0},
        {1, 1, 1},
        Resize::Stretch,
        0}},
      // Letterbox with ImageNet normalization and a grey border.
      {"letterbox-rgb-nhwc",
       {20,
        12,
        Layout::NHWC,
        Channels::RGB,
        1.f / 255.f,
        {0.485f, 0.456f, 0.406f},
        {0.229f, 0.224f, 0.225f},
        Resize::Letterbox,
        114}},
  }};

  const std::vector<uint8_t> px = gradient();
  ImageView src{};
  src.format = PixelFormat::Rgba8;
  src.width = kWidth;
  src.height = kHeight;
  src.planes[0] = {px.data(), kWidth * 4, 4};

  FILE* json = std::fopen((dir + "/preprocess-parity.json").c_str(), "w");
  if (json == nullptr) {
    std::perror("preprocess-parity.json");
    return 1;
  }
  std::fprintf(json, "{\"width\": %d, \"height\": %d, \"cases\": [", kWidth, kHeight);
  for (size_t i = 0; i < cases.size(); ++i) {
    const Case& c = cases[i];
    const InputSpec& s = c.spec;
    std::vector<float> out(static_cast<size_t>(s.width) * s.height * 3);
    const InputTransform t = preprocess(src, Rotation::R0, {0, 0, 1, 1}, s, out.data());

    const std::string tensorFile = std::string(c.name) + ".f32";
    FILE* bin = std::fopen((dir + "/" + tensorFile).c_str(), "wb");
    if (bin == nullptr) {
      std::perror(tensorFile.c_str());
      return 1;
    }
    const bool written = std::fwrite(out.data(), sizeof(float), out.size(), bin) == out.size();
    // fclose flushes the buffer, so a full disk can show up only here.
    if (std::fclose(bin) != 0 || !written) {
      std::perror(tensorFile.c_str());
      return 1;
    }

    std::fprintf(json,
                 "%s{\"name\": \"%s\", \"tensor\": \"%s\", \"spec\": {\"width\": %d, \"height\": "
                 "%d, \"layout\": \"%s\", \"channels\": \"%s\", \"scale\": %.9g, \"mean\": [%.9g, "
                 "%.9g, %.9g], \"std\": [%.9g, %.9g, %.9g], \"resize\": \"%s\", \"pad\": %d}, "
                 "\"transform\": {\"sx\": %.9g, \"sy\": %.9g, \"tx\": %.9g, \"ty\": %.9g}}",
                 i == 0 ? "" : ", ", c.name, tensorFile.c_str(), s.width, s.height,
                 layoutName(s.layout), channelsName(s.channels), s.scale, s.mean[0], s.mean[1],
                 s.mean[2], s.std[0], s.std[1], s.std[2], resizeName(s.resize), s.pad, t.sx, t.sy,
                 t.tx, t.ty);
  }
  std::fprintf(json, "]}\n");
  // A failed fprintf sets the stream's error flag; fclose flushes, so a full disk can show up only
  // there.
  const bool jsonFailed = std::ferror(json) != 0;
  if (std::fclose(json) != 0 || jsonFailed) {
    std::perror("preprocess-parity.json");
    return 1;
  }
  return 0;
}
