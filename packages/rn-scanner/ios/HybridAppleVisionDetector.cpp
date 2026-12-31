#include "HybridAppleVisionDetector.hpp"

#include <algorithm>
#include <cmath>
#include <rnscanner/geometry.hpp>
#include <stdexcept>
#include <string>
#include <utility>
#include <variant>
#include <vector>

#include "detectorCommon.hpp"
#include "visionRunner.hpp"

namespace margelo::nitro::rnscanner {
namespace {

// Fills `confidence` and `peaks` of `out` from Vision's answer and says whether the page counts as
// found. `aspect` is the upright image's width divided by its height.
bool report(const ::rnscanner::VisionAnswer& a, float minConfidence, float aspect,
            FrameResult& out) {
  out.confidence = a.confidence;
  // Vision has one score for the page, no per-corner one.
  out.peaks.resize(4);  // frames: within the capacity start() reserved, no allocation
  std::fill(out.peaks.begin(), out.peaks.end(), a.confidence);
  return a.any && a.confidence >= minConfidence && ::rnscanner::isValidQuad(a.quad, aspect);
}

}  // namespace

HybridAppleVisionDetector::~HybridAppleVisionDetector() { stopWorker(); }

void HybridAppleVisionDetector::start(double minConfidence) {
  if (!(minConfidence >= 0 && minConfidence <= 1)) {
    throw std::invalid_argument("minConfidence must be between 0 and 1");
  }
  minConfidence_.store(static_cast<float>(minConfidence));
  std::lock_guard<std::mutex> lock(workerMutex_);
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

std::shared_ptr<Promise<FrameResult>> HybridAppleVisionDetector::detectImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
    const std::optional<Rect>& crop) {
  auto self = shared_cast<HybridAppleVisionDetector>();
  const auto called = Clock::now();
  return Promise<FrameResult>::async([self, image, crop, called] {
    return stillResult(called, [&]() -> FrameResult {
      const auto clamped = clampCrop(crop);
      if (const auto* error = std::get_if<std::string>(&clamped)) return failure(*error);
      auto start = Clock::now();
      ImagePixels pixels;
      if (auto error = readPixels(*image, pixels)) return failure(std::move(*error));
      const double copyMs = msSince(start);
      const ::rnscanner::ImageView& view = pixels.view;

      FrameResult result;
      result.frame = FrameInfo(view.width, view.height, 0, 0, false);
      result.timings = startTimings(called, copyMs);
      // The pixels are taken as upright, as by DocumentDetector (warpImage reads the same ones).
      // Wrapping them for Vision is part of the request, so preprocessMs stays 0.
      start = Clock::now();
      ::rnscanner::VisionAnswer a;
      auto error = ::rnscanner::visionDetectStill(view, std::get<::rnscanner::Rect>(clamped), a);
      result.timings.inferMs = msSince(start);
      if (error) {
        setFailure(result, std::move(*error));
        return result;
      }
      start = Clock::now();
      const bool found = report(a, self->minConfidence_.load(),
                                static_cast<float>(view.width) / view.height, result);
      result.timings.decodeMs = msSince(start);

      start = Clock::now();
      const std::vector<uint8_t> luma = lumaOf(view);
      measureDetection(found, a.quad, view.width, view.height, ::rnscanner::Rotation::R0,
                       kWholeImage, {luma.data(), view.width, 1}, ::rnscanner::LumaRange::Full,
                       result);
      result.timings.measureMs = msSince(start);
      return result;
    });
  });
}

std::shared_ptr<Promise<WarpedImage>> HybridAppleVisionDetector::warpImage(
    const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
    const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) {
  return Promise<WarpedImage>::async([image, quad, filter] { return warp(*image, quad, filter); });
}

bool HybridAppleVisionDetector::enqueue(
    const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame) {
  // Camera thread, inside the frame output's worklet: the same copy as DocumentDetector's.
  return mailbox_.offer(
      [&frame](::rnscanner::FrameMailbox::Slot& slot) { return copyFrame(*frame, slot); });
}

void HybridAppleVisionDetector::setOnResult(
    const std::function<void(const FrameResult&)>& onResult) {
  auto stored = std::make_shared<const std::function<void(const FrameResult&)>>(onResult);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  onResult_ = std::move(stored);
}

void HybridAppleVisionDetector::setVisibleRegion(const Rect& region) {
  const ::rnscanner::Rect r = toVisibleRegion(region);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  visibleRegion_ = r;
}

void HybridAppleVisionDetector::release() { stopWorker(); }

void HybridAppleVisionDetector::stopWorker() {
  std::lock_guard<std::mutex> lock(workerMutex_);
  if (!worker_.joinable()) return;
  mailbox_.close();
  worker_.join();
}

void HybridAppleVisionDetector::runWorker() {
  nameThisThread("rnscanner");
  // Made on this thread and used only by it, for every frame.
  ::rnscanner::VisionFrameDetector vision;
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
      FrameResult& out = frameResult_;
      out.timings = startTimings(slot->startedAt, slot->copyMs);
      out.frame = frameInfoOf(*slot);
      ::rnscanner::VisionAnswer a;
      double copyMs = 0, visionMs = 0;
      // Vision turns the frame upright itself, so its corners are in the upright frame.
      if (auto error = vision.detect(f.image, f.rotation, a, copyMs, visionMs)) {
        setFailure(out, std::move(*error));
      } else {
        auto start = Clock::now();
        const bool found =
            report(a, minConfidence_.load(),
                   static_cast<float>(out.frame.width) / static_cast<float>(out.frame.height), out);
        out.timings.decodeMs = msSince(start);
        start = Clock::now();
        measureDetection(
            found, a.quad, f.image.width, f.image.height, f.rotation, visible, f.image.planes[0],
            slot->videoRange ? ::rnscanner::LumaRange::Video : ::rnscanner::LumaRange::Full, out);
        out.timings.measureMs = msSince(start);
      }
      out.timings.preprocessMs = copyMs;
      out.timings.inferMs = visionMs;
      out.timings.totalMs = msSince(slot->startedAt);
      analyzed = true;
    } catch (...) {
      // Nothing may escape a std::thread. An analysis that throws (an error result that cannot
      // allocate its message) drops this frame; the slot is freed below all the same.
    }
    mailbox_.done();
    if (!analyzed || !onResult || !*onResult) continue;
    try {
      // Nitro copies the result into the call it queues for the JS thread (JSCallback.hpp).
      (*onResult)(frameResult_);
    } catch (...) {
      // Nothing may escape a std::thread; a result that cannot be delivered is dropped.
    }
  }
}

}  // namespace margelo::nitro::rnscanner
