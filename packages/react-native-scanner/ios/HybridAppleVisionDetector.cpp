#include "HybridAppleVisionDetector.hpp"

#include <algorithm>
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
// found.
bool report(const ::rnscanner::VisionAnswer& a, float minConfidence, FrameResult& out) {
  out.confidence = a.confidence;
  // Vision has one score for the page, no per-corner one.
  out.peaks.resize(4);  // frames: within the capacity FrameWorker reserved, no allocation
  std::fill(out.peaks.begin(), out.peaks.end(), a.confidence);
  return a.any && a.confidence >= minConfidence && ::rnscanner::isValidQuad(a.quad);
}

}  // namespace

HybridAppleVisionDetector::~HybridAppleVisionDetector() { frames_.stop(); }

void HybridAppleVisionDetector::start(double minConfidence) {
  if (!(minConfidence >= 0 && minConfidence <= 1)) {
    throw std::invalid_argument("minConfidence must be between 0 and 1");
  }
  minConfidence_.store(static_cast<float>(minConfidence));
  frames_.start([this] {
    // Made on the worker's thread and used only by it, for every frame.
    ::rnscanner::VisionFrameDetector vision;
    frames_.run([&](const ::rnscanner::FrameMailbox::Slot& slot, const ::rnscanner::Rect& visible,
                    FrameResult& out) {
      const ::rnscanner::AdaptedFrame& f = slot.frame;
      ::rnscanner::VisionAnswer a;
      // Vision turns the frame upright itself, so its corners are in the upright frame.
      auto error =
          vision.detect(f.image, f.rotation, a, out.timings.preprocessMs, out.timings.inferMs);
      if (error) return setFailure(out, std::move(*error));
      auto start = Clock::now();
      const bool found = report(a, minConfidence_.load(), out);
      out.timings.decodeMs = msSince(start);
      start = Clock::now();
      measureDetection(found, a.quad, f.image.width, f.image.height, f.rotation, visible,
                       f.image.planes[0], lumaRangeOf(slot), out);
      out.timings.measureMs = msSince(start);
    });
  });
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
      const bool found = report(a, self->minConfidence_.load(), result);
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
  return frames_.offer(frame);
}

void HybridAppleVisionDetector::setOnResult(
    const std::function<void(const FrameResult&)>& onResult) {
  frames_.setOnResult(onResult);
}

void HybridAppleVisionDetector::setVisibleRegion(const Rect& region) {
  frames_.setVisibleRegion(region);
}

void HybridAppleVisionDetector::release() { frames_.stop(); }

}  // namespace margelo::nitro::rnscanner
