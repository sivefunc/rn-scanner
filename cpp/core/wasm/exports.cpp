// C ABI of the core for the WebAssembly build, used by packages/rn-scanner/src/web/core.ts.
//
// Only plain pointers, ints and floats cross the boundary. Pointers are offsets into the module's
// linear memory; the TypeScript side allocates its buffers once with rns_malloc, grows them only
// when a larger size is needed and copies data in and out. Quads are 8 floats in the order
// TL.x, TL.y, TR.x, TR.y, BR.x, BR.y, BL.x, BL.y.
#include <emscripten/emscripten.h>

#include <cstddef>
#include <cstdint>
#include <cstdlib>

#include "rnscanner/decode.hpp"
#include "rnscanner/geometry.hpp"
#include "rnscanner/imageops.hpp"
#include "rnscanner/luma.hpp"
#include "rnscanner/preprocess.hpp"
#include "rnscanner/version.hpp"

using namespace rnscanner;

namespace {

Quad readQuad(const float* q) {
  return {{{{q[0], q[1]}, {q[2], q[3]}, {q[4], q[5]}, {q[6], q[7]}}}};
}

ImageView rgbaView(const uint8_t* rgba, int width, int height) {
  ImageView v{};
  v.format = PixelFormat::Rgba8;
  v.width = width;
  v.height = height;
  v.planes[0] = {rgba, width * 4, 4};
  return v;
}

}  // namespace

