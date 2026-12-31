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

// `cornerOrder` of a `coords` model: the place of each of its four corners. The manifest refuses
// anything but a permutation; decodeCoords refuses one too, so this only checks the count.
::rnscanner::CornerOrder toCore(const std::vector<Corner>& order) {
  if (order.size() != 4) throw std::invalid_argument("cornerOrder must have 4 corners");
  ::rnscanner::CornerOrder out{};
  for (size_t i = 0; i < 4; ++i) {
    switch (order[i]) {
      case Corner::TL:
        out[i] = ::rnscanner::Corner::TL;
        break;
      case Corner::TR:
        out[i] = ::rnscanner::Corner::TR;
        break;
      case Corner::BR:
        out[i] = ::rnscanner::Corner::BR;
        break;
      case Corner::BL:
        out[i] = ::rnscanner::Corner::BL;
        break;
    }
  }
  return out;
}

}  // namespace

HybridDocumentDetector::~HybridDocumentDetector() {
  loads_.invalidate([this] { stopWorker(); });
}

std::string HybridDocumentDetector::getCoreVersion() { return RNSCANNER_CORE_VERSION; }

bool HybridDocumentDetector::getUsesCoreML() { return usesCoreML_; }

std::unique_ptr<HybridDocumentDetector::Model> HybridDocumentDetector::load(
    const DetectorModel& model, const std::string& modelPath) {
  auto loaded = std::make_unique<Model>();
  loaded->input = toCore(model.input);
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
  // The output shapes each kind accepts, as the web detector's (modelShapes in
  // src/web/engine.ts).
  loaded->coords = model.outputKind == OutputKind::COORDS;
  if (loaded->coords) {
    loaded->order = toCore(model.cornerOrder);
    loaded->yx = model.yx;
    loaded->hasPresence = model.presenceName.has_value();
    spec.outputs.push_back({model.outputName, {{1, 8}, {1, 4, 2}}});
    if (loaded->hasPresence) spec.outputs.push_back({*model.presenceName, {{1, 1}, {1}}});
  } else {
    loaded->heatmapHeight = positiveInt(model.outputHeight, "outputHeight");
    loaded->heatmapWidth = positiveInt(model.outputWidth, "outputWidth");
    spec.outputs.push_back(
        {model.outputName, {{1, 4, loaded->heatmapHeight, loaded->heatmapWidth}}});
  }
  spec.intraOpThreads = positiveInt(model.threads, "threads");
  spec.coreML = model.coreML;
  loaded->session = std::make_unique<OrtSession>(modelPath, std::move(spec));
  return loaded;
}

std::shared_ptr<Promise<void>> HybridDocumentDetector::configure(
    const DetectorModel& model, const std::string& modelPath,
    const std::optional<DetectorFallback>& fallback) {
  auto self = shared_cast<HybridDocumentDetector>();
  // Taken now, on the caller's thread, so the newest call is the one JavaScript made last.
  const ::rnscanner::LoadGate::Ticket ticket = loads_.begin();
  return Promise<void>::async([self, model, modelPath, fallback, ticket] {
    // Refused before any model is loaded, as the web detector does.
    ::rnscanner::FallbackPolicy policy;
    if (fallback) {
      policy = ::rnscanner::FallbackPolicy(::rnscanner::afterMissesCount(fallback->afterMisses));
    }
    const auto superseded = [] {
      return std::runtime_error("superseded by a later configure() or release()");
    };
    // Checked before each model: whatever a superseded call loads is thrown away.
    if (!self->loads_.current(ticket)) throw superseded();
    std::unique_ptr<Model> loaded = load(model, modelPath);
    // The second session is loaded only when a fallback is set: it costs its own memory.
    std::unique_ptr<Model> loadedFallback;
    if (fallback) {
      if (!self->loads_.current(ticket)) throw superseded();
      loadedFallback = load(fallback->model, fallback->modelPath);
    }

    // Swapped in, and the worker started, only if no configure or release came since. Whatever
    // `loaded` and `loadedFallback` hold afterwards (the previous models, or these when stale) is
    // freed outside the locks, when this function returns.
    const bool current = self->loads_.commit(ticket, [&] {
      const auto swapAll = [&] {
        std::lock_guard<std::mutex> lock(self->mutex_);
        std::swap(self->model_, loaded);
        std::swap(self->fallback_, loadedFallback);
        std::swap(self->policy_, policy);
        self->usesCoreML_ = self->model_ && self->model_->session->usesCoreML();
      };
      swapAll();
      try {
        self->startWorker();
      } catch (...) {
        swapAll();  // the previous models back
        throw;
      }
    });
    if (!current) throw superseded();
  });
}

