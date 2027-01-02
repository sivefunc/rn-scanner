// C ABI of the core for the WebAssembly build, used by
// packages/react-native-scanner/src/web/core.ts.
//
// Only plain pointers, ints and floats cross the boundary. Pointers are offsets into the module's
// linear memory; the TypeScript side allocates its buffers once with rns_malloc, grows them only
// when a larger size is needed and copies data in and out. Quads are 8 floats in the order
// TL.x, TL.y, TR.x, TR.y, BR.x, BR.y, BL.x, BL.y.
#include <emscripten/emscripten.h>

#include <algorithm>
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

ImageView yuvView(const uint8_t* y, int yStride, const uint8_t* u, const uint8_t* v, int uvStride,
                  int uvStep, int width, int height) {
  ImageView view{};
  view.format = PixelFormat::Yuv420;
  view.width = width;
  view.height = height;
  view.planes[0] = {y, yStride, 1};
  view.planes[1] = {u, uvStride, uvStep};
  view.planes[2] = {v, uvStride, uvStep};
  return view;
}

// Shrinks one plane to `dstWidth` by `dstHeight` packed bytes, each the bilinear mix of the 4
// samples around its center, as a canvas shrinks an image. `row` is scratch for one row of `src`,
// `width * pixelStride` bytes at most: the two rows around a center are mixed into it first, which
// the compiler does 16 bytes at a time. Positions are 16.16 fixed point, so a side has at most
// 32767 pixels.
void shrinkPlane(const Plane& src, int width, int height, uint8_t* row, uint8_t* dst, int dstWidth,
                 int dstHeight) {
  const int stepX = static_cast<int>((static_cast<int64_t>(width) << 16) / dstWidth);
  const int stepY = static_cast<int>((static_cast<int64_t>(height) << 16) / dstHeight);
  const int step = src.pixelStride;
  // Up to the last sample, not its step: after the last Cr of an interleaved plane comes no Cb.
  const int rowBytes = (width - 1) * step + 1;
  for (int v = 0; v < dstHeight; ++v) {
    const int y = std::clamp(v * stepY + stepY / 2 - 32768, 0, (height - 1) << 16);
    const int line = y >> 16;
    const uint8_t* top = src.data + static_cast<ptrdiff_t>(line) * src.rowStride;
    const uint8_t* bottom = line + 1 < height ? top + src.rowStride : top;
    const int fy = (y & 0xffff) >> 8;
    for (int i = 0; i < rowBytes; ++i) {
      row[i] = static_cast<uint8_t>((top[i] * (256 - fy) + bottom[i] * fy + 128) >> 8);
    }
    // The last column has no neighbour: it repeats, and so do the centers past it.
    int x = std::max(stepX / 2 - 32768, 0);
    for (int u = 0; u < dstWidth; ++u, x += stepX) {
      const int left = std::min(x >> 16, width - 1);
      const int right = std::min(left + 1, width - 1);
      const int fx = (x & 0xffff) >> 8;
      *dst++ =
          static_cast<uint8_t>((row[left * step] * (256 - fx) + row[right * step] * fx + 128) >> 8);
    }
  }
}

// Turns `count` codes of video range into full range: `from` becomes `to`, and a step of one
// becomes one of `gain` / 256. What a camera puts outside of video range is clamped, as on a
// canvas.
void expandVideoRange(uint8_t* codes, int count, int from, int to, int gain) {
  for (int i = 0; i < count; ++i) {
    codes[i] =
        static_cast<uint8_t>(std::clamp(to + (((codes[i] - from) * gain + 128) >> 8), 0, 255));
  }
}

void writeTransform(const InputTransform& t, float* out) {
  out[0] = t.sx;
  out[1] = t.sy;
  out[2] = t.tx;
  out[3] = t.ty;
}

// Writes 13 floats to `out` (the quad, the confidence, the 4 peaks), the layout src/web/core.ts
// reads, and returns 1 when found.
int writeDetection(const Detection& d, float* out) {
  for (int i = 0; i < 4; ++i) {
    out[2 * i] = d.quad.p[i].x;
    out[2 * i + 1] = d.quad.p[i].y;
    out[9 + i] = d.peaks[i];
  }
  out[8] = d.confidence;
  return d.found ? 1 : 0;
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
  writeTransform(
      preprocess(rgbaView(rgba, width, height), Rotation::R0, {cx, cy, cw, ch}, spec, out),
      transformOut);
}

