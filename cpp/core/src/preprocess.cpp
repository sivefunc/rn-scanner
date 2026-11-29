#include "rnscanner/preprocess.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>

namespace rnscanner {
namespace {

struct Rgb {
  float r, g, b;
};

inline float clamp255(float v) { return v < 0.f ? 0.f : (v > 255.f ? 255.f : v); }

// Bilinear weights for a sample at continuous coordinate `c`, where pixel i covers [i, i + 1)
// and its center is at i + 0.5. Edge pixels are repeated.
struct Taps {
  int i0, i1;
  float t;
};

// Clamped as a float before the conversion to int, which is undefined for a value out of range.
inline float clampF(float v, float hi) { return v > 0.f ? std::min(v, hi) : 0.f; }  // NaN -> 0

inline Taps taps(float c, int size) {
  const float f = clampF(c - 0.5f, static_cast<float>(size - 1));
  const int i0 = static_cast<int>(f);
  return {i0, std::min(i0 + 1, size - 1), f - static_cast<float>(i0)};
}

inline float lerp(float a, float b, float t) { return a + (b - a) * t; }

inline float at(const Plane& p, int col, int row) {
  return static_cast<float>(p.data[static_cast<std::ptrdiff_t>(row) * p.rowStride +
                                   static_cast<std::ptrdiff_t>(col) * p.pixelStride]);
}

inline float bilinear(const Plane& p, const Taps& tx, const Taps& ty, int channelOffset) {
  const uint8_t* base = p.data + channelOffset;
  auto px = [&](int col, int row) {
    return static_cast<float>(base[static_cast<std::ptrdiff_t>(row) * p.rowStride +
                                   static_cast<std::ptrdiff_t>(col) * p.pixelStride]);
  };
  const float top = lerp(px(tx.i0, ty.i0), px(tx.i1, ty.i0), tx.t);
  const float bottom = lerp(px(tx.i0, ty.i1), px(tx.i1, ty.i1), tx.t);
  return lerp(top, bottom, ty.t);
}

// Samples the stored image at continuous pixel coordinates (x, y) and returns 0..255 RGB.
inline Rgb sample(const ImageView& src, float x, float y) {
  const Taps tx = taps(x, src.width);
  const Taps ty = taps(y, src.height);
  if (src.format == PixelFormat::Rgba8) {
    const Plane& p = src.planes[0];
    return {bilinear(p, tx, ty, 0), bilinear(p, tx, ty, 1), bilinear(p, tx, ty, 2)};
  }
  if (src.format == PixelFormat::Bgra8) {
    const Plane& p = src.planes[0];
    return {bilinear(p, tx, ty, 2), bilinear(p, tx, ty, 1), bilinear(p, tx, ty, 0)};
  }
  const float luma = bilinear(src.planes[0], tx, ty, 0);
  // Chroma has half the resolution; nearest neighbor on the pixel that contains (x, y).
  const int cx = static_cast<int>(clampF(x, static_cast<float>(src.width - 1))) / 2;
  const int cy = static_cast<int>(clampF(y, static_cast<float>(src.height - 1))) / 2;
  const float u = at(src.planes[1], cx, cy) - 128.f;
  const float v = at(src.planes[2], cx, cy) - 128.f;
  // BT.601 full range (JFIF): https://www.itu.int/rec/T-REC-T.871
  return {clamp255(luma + 1.402f * v), clamp255(luma - 0.344136f * u - 0.714136f * v),
          clamp255(luma + 1.772f * u)};
}

// Maps a continuous position (ux, uy) in the upright image, in pixels, to the stored image.
// `rot` is the clockwise turn that makes the stored image upright, so the inverse is applied.
inline void uprightToStored(Rotation rot, float ux, float uy, float w, float h, float& x,
                            float& y) {
  switch (rot) {
    case Rotation::R0:
      x = ux;
      y = uy;
      break;
    case Rotation::R90:
      x = uy;
      y = h - ux;
      break;
    case Rotation::R180:
      x = w - ux;
      y = h - uy;
      break;
    case Rotation::R270:
      x = w - uy;
      y = ux;
      break;
  }
}

// Fractions (fx, fy) of the model input covered by a crop of cropPxW by cropPxH upright pixels
// scaled to fit it with its aspect ratio kept; one of them is 1. Computed in T (float or double).
template <typename T>
void letterbox(T cropPxW, T cropPxH, const InputSpec& spec, float& fx, float& fy) {
  const T w = static_cast<T>(spec.width);
  const T h = static_cast<T>(spec.height);
  const T s = std::min(w / cropPxW, h / cropPxH);
  fx = static_cast<float>(cropPxW * s / w);
  fy = static_cast<float>(cropPxH * s / h);
}

}  // namespace

InputTransform preprocess(const ImageView& src, Rotation rot, Rect crop, const InputSpec& spec,
                          float* out) {
  const InputTransform identity{1.f, 1.f, 0.f, 0.f};
  if (src.width <= 0 || src.height <= 0 || spec.width <= 0 || spec.height <= 0 ||
      !std::isfinite(crop.x) || !std::isfinite(crop.y) || !std::isfinite(crop.w) ||
      !std::isfinite(crop.h) || !(crop.w > 0.f) || !(crop.h > 0.f)) {
    return identity;
  }

  const bool swap = rot == Rotation::R90 || rot == Rotation::R270;
  const float uprightW = static_cast<float>(swap ? src.height : src.width);
  const float uprightH = static_cast<float>(swap ? src.width : src.height);
  const float storedW = static_cast<float>(src.width);
  const float storedH = static_cast<float>(src.height);

  // Fraction of the model input covered by the crop (fx, fy) and where it starts (ox, oy).
  float fx = 1.f, fy = 1.f;
  if (spec.resize == Resize::Letterbox) {
    letterbox(crop.w * uprightW, crop.h * uprightH, spec, fx, fy);
    // In floats the crop size in pixels of a huge (3e38) or tiny (1e-44) finite crop overflows
    // and the fractions come out NaN or inf (inf * 0). Doubles hold any finite crop, and the
    // fractions are at most 1, so they fit a float.
    if (!(std::isfinite(fx) && std::isfinite(fy) && fx > 0.f && fy > 0.f)) {
      letterbox(static_cast<double>(crop.w) * uprightW, static_cast<double>(crop.h) * uprightH,
                spec, fx, fy);
    }
  }
  const float ox = (1.f - fx) * 0.5f;
  const float oy = (1.f - fy) * 0.5f;

  const InputTransform transform{crop.w / fx, crop.h / fy, crop.x - ox * (crop.w / fx),
                                 crop.y - oy * (crop.h / fy)};

  // Output value per channel: (pixel * scale - mean) / std = pixel * gain + bias.
  std::array<float, 3> gain, bias;
  for (int c = 0; c < 3; ++c) {
    gain[c] = spec.scale / spec.std[c];
    bias[c] = -spec.mean[c] / spec.std[c];
  }
  const float padValue = static_cast<float>(spec.pad);
  const bool bgr = spec.channels == Channels::BGR;
  const std::ptrdiff_t plane = static_cast<std::ptrdiff_t>(spec.width) * spec.height;

  for (int v = 0; v < spec.height; ++v) {
    const float my = (static_cast<float>(v) + 0.5f) / static_cast<float>(spec.height);
    const float ny = (my - oy) / fy;  // 0..1 inside the crop
    for (int u = 0; u < spec.width; ++u) {
      const float mx = (static_cast<float>(u) + 0.5f) / static_cast<float>(spec.width);
      const float nx = (mx - ox) / fx;

      Rgb px{padValue, padValue, padValue};
      if (nx >= 0.f && nx <= 1.f && ny >= 0.f && ny <= 1.f) {
        float sx, sy;
        uprightToStored(rot, (crop.x + nx * crop.w) * uprightW, (crop.y + ny * crop.h) * uprightH,
                        storedW, storedH, sx, sy);
        px = sample(src, sx, sy);
      }

      const float ch[3] = {bgr ? px.b : px.r, px.g, bgr ? px.r : px.b};
      for (int c = 0; c < 3; ++c) {
        const float value = ch[c] * gain[c] + bias[c];
        if (spec.layout == Layout::NCHW) {
          out[c * plane + static_cast<std::ptrdiff_t>(v) * spec.width + u] = value;
        } else {
          out[(static_cast<std::ptrdiff_t>(v) * spec.width + u) * 3 + c] = value;
        }
      }
    }
  }
  return transform;
}

}  // namespace rnscanner
