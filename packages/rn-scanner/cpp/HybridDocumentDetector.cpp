#include "HybridDocumentDetector.hpp"

#include <VisionCamera/HybridFramePlaneSpec.hpp>
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <optional>
#include <rnscanner/decode.hpp>
#include <rnscanner/geometry.hpp>
#include <rnscanner/imageops.hpp>
#include <rnscanner/photometrics.hpp>
#include <rnscanner/version.hpp>
#include <stdexcept>
#include <tuple>
#include <utility>
#include <variant>
#include <vector>

#ifdef __ANDROID__
#include <fbjni/fbjni.h>
#endif

namespace margelo::nitro::rnscanner {
namespace {

using Clock = std::chrono::steady_clock;
using QuadOrNull = std::variant<nitro::NullType, std::tuple<Point, Point, Point, Point>>;
using MetricsOrNull = std::variant<nitro::NullType, QuadMetrics>;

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

constexpr ::rnscanner::Rect kWholeImage{0.f, 0.f, 1.f, 1.f};

double msSince(Clock::time_point start) {
  return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

// A JS number that must be a whole number from 1 to 2^20 (no tensor dimension is larger).
int positiveInt(double value, const char* name) {
  if (!(value >= 1 && value <= (1 << 20)) || std::floor(value) != value) {
    throw std::invalid_argument(std::string(name) + " must be a positive integer");
  }
  return static_cast<int>(value);
}

::rnscanner::InputSpec toCore(const InputSpec& in) {
  ::rnscanner::InputSpec spec{};
  spec.width = positiveInt(in.width, "input.width");
  spec.height = positiveInt(in.height, "input.height");
  spec.layout =
      in.layout == TensorLayout::NHWC ? ::rnscanner::Layout::NHWC : ::rnscanner::Layout::NCHW;
  spec.channels =
      in.channels == ChannelOrder::BGR ? ::rnscanner::Channels::BGR : ::rnscanner::Channels::RGB;
  spec.scale = static_cast<float>(in.scale);
  spec.mean = {static_cast<float>(std::get<0>(in.mean)), static_cast<float>(std::get<1>(in.mean)),
               static_cast<float>(std::get<2>(in.mean))};
  spec.std = {static_cast<float>(std::get<0>(in.std)), static_cast<float>(std::get<1>(in.std)),
              static_cast<float>(std::get<2>(in.std))};
  for (float s : spec.std) {
    if (s == 0.f) throw std::invalid_argument("input.std must not contain 0");
  }
  spec.resize = in.resize == ResizeMode::LETTERBOX ? ::rnscanner::Resize::Letterbox
                                                   : ::rnscanner::Resize::Stretch;
  if (!(in.pad >= 0 && in.pad <= 255)) throw std::invalid_argument("input.pad must be 0..255");
  spec.pad = static_cast<uint8_t>(in.pad);
  return spec;
}

// Turns `out` into an error result in place; keeps its timings and frame.
void setFailure(FrameResult& out, std::string message) {
  out.found = false;
  out.quad = QuadOrNull(nitro::null);
  out.confidence = 0;
  out.peaks.clear();
  out.error = std::move(message);
  out.photo = Photometrics(0, 0, 0);
  out.metrics = MetricsOrNull(nitro::null);
}

FrameResult failure(std::string message, const FrameInfo& frame = FrameInfo(0, 0, 0, 0, false)) {
  FrameResult r;
  r.timings = DetectionTimings(0, 0, 0);
  r.frame = frame;
  setFailure(r, std::move(message));
  return r;
}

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

// The part of `a` inside `b`; zero-sized when they do not overlap.
::rnscanner::Rect intersect(const ::rnscanner::Rect& a, const ::rnscanner::Rect& b) {
  const float x0 = std::max(a.x, b.x), y0 = std::max(a.y, b.y);
  const float x1 = std::min(a.x + a.w, b.x + b.w), y1 = std::min(a.y + a.h, b.y + b.h);
  return {x0, y0, std::max(0.f, x1 - x0), std::max(0.f, y1 - y0)};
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

// The pixels of a react-native-nitro-image Image, copied into CPU memory.
struct ImagePixels {
  margelo::nitro::image::RawPixelData raw;  // owns the memory `view` points into
  ::rnscanner::ImageView view;
};

// Reads the pixels of `image` into `out`. Returns why it could not, or nothing on success.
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

// The capture path: runs once per photo, so it allocates freely.
WarpedImage warp(margelo::nitro::image::HybridImageSpec& image,
                 const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) {
  ImagePixels pixels;
  if (auto error = readPixels(image, pixels)) throw std::runtime_error(*error);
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
  ::rnscanner::enhance(dst, toCore(filter));
  return WarpedImage(buffer, w, h);
}

}  // namespace

HybridDocumentDetector::~HybridDocumentDetector() { stopWorker(); }

std::string HybridDocumentDetector::getCoreVersion() { return RNSCANNER_CORE_VERSION; }

std::shared_ptr<Promise<void>> HybridDocumentDetector::configure(const DetectorModel& model,
                                                                 const std::string& modelPath) {
  auto self = shared_cast<HybridDocumentDetector>();
  return Promise<void>::async([self, model, modelPath] {
    auto loaded = std::make_unique<Model>();
    loaded->input = toCore(model.input);
    loaded->heatmapHeight = positiveInt(model.outputHeight, "outputHeight");
    loaded->heatmapWidth = positiveInt(model.outputWidth, "outputWidth");
    if (!(model.threshold >= 0 && model.threshold <= 1)) {
      throw std::invalid_argument("threshold must be between 0 and 1");
    }
    loaded->threshold = static_cast<float>(model.threshold);
    loaded->cropToVisibleRegion = model.cropToVisibleRegion;

    const int64_t w = loaded->input.width, h = loaded->input.height;
    OrtSession::Spec spec;
    spec.inputName = model.inputName;
    spec.inputShape = loaded->input.layout == ::rnscanner::Layout::NCHW
                          ? std::vector<int64_t>{1, 3, h, w}
                          : std::vector<int64_t>{1, h, w, 3};
    spec.outputName = model.outputName;
    spec.outputShape = {1, 4, loaded->heatmapHeight, loaded->heatmapWidth};
    spec.intraOpThreads = positiveInt(model.threads, "threads");
    loaded->session = std::make_unique<OrtSession>(modelPath, std::move(spec));

    {
      // Swapped in under the lock; the previous model is freed after it, outside.
      std::lock_guard<std::mutex> lock(self->mutex_);
      std::swap(self->model_, loaded);
    }
    self->startWorker();
  });
}

std::shared_ptr<Promise<FrameResult>> HybridDocumentDetector::detectImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
    const std::optional<Rect>& crop) {
  auto self = shared_cast<HybridDocumentDetector>();
  return Promise<FrameResult>::async([self, image, crop] { return self->detect(*image, crop); });
}

std::shared_ptr<Promise<WarpedImage>> HybridDocumentDetector::warpImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
    const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) {
  return Promise<WarpedImage>::async([image, quad, filter] { return warp(*image, quad, filter); });
}

bool HybridDocumentDetector::enqueue(
    const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame) {
  // Runs on the camera thread, inside the frame output's worklet. Our code allocates nothing once
  // the plane copies have grown to the frame size; VisionCamera's getters create their own
  // wrappers (JNI on Android). The mailbox checks for a free slot before any getter is called.
  return mailbox_.offer([&frame](::rnscanner::FrameMailbox::Slot& slot) {
    try {
      using margelo::nitro::camera::PixelFormat;
      if (!frame->getIsValid()) return false;
      // 'yuv' frames: YUV_420_888 on Android, NV12 on iOS. Video range is read as full range
      // (the core's BT.601 full-range conversion), which only lowers the contrast slightly.
      const PixelFormat format = frame->getPixelFormat();
      if (format != PixelFormat::YUV_420_8_BIT_FULL && format != PixelFormat::YUV_420_8_BIT_VIDEO) {
        return false;
      }
      const double width = frame->getWidth(), height = frame->getHeight();
      if (!(width >= 1 && width <= (1 << 16) && height >= 1 && height <= (1 << 16))) return false;
      const auto planes = frame->getPlanes();
      if (planes.size() != 2 && planes.size() != 3) return false;
      // Keeps the planes' buffers referenced while they are copied.
      std::array<std::shared_ptr<ArrayBuffer>, 3> buffers;
      std::array<::rnscanner::CameraPlane, 3> views{};
      for (size_t i = 0; i < planes.size(); ++i) {
        buffers[i] = planes[i]->getPixelBuffer();
        views[i] = {buffers[i]->data(), buffers[i]->size(), planes[i]->getWidth(),
                    planes[i]->getBytesPerRow()};
      }
      if (!::rnscanner::planesToImageView(
              views.data(), planes.size(), static_cast<int>(width), static_cast<int>(height),
              toAdapter(frame->getOrientation()), slot.copies, slot.frame)) {
        return false;
      }
      slot.timestampMs = frame->getTimestamp() * kTimestampToMs;
      slot.mirrored = frame->getIsMirrored();
      return true;
    } catch (...) {
      // A frame closed under us makes VisionCamera's getters throw: drop it, do not throw into
      // the camera thread.
      return false;
    }
  });
}

void HybridDocumentDetector::setOnResult(const std::function<void(const FrameResult&)>& onResult) {
  auto stored = std::make_shared<const std::function<void(const FrameResult&)>>(onResult);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  onResult_ = std::move(stored);
}

void HybridDocumentDetector::setVisibleRegion(const Rect& region) {
  if (!std::isfinite(region.x) || !std::isfinite(region.y) || !std::isfinite(region.w) ||
      !std::isfinite(region.h) || !(region.w > 0) || !(region.h > 0)) {
    throw std::invalid_argument("the visible region needs finite values and a positive size");
  }
  std::lock_guard<std::mutex> lock(settingsMutex_);
  visibleRegion_ = {static_cast<float>(region.x), static_cast<float>(region.y),
                    static_cast<float>(region.w), static_cast<float>(region.h)};
}

void HybridDocumentDetector::release() {
  stopWorker();
  std::unique_ptr<Model> old;
  std::lock_guard<std::mutex> lock(mutex_);
  std::swap(model_, old);
}

void HybridDocumentDetector::startWorker() {
  std::lock_guard<std::mutex> lock(workerMutex_);
  if (worker_.joinable()) return;
  mailbox_.open();
  worker_ = std::thread([this] { runWorker(); });
}

void HybridDocumentDetector::stopWorker() {
  std::lock_guard<std::mutex> lock(workerMutex_);
  if (!worker_.joinable()) return;
  mailbox_.close();
  worker_.join();
}

void HybridDocumentDetector::runWorker() {
  // A plain std::thread: never attached to the JVM, so the garbage collector never waits for it.
  while (::rnscanner::FrameMailbox::Slot* slot = mailbox_.take()) {
    std::shared_ptr<const std::function<void(const FrameResult&)>> onResult;
    ::rnscanner::Rect visible;
    {
      std::lock_guard<std::mutex> lock(settingsMutex_);
      onResult = onResult_;
      visible = visibleRegion_;
    }
    const ::rnscanner::AdaptedFrame& f = slot->frame;
    analyze({f.image, f.rotation, visible, f.image.planes[0]}, frameResult_);
    const bool sideways = isSideways(f.rotation);
    frameResult_.frame = FrameInfo(sideways ? f.image.height : f.image.width,
                                   sideways ? f.image.width : f.image.height, slot->timestampMs,
                                   degrees(f.rotation), slot->mirrored);
    mailbox_.done();
    if (!onResult || !*onResult) continue;
    try {
      // Nitro copies the result into the call it queues for the JS thread: the one per-frame
      // allocation, outside our code (JSCallback.hpp).
      (*onResult)(frameResult_);
    } catch (...) {
      // Nothing may escape a std::thread; a result that cannot be delivered is dropped.
    }
  }
}

void HybridDocumentDetector::analyze(const Input& in, FrameResult& out) {
  out.timings = DetectionTimings(0, 0, 0);
  ::rnscanner::Detection d{};
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!model_) return setFailure(out, "no model is loaded: call configure() first");
    Model& model = *model_;