/// rns_preprocess_rgba() of a camera frame in full-range YCbCr 4:2:0 (`PixelFormat::Yuv420`): a Y
/// plane, and a Cb and a Cr plane that share `uvStride` and `uvStep` (1 for planar, 2 for
/// interleaved).
EMSCRIPTEN_KEEPALIVE void rns_preprocess_yuv(const uint8_t* y, int yStride, const uint8_t* u,
                                             const uint8_t* v, int uvStride, int uvStep, int width,
                                             int height, float cx, float cy, float cw, float ch,
                                             int specWidth, int specHeight, int layout,
                                             int channels, float scale, float mean0, float mean1,
                                             float mean2, float std0, float std1, float std2,
                                             int resize, int pad, float* out, float* transformOut) {
  const InputSpec spec{specWidth,
                       specHeight,
                       static_cast<Layout>(layout),
                       static_cast<Channels>(channels),
                       scale,
                       {mean0, mean1, mean2},
                       {std0, std1, std2},
                       static_cast<Resize>(resize),
                       static_cast<uint8_t>(pad)};
  writeTransform(preprocess(yuvView(y, yStride, u, v, uvStride, uvStep, width, height),
                            Rotation::R0, {cx, cy, cw, ch}, spec, out),
                 transformOut);
}

/// decodeHeatmaps() with the transform sx, sy, tx, ty. Writes 13 floats to `out`: the quad (8),
/// confidence, then the 4 peaks. Returns 1 when found.
EMSCRIPTEN_KEEPALIVE int rns_decode_heatmaps(const float* data, int h, int w, float threshold,
                                             float sx, float sy, float tx, float ty, float* out) {
  return writeDetection(decodeHeatmaps(data, h, w, threshold, {sx, sy, tx, ty}), out);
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
  return writeDetection(d, out);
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

/// measureLuma() of a `width` by `height` RGBA image. The image is first converted with
/// lumaPlane(), because measureLuma reads a luma plane (what native camera frames provide).
/// `luma` is caller-owned scratch of `width * height`
/// bytes for that plane, so this per-frame call does not allocate. Writes brightness, glare and
/// sharpness to `out`.
EMSCRIPTEN_KEEPALIVE void rns_measure_luma(const uint8_t* rgba, int width, int height, float rx,
                                           float ry, float rw, float rh, uint8_t* luma,
                                           float* out) {
  Photometrics p{0.f, 0.f, 0.f};
  if (rgba != nullptr && luma != nullptr && width > 0 && height > 0) {
    lumaPlane(rgbaView(rgba, width, height), luma);
    p = measureLuma({luma, width, 1}, width, height, Rotation::R0, {rx, ry, rw, rh});
  }
  out[0] = p.brightness;
  out[1] = p.glare;
  out[2] = p.sharpness;
}

/// Makes of a camera frame (planes as in rns_preprocess_yuv) a full-range one of `dstWidth` by
/// `dstHeight`, both even, positive and no larger than its own. `videoRange` 1: its codes are
/// 16..235 (luma) and 16..240 (chroma). Writes a packed planar frame, Y, Cb and Cr, `dstWidth *
/// dstHeight * 3 / 2` bytes, to `dst`. `row` is caller-owned scratch of `(width + 1) * 2` bytes, so
/// this per-frame call does not allocate.
EMSCRIPTEN_KEEPALIVE void rns_fit_yuv(const uint8_t* y, int yStride, const uint8_t* u,
                                      const uint8_t* v, int uvStride, int uvStep, int width,
                                      int height, int videoRange, uint8_t* row, uint8_t* dst,
                                      int dstWidth, int dstHeight) {
  const ImageView src = yuvView(y, yStride, u, v, uvStride, uvStep, width, height);
  const int halfWidth = dstWidth / 2;
  const int halfHeight = dstHeight / 2;
  const int luma = dstWidth * dstHeight;
  const int chromaWidth = (width + 1) / 2;
  const int chromaHeight = (height + 1) / 2;
  shrinkPlane(src.planes[0], width, height, row, dst, dstWidth, dstHeight);
  shrinkPlane(src.planes[1], chromaWidth, chromaHeight, row, dst + luma, halfWidth, halfHeight);
  shrinkPlane(src.planes[2], chromaWidth, chromaHeight, row, dst + luma + halfWidth * halfHeight,
              halfWidth, halfHeight);
  if (videoRange != 0) {
    expandVideoRange(dst, luma, 16, 0, 298);                // 256 * 255 / 219
    expandVideoRange(dst + luma, luma / 2, 128, 128, 291);  // 256 * 255 / 224
  }
}

/// measureLuma() of the Y plane of a full-range camera frame. Writes brightness, glare and
/// sharpness to `out`.
EMSCRIPTEN_KEEPALIVE void rns_measure_luma_yuv(const uint8_t* y, int yStride, int width, int height,
                                               float rx, float ry, float rw, float rh, float* out) {
  const Photometrics p =
      measureLuma({y, yStride, 1}, width, height, Rotation::R0, {rx, ry, rw, rh});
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
