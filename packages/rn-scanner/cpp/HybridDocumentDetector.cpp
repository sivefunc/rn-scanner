#include "HybridDocumentDetector.hpp"

#include <algorithm>
#include <cmath>
#include <optional>
#include <rnscanner/decode.hpp>
#include <rnscanner/version.hpp>
#include <stdexcept>
#include <utility>
#include <variant>
#include <vector>

#include "detectorCommon.hpp"

namespace margelo::nitro::rnscanner {
namespace {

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
  return mailbox_.offer(
      [&frame](::rnscanner::FrameMailbox::Slot& slot) { return copyFrame(*frame, slot); });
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
    frameResult_.frame = frameInfoOf(*slot);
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

  out.confidence = d.confidence;
  out.peaks.resize(4);  // within the capacity after the first result: no allocation
  std::copy(d.peaks.begin(), d.peaks.end(), out.peaks.begin());
  // Only a found quad is reported; `peaks` still shows how close the model came.
  measureDetection(d.found, d.quad, in.image.width, in.image.height, in.rotation, in.bounds,
                   in.luma, out);
}

FrameResult HybridDocumentDetector::detect(margelo::nitro::image::HybridImageSpec& image,
                                           const std::optional<Rect>& crop) {
  const auto fed = clampCrop(crop);
  if (const auto* error = std::get_if<std::string>(&fed)) return failure(*error);
  ImagePixels pixels;
  if (auto error = readPixels(image, pixels)) return failure(std::move(*error));
  const ::rnscanner::ImageView& view = pixels.view;
  const std::vector<uint8_t> luma = lumaOf(view);

  FrameResult result;
  result.frame = FrameInfo(view.width, view.height, 0, 0, false);
  // The pixels are taken as upright (R0). Metrics and photometrics are about the whole image; the
  // model sees `fed`. preprocess reads the crop in place: no copy of the image.
  analyze({view,
           ::rnscanner::Rotation::R0,
           kWholeImage,
           {luma.data(), view.width, 1},
           std::get<::rnscanner::Rect>(fed)},
          result);
  return result;
}

}  // namespace margelo::nitro::rnscanner