    auto start = Clock::now();
    const ::rnscanner::InputTransform toImage = ::rnscanner::preprocess(
        in.image, in.rotation,
        in.crop ? *in.crop : (model.cropToVisibleRegion ? in.bounds : kWholeImage), model.input,
        model.session->input());
    out.timings.preprocessMs = msSince(start);

    start = Clock::now();
    if (auto error = model.session->run()) {
      out.timings.inferMs = msSince(start);
      return setFailure(out, "ONNX Runtime: " + *error);
    }
    out.timings.inferMs = msSince(start);

    start = Clock::now();
    d = ::rnscanner::decodeHeatmaps(model.session->output(), model.heatmapHeight,
                                    model.heatmapWidth, model.threshold, toImage);
    out.timings.decodeMs = msSince(start);
  }

  const auto& p = d.quad.p;
  out.found = d.found;
  // Only a found quad is reported: the corners of weak or invalid peaks (often a crossed shape)
  // would be drawn by mistake. `peaks` still shows how close the model came.
  out.quad = d.found ? QuadOrNull(std::tuple<Point, Point, Point, Point>(
                           Point(p[0].x, p[0].y), Point(p[1].x, p[1].y), Point(p[2].x, p[2].y),
                           Point(p[3].x, p[3].y)))
                     : QuadOrNull(nitro::null);
  out.confidence = d.confidence;
  out.peaks.resize(4);  // within the capacity after the first result: no allocation
  std::copy(d.peaks.begin(), d.peaks.end(), out.peaks.begin());
  out.error.reset();

  const bool sideways = isSideways(in.rotation);
  const float aspect = sideways ? static_cast<float>(in.image.height) / in.image.width
                                : static_cast<float>(in.image.width) / in.image.height;
  if (d.found) {
    const ::rnscanner::QuadMetrics m =
        ::rnscanner::measureQuad(d.quad, aspect, kEdgeMargin, in.bounds);
    out.metrics = MetricsOrNull(QuadMetrics(m.coverage, m.maxAngleDevDeg, m.touchesEdge));
  } else {
    out.metrics = MetricsOrNull(nitro::null);
  }
  // The pixels the quality checks are about: the page when one was found, else what the user sees.
  const ::rnscanner::Rect region = d.found ? intersect(boundingBox(d.quad), in.bounds) : in.bounds;
  const ::rnscanner::Photometrics ph =
      ::rnscanner::measureLuma(in.luma, in.image.width, in.image.height, in.rotation, region);
  out.photo = Photometrics(ph.brightness, ph.glare, ph.sharpness);
}

