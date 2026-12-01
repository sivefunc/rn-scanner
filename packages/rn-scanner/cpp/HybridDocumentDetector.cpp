#include "HybridDocumentDetector.hpp"

#include <chrono>
#include <cmath>
#include <optional>
#include <rnscanner/decode.hpp>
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

using QuadOrNull = std::variant<nitro::NullType, std::tuple<Point, Point, Point, Point>>;

DetectionResult failure(std::string message,
                        const DetectionTimings& timings = DetectionTimings(0, 0, 0)) {
  return DetectionResult(false, QuadOrNull(nitro::null), 0.0, {}, std::move(message), timings);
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

}  // namespace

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

    // Swapped in under the lock; the previous model is freed after it, outside.
    std::lock_guard<std::mutex> lock(self->mutex_);
    std::swap(self->model_, loaded);
  });
}

std::shared_ptr<Promise<DetectionResult>> HybridDocumentDetector::detectImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image) {
  auto self = shared_cast<HybridDocumentDetector>();
  return Promise<DetectionResult>::async([self, image] { return self->detect(*image); });
}

void HybridDocumentDetector::release() {
  std::unique_ptr<Model> old;
  std::lock_guard<std::mutex> lock(mutex_);
  std::swap(model_, old);
}

DetectionResult HybridDocumentDetector::detect(margelo::nitro::image::HybridImageSpec& image) {
  // false: a copy in CPU memory, never a HardwareBuffer (which has no plain pointer).
  margelo::nitro::image::RawPixelData pixels;
  const uint8_t* data = nullptr;
  size_t size = 0;
  std::string readError;
  withJvm([&] {
    try {
      pixels = image.toRawPixelData(false);
      data = pixels.buffer->data();
      size = pixels.buffer->size();
    } catch (const std::exception& e) {
      readError = e.what();
    }
  });
  if (!readError.empty()) return failure("cannot read the image's pixels: " + readError);

  ::rnscanner::PixelFormat format;
  switch (pixels.pixelFormat) {
    case margelo::nitro::image::PixelFormat::RGBA:
      format = ::rnscanner::PixelFormat::Rgba8;
      break;
    case margelo::nitro::image::PixelFormat::BGRA:
      format = ::rnscanner::PixelFormat::Bgra8;
      break;
    default:
      return failure("unsupported pixel format: only RGBA and BGRA images are read");
  }
  if (!(pixels.width >= 1 && pixels.height >= 1) || data == nullptr) {
    return failure("the image is empty");
  }
  const int width = static_cast<int>(pixels.width);
  const int height = static_cast<int>(pixels.height);
  // RawPixelData has no row stride. Both platforms return rows of 4 * width bytes (Android:
  // Bitmap.copyPixelsToBuffer; iOS: bytesPerRow = 4 * width); dividing the size by the height
  // also reads padded rows correctly.
  const size_t rowStride = size / static_cast<size_t>(height);
  if (rowStride < static_cast<size_t>(width) * 4) {
    return failure("the pixel buffer is smaller than width * height * 4 bytes");
  }
  const ::rnscanner::ImageView view{
      format, width, height, {{data, static_cast<int>(rowStride), 4}, {}, {}}};

  std::lock_guard<std::mutex> lock(mutex_);
  if (!model_) return failure("no model is loaded: call configure() first");
  Model& model = *model_;
  DetectionTimings timings{0, 0, 0};

  auto start = Clock::now();
  // The pixels are taken as upright (R0) and the whole image is the crop.
  const ::rnscanner::InputTransform toImage = ::rnscanner::preprocess(
      view, ::rnscanner::Rotation::R0, {0, 0, 1, 1}, model.input, model.session->input());
  timings.preprocessMs = msSince(start);

  start = Clock::now();
  if (auto error = model.session->run()) {
    timings.inferMs = msSince(start);
    return failure("ONNX Runtime: " + *error, timings);
  }
  timings.inferMs = msSince(start);

  start = Clock::now();
  const ::rnscanner::Detection d = ::rnscanner::decodeHeatmaps(
      model.session->output(), model.heatmapHeight, model.heatmapWidth, model.threshold, toImage);
  timings.decodeMs = msSince(start);

  const auto& p = d.quad.p;
  return DetectionResult(d.found,
                         QuadOrNull(std::tuple<Point, Point, Point, Point>(
                             Point(p[0].x, p[0].y), Point(p[1].x, p[1].y), Point(p[2].x, p[2].y),
                             Point(p[3].x, p[3].y))),
                         d.confidence, {d.peaks[0], d.peaks[1], d.peaks[2], d.peaks[3]},
                         std::nullopt, timings);
}

}  // namespace margelo::nitro::rnscanner
