#include "frameAdapter.hpp"

#include <cmath>
#include <new>

namespace rnscanner {
namespace {

// Strides and sizes are reported as doubles; anything larger than this is not a camera frame.
constexpr double kMaxStride = 1 << 24;

// A reported stride as a positive int, or 0 when it is not usable.
int toStride(double value) {
  if (!(value >= 1 && value <= kMaxStride)) return 0;
  return static_cast<int>(std::lround(value));
}

// Bytes needed to read `cols` by `rows` samples with these strides, plus `extra` bytes after
// the last sample (1 for the V byte that follows a CbCr pair's last U byte in NV12).
size_t bytesNeeded(int cols, int rows, int rowStride, int pixelStride, int extra) {
  return static_cast<size_t>(rows - 1) * static_cast<size_t>(rowStride) +
         static_cast<size_t>(cols - 1) * static_cast<size_t>(pixelStride) + 1 +
         static_cast<size_t>(extra);
}

// Checks that `p` holds `cols` by `rows` samples with these strides; returns the byte count to
// copy, or 0.
size_t checkedSize(const CameraPlane& p, int cols, int rows, int rowStride, int pixelStride,
                   int extra) {
  if (p.data == nullptr || rowStride <= 0 || pixelStride <= 0) return 0;
  // A row must hold its samples, or rows would overlap.
  if (static_cast<size_t>(rowStride) <
      static_cast<size_t>(cols - 1) * static_cast<size_t>(pixelStride) + 1 + extra) {
    return 0;
  }
  const size_t n = bytesNeeded(cols, rows, rowStride, pixelStride, extra);
  return n <= p.size ? n : 0;
}

}  // namespace

Rotation rotationFor(CameraOrientation o) {
  switch (o) {
    case CameraOrientation::Up:
      return Rotation::R0;
    case CameraOrientation::Right:
      return Rotation::R270;
    case CameraOrientation::Down:
      return Rotation::R180;
    case CameraOrientation::Left:
      return Rotation::R90;
  }
  return Rotation::R0;
}

bool planesToImageView(const CameraPlane* planes, size_t count, int width, int height,
                       CameraOrientation orient, PlaneCopies& copies, AdaptedFrame& out) noexcept {
  if (planes == nullptr || (count != 2 && count != 3) || width <= 0 || height <= 0 ||
      width > kMaxStride || height > kMaxStride) {
    return false;
  }
  const int cw = (width + 1) / 2;
  const int ch = (height + 1) / 2;

  // Row and pixel stride of each plane to copy, and the bytes to copy from it.
  int rowStride[3] = {0, 0, 0};
  int pixelStride[3] = {0, 0, 0};
  size_t size[3] = {0, 0, 0};
  if (count == 3) {
    for (int i = 0; i < 3; ++i) {
      rowStride[i] = toStride(planes[i].bytesPerRow);
      // Android: width = rowStride / pixelStride, so this ratio is the pixel stride exactly.
      pixelStride[i] = planes[i].width >= 1 ? toStride(planes[i].bytesPerRow / planes[i].width) : 0;
      size[i] = checkedSize(planes[i], i == 0 ? width : cw, i == 0 ? height : ch, rowStride[i],
                            pixelStride[i], 0);
      if (size[i] == 0) return false;
    }
  } else {
    rowStride[0] = toStride(planes[0].bytesPerRow);
    rowStride[1] = toStride(planes[1].bytesPerRow);
    pixelStride[0] = 1;
    pixelStride[1] = 2;
    size[0] = checkedSize(planes[0], width, height, rowStride[0], 1, 0);
    size[1] = checkedSize(planes[1], cw, ch, rowStride[1], 2, 1);
    if (size[0] == 0 || size[1] == 0) return false;
  }

  // assign() reuses the capacity the vector already has, so it allocates only when a plane grows.
  // An allocation failure on growth drops the frame instead of throwing on the camera thread.
  try {
    for (size_t i = 0; i < count; ++i) {
      copies.bytes[i].assign(planes[i].data, planes[i].data + size[i]);
    }
  } catch (const std::bad_alloc&) {
    return false;
  }

  ImageView& v = out.image;
  v.format = PixelFormat::Yuv420;
  v.width = width;
  v.height = height;
  v.planes[0] = {copies.bytes[0].data(), rowStride[0], pixelStride[0]};
  if (count == 3) {
    v.planes[1] = {copies.bytes[1].data(), rowStride[1], pixelStride[1]};
    v.planes[2] = {copies.bytes[2].data(), rowStride[2], pixelStride[2]};
  } else {
    // NV12: Cb and Cr alternate in one plane, Cb first (kCVPixelFormatType_420YpCbCr8BiPlanar*).
    v.planes[1] = {copies.bytes[1].data(), rowStride[1], 2};
    v.planes[2] = {copies.bytes[1].data() + 1, rowStride[1], 2};
  }
  out.rotation = rotationFor(orient);
  return true;
}

}  // namespace rnscanner