FrameResult HybridDocumentDetector::detect(margelo::nitro::image::HybridImageSpec& image,
                                           const std::optional<Rect>& crop) {
  ::rnscanner::Rect fed = kWholeImage;
  if (crop) {
    if (!std::isfinite(crop->x) || !std::isfinite(crop->y) || !std::isfinite(crop->w) ||
        !std::isfinite(crop->h)) {
      return failure("the crop needs finite values");
    }
    fed = intersect({static_cast<float>(crop->x), static_cast<float>(crop->y),
                     static_cast<float>(crop->w), static_cast<float>(crop->h)},
                    kWholeImage);
    if (!(fed.w > 0 && fed.h > 0)) return failure("the crop does not overlap the image");
  }
  ImagePixels pixels;
  if (auto error = readPixels(image, pixels)) return failure(std::move(*error));
  const ::rnscanner::ImageView& view = pixels.view;
  const int width = view.width, height = view.height;
  const size_t rowStride = static_cast<size_t>(view.planes[0].rowStride);
  const uint8_t* data = view.planes[0].data;
  const FrameInfo info(width, height, 0, 0, false);

  // Luma for the photometrics: BT.601 with the integer weights of the web build
  // (rns_measure_luma in cpp/core/wasm/exports.cpp), so both give the same numbers.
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

  FrameResult result;
  result.frame = info;
  // The pixels are taken as upright (R0). Metrics and photometrics are about the whole image; the
  // model sees `fed`. preprocess reads the crop in place: no copy of the image.
  analyze({view, ::rnscanner::Rotation::R0, kWholeImage, {luma.data(), width, 1}, fed}, result);
  return result;
}

}  // namespace margelo::nitro::rnscanner