std::shared_ptr<Promise<FrameResult>> HybridDocumentDetector::detectImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
    const std::optional<Rect>& crop) {
  auto self = shared_cast<HybridDocumentDetector>();
  const auto start = Clock::now();
  return Promise<FrameResult>::async([self, image, crop, start] {
    return stillResult(start, [&] { return self->detect(*image, crop, start); });
  });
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
  const ::rnscanner::Rect r = toVisibleRegion(region);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  visibleRegion_ = r;
}

void HybridDocumentDetector::release() {
  std::unique_ptr<Model> old, oldFallback;
  loads_.invalidate([&] {
    // The worker is joined without `mutex_` held: it takes it for every frame.
    stopWorker();
    std::lock_guard<std::mutex> lock(mutex_);
    std::swap(model_, old);
    std::swap(fallback_, oldFallback);
    usesCoreML_ = false;
  });
}

void HybridDocumentDetector::startWorker() {
  if (worker_.joinable()) return;
  // Within this capacity the worker's results never allocate for their peaks.
  frameResult_.peaks.reserve(4);
  mailbox_.open();
  try {
    worker_ = std::thread([this] { runWorker(); });
  } catch (...) {
    mailbox_.close();  // no worker: offers would be accepted and never processed
    throw;
  }
}

void HybridDocumentDetector::stopWorker() {
  if (!worker_.joinable()) return;
  mailbox_.close();
  worker_.join();
}

void HybridDocumentDetector::runWorker() {
  // A plain std::thread: never attached to the JVM, so the garbage collector never waits for it.
  nameThisThread("rnscanner");
  while (::rnscanner::FrameMailbox::Slot* slot = mailbox_.take()) {
    std::shared_ptr<const std::function<void(const FrameResult&)>> onResult;
    bool analyzed = false;
    try {
      ::rnscanner::Rect visible;
      {
        std::lock_guard<std::mutex> lock(settingsMutex_);
        onResult = onResult_;
        visible = visibleRegion_;
      }
      const ::rnscanner::AdaptedFrame& f = slot->frame;
      const auto range =
          slot->videoRange ? ::rnscanner::LumaRange::Video : ::rnscanner::LumaRange::Full;
      frameResult_.timings = startTimings(slot->startedAt, slot->copyMs);
      analyze({f.image, f.rotation, visible, f.image.planes[0], range}, frameResult_, true);
      frameResult_.frame = frameInfoOf(*slot);
      frameResult_.timings.totalMs = msSince(slot->startedAt);
      analyzed = true;
    } catch (...) {
      // Nothing may escape a std::thread. An analysis that throws (an error result that cannot
      // allocate its message) drops this frame; the slot is freed below all the same.
    }
    mailbox_.done();
    if (!analyzed || !onResult || !*onResult) continue;
    try {
      // Nitro copies the result into the call it queues for the JS thread: the one per-frame
      // allocation, outside our code (JSCallback.hpp).
      (*onResult)(frameResult_);
    } catch (...) {
      // Nothing may escape a std::thread; a result that cannot be delivered is dropped.
    }
  }
}

