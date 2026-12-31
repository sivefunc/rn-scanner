#include "detectorCommon.hpp"

#include <pthread.h>
#include <time.h>

#include <VisionCamera/HybridFramePlaneSpec.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <rnscanner/geometry.hpp>
#include <rnscanner/imageops.hpp>
#include <rnscanner/luma.hpp>
#include <stdexcept>
#include <utility>

#ifdef __ANDROID__
#include <fbjni/fbjni.h>
#endif

namespace margelo::nitro::rnscanner {
namespace {

// A corner closer than this to a border of the visible region, as a fraction of its width or
// height, touches the edge (QuadMetrics.touchesEdge). A starting point, not yet calibrated on
// device data, like the quality presets.
constexpr float kEdgeMargin = 0.02f;

// VisionCamera's Frame.timestamp is ImageInfo.timestamp in nanoseconds on Android
// (HybridFrame.kt) and the sample's presentation time in seconds on iOS (HybridFrame.swift).
#ifdef __ANDROID__
constexpr double kTimestampToMs = 1e-6;
#else
constexpr double kTimestampToMs = 1e3;
#endif

bool isSideways(::rnscanner::Rotation r) {
  return r == ::rnscanner::Rotation::R90 || r == ::rnscanner::Rotation::R270;
}

double degrees(::rnscanner::Rotation r) {
  switch (r) {
    case ::rnscanner::Rotation::R0:
      return 0;
    case ::rnscanner::Rotation::R90:
      return 90;
    case ::rnscanner::Rotation::R180:
      return 180;
    case ::rnscanner::Rotation::R270:
      return 270;
  }
  return 0;
}

::rnscanner::Rect boundingBox(const ::rnscanner::Quad& q) {
  float x0 = q.p[0].x, x1 = x0, y0 = q.p[0].y, y1 = y0;
  for (const auto& p : q.p) {
    x0 = std::min(x0, p.x);
    x1 = std::max(x1, p.x);
    y0 = std::min(y0, p.y);
    y1 = std::max(y1, p.y);
  }
  return {x0, y0, x1 - x0, y1 - y0};
}

::rnscanner::CameraOrientation toAdapter(margelo::nitro::camera::CameraOrientation o) {
  switch (o) {
    case margelo::nitro::camera::CameraOrientation::UP:
      return ::rnscanner::CameraOrientation::Up;
    case margelo::nitro::camera::CameraOrientation::RIGHT:
      return ::rnscanner::CameraOrientation::Right;
    case margelo::nitro::camera::CameraOrientation::DOWN:
      return ::rnscanner::CameraOrientation::Down;
    case margelo::nitro::camera::CameraOrientation::LEFT:
      return ::rnscanner::CameraOrientation::Left;
  }
  return ::rnscanner::CameraOrientation::Up;
}

// Runs `f` on a thread attached to the JVM with the app's class loader. On Android the Image of
// react-native-nitro-image is a Kotlin object: calling it and reading its ByteBuffer go through
// JNI, and the threads of Nitro's pool are plain std::threads. Nitro itself uses this helper to
// release Java objects from any thread (ByteBufferArrayBuffer.hpp, JHybridObject.cpp).
template <typename F>
void withJvm(F&& f) {
#ifdef __ANDROID__
  facebook::jni::ThreadScope::WithClassLoader(std::forward<F>(f));
#else
  f();
#endif
}

::rnscanner::Quad toCore(const std::tuple<Point, Point, Point, Point>& q) {
  const auto pt = [](const Point& p) {
    return ::rnscanner::Point{static_cast<float>(p.x), static_cast<float>(p.y)};
  };
  return {{pt(std::get<0>(q)), pt(std::get<1>(q)), pt(std::get<2>(q)), pt(std::get<3>(q))}};
}

::rnscanner::Enhance toCore(PageFilter filter) {
  switch (filter) {
    case PageFilter::GRAY:
      return ::rnscanner::Enhance::Gray;
    case PageFilter::BW:
      return ::rnscanner::Enhance::BlackWhite;
    case PageFilter::COLOR:
      break;
  }
  return ::rnscanner::Enhance::Color;
}

/// Now on the clock of JavaScript's `performance.now()`, milliseconds. On Apple React Native reads
/// mach_absolute_time (react/timing/primitives.h), which stops while the device sleeps, and
/// CLOCK_UPTIME_RAW is that clock in nanoseconds; libc++'s steady clock there does not stop.
double jsNowMs() {
#ifdef __APPLE__
  return static_cast<double>(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) * 1e-6;
#else
  return std::chrono::duration<double, std::milli>(Clock::now().time_since_epoch()).count();
#endif
}

}  // namespace

double msSince(Clock::time_point start) {
  return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

DetectionTimings startTimings(Clock::time_point start, double copyMs) {
  return DetectionTimings(jsNowMs() - msSince(start), copyMs, 0, 0, 0, 0, 0);
}

void nameThisThread(const char* name) {
#ifdef __APPLE__
  pthread_setname_np(name);
#else
  pthread_setname_np(pthread_self(), name);
#endif
}

void setFailure(FrameResult& out, std::string message) {
  out.found = false;
  out.quad = QuadOrNull(nitro::null);
  out.confidence = 0;
  out.peaks.clear();
  out.error = std::move(message);
  out.fallback = false;
  out.photo = Photometrics(0, 0, 0);
  out.metrics = MetricsOrNull(nitro::null);
}

FrameResult failure(std::string message, const FrameInfo& frame) {
  FrameResult r;
  r.timings = DetectionTimings(0, 0, 0, 0, 0, 0, 0);
  r.frame = frame;
  setFailure(r, std::move(message));
  return r;
}

::rnscanner::Rect toVisibleRegion(const Rect& region) {
  const ::rnscanner::Rect r{static_cast<float>(region.x), static_cast<float>(region.y),
                            static_cast<float>(region.w), static_cast<float>(region.h)};
  // Checked after the conversion: a double beyond the float range becomes infinite, a tiny size 0.
  if (!std::isfinite(r.x) || !std::isfinite(r.y) || !std::isfinite(r.w) || !std::isfinite(r.h) ||
      !(r.w > 0.f) || !(r.h > 0.f)) {
    throw std::invalid_argument("the visible region needs finite values and a positive size");
  }
  return r;
}

::rnscanner::Rect intersect(const ::rnscanner::Rect& a, const ::rnscanner::Rect& b) {
  const float x0 = std::max(a.x, b.x), y0 = std::max(a.y, b.y);
  const float x1 = std::min(a.x + a.w, b.x + b.w), y1 = std::min(a.y + a.h, b.y + b.h);
  return {x0, y0, std::max(0.f, x1 - x0), std::max(0.f, y1 - y0)};
}

std::variant<::rnscanner::Rect, std::string> clampCrop(const std::optional<Rect>& crop) {
  if (!crop) return kWholeImage;
  if (!std::isfinite(crop->x) || !std::isfinite(crop->y) || !std::isfinite(crop->w) ||
      !std::isfinite(crop->h)) {
    return std::string("the crop needs finite values");
  }
  const ::rnscanner::Rect fed =
      intersect({static_cast<float>(crop->x), static_cast<float>(crop->y),
                 static_cast<float>(crop->w), static_cast<float>(crop->h)},
                kWholeImage);
  if (!(fed.w > 0 && fed.h > 0)) return std::string("the crop does not overlap the image");
  return fed;
}

std::optional<std::string> readPixels(margelo::nitro::image::HybridImageSpec& image,
                                      ImagePixels& out) {
  std::string readError;
  const uint8_t* data = nullptr;
  size_t size = 0;
  withJvm([&] {
    try {
      // false: a copy in CPU memory, never a HardwareBuffer (which has no plain pointer).
      out.raw = image.toRawPixelData(false);
      // On Android the buffer is a Java ByteBuffer: its address is read through JNI too.
      data = out.raw.buffer->data();
      size = out.raw.buffer->size();
    } catch (const std::exception& e) {
      readError = e.what();
    }
  });
  if (!readError.empty()) return "cannot read the image's pixels: " + readError;

  ::rnscanner::PixelFormat format;
  switch (out.raw.pixelFormat) {
    case margelo::nitro::image::PixelFormat::RGBA:
      format = ::rnscanner::PixelFormat::Rgba8;
      break;
    case margelo::nitro::image::PixelFormat::BGRA:
      format = ::rnscanner::PixelFormat::Bgra8;
      break;
    default:
      return "unsupported pixel format: only RGBA and BGRA images are read";
  }
  if (!(out.raw.width >= 1 && out.raw.height >= 1) || data == nullptr) return "the image is empty";
  const int width = static_cast<int>(out.raw.width);
  const int height = static_cast<int>(out.raw.height);
  // RawPixelData has no row stride. Both platforms return rows of 4 * width bytes (Android:
  // Bitmap.copyPixelsToBuffer; iOS: bytesPerRow = 4 * width); dividing the size by the height
  // also reads padded rows correctly.
  const size_t rowStride = size / static_cast<size_t>(height);
  if (rowStride < static_cast<size_t>(width) * 4) {
    return "the pixel buffer is smaller than width * height * 4 bytes";
  }
  out.view = {format, width, height, {{data, static_cast<int>(rowStride), 4}, {}, {}}};
  return std::nullopt;
}

std::vector<uint8_t> lumaOf(const ::rnscanner::ImageView& view) {
  const int width = view.width, height = view.height;
  const size_t rowStride = static_cast<size_t>(view.planes[0].rowStride);
  const uint8_t* data = view.planes[0].data;
  std::vector<uint8_t> luma(static_cast<size_t>(width) * static_cast<size_t>(height));
  const int r = view.format == ::rnscanner::PixelFormat::Bgra8 ? 2 : 0, b = 2 - r;
  for (int y = 0; y < height; ++y) {
    const uint8_t* row = data + static_cast<size_t>(y) * rowStride;
    uint8_t* dst = luma.data() + static_cast<size_t>(y) * static_cast<size_t>(width);
    for (int x = 0; x < width; ++x) {
      const uint8_t* px = row + 4 * x;
      dst[x] = static_cast<uint8_t>((77 * px[r] + 150 * px[1] + 29 * px[b] + 128) >> 8);
    }
  }
  return luma;
}

bool copyFrame(margelo::nitro::camera::HybridFrameSpec& frame,
               ::rnscanner::FrameMailbox::Slot& slot) noexcept {
  slot.startedAt = Clock::now();
  try {
    using margelo::nitro::camera::PixelFormat;
    if (!frame.getIsValid()) return false;
    // 'yuv' frames: YUV_420_888 on Android, NV12 on iOS. The model's input reads video range as
    // full range (the core's BT.601 full-range conversion), which only lowers the contrast
    // slightly; the photometrics expand it (`videoRange`), so glare and darkness are judged alike.
    const PixelFormat format = frame.getPixelFormat();
    if (format != PixelFormat::YUV_420_8_BIT_FULL && format != PixelFormat::YUV_420_8_BIT_VIDEO) {
      return false;
    }
    const double width = frame.getWidth(), height = frame.getHeight();
    if (!(width >= 1 && width <= (1 << 16) && height >= 1 && height <= (1 << 16))) return false;
    const auto planes = frame.getPlanes();
    if (planes.size() != 2 && planes.size() != 3) return false;
    // Keeps the planes' buffers referenced while they are copied.
    std::array<std::shared_ptr<ArrayBuffer>, 3> buffers;
    std::array<::rnscanner::CameraPlane, 3> views{};
    for (size_t i = 0; i < planes.size(); ++i) {
      buffers[i] = planes[i]->getPixelBuffer();
      views[i] = {buffers[i]->data(), buffers[i]->size(), planes[i]->getWidth(),
                  planes[i]->getBytesPerRow()};
    }
    if (!::rnscanner::planesToImageView(views.data(), planes.size(), static_cast<int>(width),
                                        static_cast<int>(height), toAdapter(frame.getOrientation()),
                                        slot.copies, slot.frame)) {
      return false;
    }
    slot.timestampMs = frame.getTimestamp() * kTimestampToMs;
    slot.mirrored = frame.getIsMirrored();
    slot.videoRange = format == PixelFormat::YUV_420_8_BIT_VIDEO;
    slot.copyMs = msSince(slot.startedAt);
    return true;
  } catch (...) {
    // A frame closed under us makes VisionCamera's getters throw: drop it, do not throw into
    // the camera thread.
    return false;
  }
}

FrameInfo frameInfoOf(const ::rnscanner::FrameMailbox::Slot& slot) {
  const ::rnscanner::AdaptedFrame& f = slot.frame;
  const bool sideways = isSideways(f.rotation);
  return FrameInfo(sideways ? f.image.height : f.image.width,
                   sideways ? f.image.width : f.image.height, slot.timestampMs, degrees(f.rotation),
                   slot.mirrored);
}

void measureDetection(bool found, const ::rnscanner::Quad& quad, int width, int height,
                      ::rnscanner::Rotation rotation, const ::rnscanner::Rect& bounds,
                      const ::rnscanner::Plane& luma, ::rnscanner::LumaRange range,
                      FrameResult& out) {
  const auto& p = quad.p;
  out.found = found;
  // Only a found quad is reported: the corners of weak or invalid detections (often a crossed
  // shape) would be drawn by mistake.
  out.quad = found ? QuadOrNull(std::tuple<Point, Point, Point, Point>(
                         Point(p[0].x, p[0].y), Point(p[1].x, p[1].y), Point(p[2].x, p[2].y),
                         Point(p[3].x, p[3].y)))
                   : QuadOrNull(nitro::null);
  out.error.reset();
  out.fallback = false;  // the detector that ran a fallback model sets it afterwards

  const float aspect = isSideways(rotation) ? static_cast<float>(height) / width
                                            : static_cast<float>(width) / height;
  if (found) {
    const ::rnscanner::QuadMetrics m = ::rnscanner::measureQuad(quad, aspect, kEdgeMargin, bounds);
    out.metrics = MetricsOrNull(QuadMetrics(m.coverage, m.maxAngleDevDeg, m.touchesEdge));
  } else {
    out.metrics = MetricsOrNull(nitro::null);
  }
  // The pixels the quality checks are about: the page when one was found, else what the user sees.
  const ::rnscanner::Rect region = found ? intersect(boundingBox(quad), bounds) : bounds;
  const ::rnscanner::Photometrics ph =
      ::rnscanner::measureLuma(luma, width, height, rotation, region, range);
  out.photo = Photometrics(ph.brightness, ph.glare, ph.sharpness);
}

WarpedImage warp(margelo::nitro::image::HybridImageSpec& image,
                 const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) {
  WarpTimings timings(0, 0, 0);
  auto start = Clock::now();
  ImagePixels pixels;
  if (auto error = readPixels(image, pixels)) throw std::runtime_error(*error);
  timings.copyMs = msSince(start);

  start = Clock::now();
  const ::rnscanner::Quad q = toCore(quad);
  const auto [w, h] = ::rnscanner::warpSize(q, pixels.view.width, pixels.view.height);
  if (w <= 0 || h <= 0) throw std::invalid_argument("the quad is not finite");

  const size_t rowBytes = static_cast<size_t>(w) * 4;
  auto buffer = ArrayBuffer::allocate(rowBytes * static_cast<size_t>(h));
  ::rnscanner::RgbaImage dst{buffer->data(), w, h, static_cast<int>(rowBytes)};
  // warpPerspective accepts Rgba8 only, but it interpolates the four bytes of a pixel alike, so a
  // BGRA image (iOS) is warped as it is and its R and B swapped afterwards.
  ::rnscanner::ImageView src = pixels.view;
  const bool bgra = src.format == ::rnscanner::PixelFormat::Bgra8;
  src.format = ::rnscanner::PixelFormat::Rgba8;
  if (!::rnscanner::warpPerspective(src, q, dst)) {
    throw std::invalid_argument("the quad is not valid: it must be convex and clockwise");
  }
  // Opaque output: iOS bitmaps carry premultiplied alpha, and a saved JPEG has none.
  uint8_t* px = dst.data;
  for (size_t i = 0, n = static_cast<size_t>(w) * static_cast<size_t>(h); i < n; ++i, px += 4) {
    if (bgra) std::swap(px[0], px[2]);
    px[3] = 255;
  }
  timings.warpMs = msSince(start);

  start = Clock::now();
  ::rnscanner::enhance(dst, toCore(filter));
  timings.filterMs = msSince(start);
  return WarpedImage(buffer, w, h, timings);
}

}  // namespace margelo::nitro::rnscanner