extern "C" {

/// Allocates `size` bytes of linear memory; returns 0 on failure.
EMSCRIPTEN_KEEPALIVE void* rns_malloc(size_t size) { return std::malloc(size); }

/// Frees memory returned by rns_malloc.
EMSCRIPTEN_KEEPALIVE void rns_free(void* ptr) { std::free(ptr); }

/// Version of the core, RNSCANNER_CORE_VERSION: a NUL-terminated ASCII string in static memory.
EMSCRIPTEN_KEEPALIVE const char* rns_core_version() { return RNSCANNER_CORE_VERSION; }

/// preprocess() of a `width` by `height` RGBA image (row stride `width * 4`), upright, of the
/// region cx, cy, cw, ch of it (normalized; 0, 0, 1, 1 for all of it). The InputSpec fields are
/// passed one by one, enums as their declaration index. Writes `specWidth * specHeight * 3` floats
/// to `out` and the transform as sx, sy, tx, ty to `transformOut`.
EMSCRIPTEN_KEEPALIVE void rns_preprocess_rgba(const uint8_t* rgba, int width, int height, float cx,
                                              float cy, float cw, float ch, int specWidth,
                                              int specHeight, int layout, int channels, float scale,
                                              float mean0, float mean1, float mean2, float std0,
                                              float std1, float std2, int resize, int pad,
                                              float* out, float* transformOut) {
  const InputSpec spec{specWidth,
                       specHeight,
                       static_cast<Layout>(layout),
                       static_cast<Channels>(channels),
                       scale,
                       {mean0, mean1, mean2},
                       {std0, std1, std2},
                       static_cast<Resize>(resize),
                       static_cast<uint8_t>(pad)};
  const InputTransform t =
      preprocess(rgbaView(rgba, width, height), Rotation::R0, {cx, cy, cw, ch}, spec, out);
  transformOut[0] = t.sx;
  transformOut[1] = t.sy;
  transformOut[2] = t.tx;
  transformOut[3] = t.ty;
}

/// decodeHeatmaps() with the transform sx, sy, tx, ty. Writes 13 floats to `out`: the quad (8),
/// confidence, then the 4 peaks. Returns 1 when found.
EMSCRIPTEN_KEEPALIVE int rns_decode_heatmaps(const float* data, int h, int w, float threshold,
                                             float sx, float sy, float tx, float ty, float* out) {
  const Detection d = decodeHeatmaps(data, h, w, threshold, {sx, sy, tx, ty});
  for (int i = 0; i < 4; ++i) {
    out[2 * i] = d.quad.p[i].x;
    out[2 * i + 1] = d.quad.p[i].y;
    out[9 + i] = d.peaks[i];
  }
  out[8] = d.confidence;
  return d.found ? 1 : 0;
}

/// decodeCoords() of the 8 floats at `points` with the transform sx, sy, tx, ty. `hasPresence` 0
/// means the model has no presence output (`presence` is then ignored). `order0` to `order3` are
/// the places of the model's corners as declaration indices of Corner (0 TL, 1 TR, 2 BR, 3 BL);
/// `yx` is 0 or 1. Writes 13 floats to `out` as rns_decode_heatmaps does. Returns 1 when found.
EMSCRIPTEN_KEEPALIVE int rns_decode_coords(const float* points, int hasPresence, float presence,
                                           float threshold, int order0, int order1, int order2,
                                           int order3, int yx, float sx, float sy, float tx,
                                           float ty, float* out) {
  // An index outside 0..3 becomes a value outside the enum, which decodeCoords refuses.
  const auto corner = [](int i) { return static_cast<Corner>(static_cast<uint8_t>(i)); };
  const CornerOrder order{corner(order0), corner(order1), corner(order2), corner(order3)};
  const Detection d = decodeCoords(points, hasPresence != 0 ? &presence : nullptr, threshold, order,
                                   yx != 0, {sx, sy, tx, ty});
  for (int i = 0; i < 4; ++i) {
    out[2 * i] = d.quad.p[i].x;
    out[2 * i + 1] = d.quad.p[i].y;
    out[9 + i] = d.peaks[i];
  }
  out[8] = d.confidence;
  return d.found ? 1 : 0;
}

/// measureQuad() of the quad in `quad` (8 floats) against the bounds bx, by, bw, bh. Writes
/// coverage and maxAngleDevDeg to `out`; returns touchesEdge as 0 or 1.
EMSCRIPTEN_KEEPALIVE int rns_measure_quad(const float* quad, float aspect, float edgeMargin,
                                          float bx, float by, float bw, float bh, float* out) {
  const QuadMetrics m = measureQuad(readQuad(quad), aspect, edgeMargin, {bx, by, bw, bh});
  out[0] = m.coverage;
  out[1] = m.maxAngleDevDeg;
  return m.touchesEdge ? 1 : 0;
}

/// measureLuma() of a `width` by `height` RGBA image. The image is first converted to BT.601
/// luma, the same integer weights as the Gray enhancement, because measureLuma reads a luma
/// plane (what native camera frames provide). `luma` is caller-owned scratch of `width * height`
/// bytes for that plane, so this per-frame call does not allocate. Writes brightness, glare and
/// sharpness to `out`.
EMSCRIPTEN_KEEPALIVE void rns_measure_luma(const uint8_t* rgba, int width, int height, float rx,
                                           float ry, float rw, float rh, uint8_t* luma,
                                           float* out) {
  Photometrics p{0.f, 0.f, 0.f};
  if (rgba != nullptr && luma != nullptr && width > 0 && height > 0) {
    const size_t n = static_cast<size_t>(width) * static_cast<size_t>(height);
    for (size_t i = 0; i < n; ++i) {
      const uint8_t* px = rgba + 4 * i;
      luma[i] = static_cast<uint8_t>((77 * px[0] + 150 * px[1] + 29 * px[2] + 128) >> 8);
    }
    p = measureLuma({luma, width, 1}, width, height, Rotation::R0, {rx, ry, rw, rh});
  }
  out[0] = p.brightness;
  out[1] = p.glare;
  out[2] = p.sharpness;
}

/// warpSize() of the quad in `quad` (8 floats). Writes width and height to `out`.
EMSCRIPTEN_KEEPALIVE void rns_warp_size(const float* quad, int srcWidth, int srcHeight, int* out) {
  const auto [w, h] = warpSize(readQuad(quad), srcWidth, srcHeight);
  out[0] = w;
  out[1] = h;
}

/// warpPerspective() of a `width` by `height` RGBA image into the `dstWidth` by `dstHeight` RGBA
/// buffer `dst` (row stride `dstWidth * 4`). Returns 1 on success, 0 if nothing was written.
EMSCRIPTEN_KEEPALIVE int rns_warp_perspective(const uint8_t* rgba, int width, int height,
                                              const float* quad, uint8_t* dst, int dstWidth,
                                              int dstHeight) {
  RgbaImage out{dst, dstWidth, dstHeight, dstWidth * 4};
  return warpPerspective(rgbaView(rgba, width, height), readQuad(quad), out) ? 1 : 0;
}

/// enhance() of a `width` by `height` RGBA image in place (row stride `width * 4`). `mode` is the
/// declaration index of Enhance: 0 Color, 1 Gray, 2 BlackWhite.
EMSCRIPTEN_KEEPALIVE void rns_enhance(uint8_t* rgba, int width, int height, int mode) {
  RgbaImage img{rgba, width, height, width * 4};
  enhance(img, static_cast<Enhance>(mode));
}

}  // extern "C"