std::optional<std::string> HybridDocumentDetector::run(Model& model, const Input& in,
                                                       ::rnscanner::Detection& d,
                                                       DetectionTimings& timings) {
  auto start = Clock::now();
  const ::rnscanner::InputTransform toImage = ::rnscanner::preprocess(
      in.image, in.rotation,
      in.crop ? *in.crop : (model.cropToVisibleRegion ? in.bounds : kWholeImage), model.input,
      model.session->input());
  timings.preprocessMs += msSince(start);

  start = Clock::now();
  if (auto error = model.session->run()) {
    timings.inferMs += msSince(start);
    return "ONNX Runtime: " + *error;
  }
  timings.inferMs += msSince(start);

  start = Clock::now();
  const OrtSession& session = *model.session;
  d = model.coords ? ::rnscanner::decodeCoords(session.output(0),
                                               model.hasPresence ? session.output(1) : nullptr,
                                               model.threshold, model.order, model.yx, toImage)
                   : ::rnscanner::decodeHeatmaps(session.output(0), model.heatmapHeight,
                                                 model.heatmapWidth, model.threshold, toImage);
  timings.decodeMs += msSince(start);
  return std::nullopt;
}

void HybridDocumentDetector::analyze(const Input& in, FrameResult& out, bool cameraFrame) {
  ::rnscanner::Detection d{};
  bool byFallback = false;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!model_) return setFailure(out, "no model is loaded: call configure() first");

    // Camera frames go where the policy says; a still image starts with the main model. A failed
    // run of the main model leaves the policy as it was; a failed run of the fallback counts as a
    // miss, so the next frame goes back to the main model instead of to a fallback that may fail
    // on every frame. The web detector does the same (src/web/engine.ts `analyze`).
    byFallback = fallback_ && cameraFrame && policy_.onFallback();
    if (auto error = run(byFallback ? *fallback_ : *model_, in, d, out.timings)) {
      if (byFallback) policy_.fallback(false);
      return setFailure(out, std::move(*error));
    }
    if (byFallback) {
      policy_.fallback(d.found);
    } else if (fallback_ && (cameraFrame ? policy_.main(d.found) : !d.found)) {
      // The fallback on the same image; its detection is the result.
      auto error = run(*fallback_, in, d, out.timings);
      if (cameraFrame) policy_.fallback(!error && d.found);
      if (error) return setFailure(out, std::move(*error));
      byFallback = true;
    }
  }

  out.confidence = d.confidence;
  out.peaks.resize(4);  // frames: within the capacity startWorker reserved, no allocation
  std::copy(d.peaks.begin(), d.peaks.end(), out.peaks.begin());
  // Only a found quad is reported; `peaks` still shows how close the model came.
  const auto start = Clock::now();
  measureDetection(d.found, d.quad, in.image.width, in.image.height, in.rotation, in.bounds,
                   in.luma, in.range, out);
  out.timings.measureMs += msSince(start);
  out.fallback = byFallback;
}

FrameResult HybridDocumentDetector::detect(margelo::nitro::image::HybridImageSpec& image,
                                           const std::optional<Rect>& crop,
                                           Clock::time_point start) {
  const auto fed = clampCrop(crop);
  if (const auto* error = std::get_if<std::string>(&fed)) return failure(*error);
  FrameResult result;
  auto step = Clock::now();
  ImagePixels pixels;
  if (auto error = readPixels(image, pixels)) return failure(std::move(*error));
  result.timings = startTimings(start, msSince(step));
  step = Clock::now();
  const ::rnscanner::ImageView& view = pixels.view;
  const std::vector<uint8_t> luma = lumaOf(view);
  result.timings.measureMs = msSince(step);

  result.frame = FrameInfo(view.width, view.height, 0, 0, false);
  // The pixels are taken as upright (R0). Metrics and photometrics are about the whole image; the
  // model sees `fed`. preprocess reads the crop in place: no copy of the image.
  analyze({view,
           ::rnscanner::Rotation::R0,
           kWholeImage,
           {luma.data(), view.width, 1},
           ::rnscanner::LumaRange::Full,
           std::get<::rnscanner::Rect>(fed)},
          result, false);
  return result;
}

}  // namespace margelo::nitro::rnscanner
