// The Apple Vision document detector exposed to JavaScript as `AppleVisionDetector` (iOS only).
#pragma once

#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <rnscanner/types.hpp>
#include <string>
#include <thread>

#include "FrameMailbox.hpp"
#include "HybridAppleVisionDetectorSpec.hpp"

namespace margelo::nitro::rnscanner {

/// C++ implementation of the `AppleVisionDetector` Nitro spec
/// (`src/specs/AppleVisionDetector.nitro.ts`); Vision itself is called from Objective-C++ in
/// visionRunner.mm. Created from JavaScript by `createAppleVisionDetector()` or
/// `useAppleVisionDetector()`. Default-constructible, as Nitro autolinking requires.
///
/// Threading: every member may be called from any thread. `detectImage` and `warpImage` run on
/// Nitro's thread pool. Camera frames go from `enqueue` (camera thread) through a one-slot mailbox
/// to a worker `std::thread`, started by `start` and joined by `release` and the destructor; the
/// worker owns its `VisionFrameDetector` (request, handler and pixel buffer). Each `detectImage`
/// makes its own request, so still images and frames run side by side.
class HybridAppleVisionDetector : public HybridAppleVisionDetectorSpec {
 public:
  HybridAppleVisionDetector() : HybridObject(TAG) {}
  ~HybridAppleVisionDetector() override;

  /// Sets the confidence from which a page counts as found, then starts the frame worker if it is
  /// not running. Throws std::invalid_argument when `minConfidence` is not within 0..1.
  void start(double minConfidence) override;

  /// Detects the document in an upright image with Vision, off the calling thread, Vision seeing
  /// `crop` (normalized, clamped to the image) or the whole image. Never rejects.
  std::shared_ptr<Promise<FrameResult>> detectImage(
      const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
      const std::optional<Rect>& crop) override;

  /// The core's warp, as `HybridDocumentDetector::warpImage`, on Nitro's thread pool.
  std::shared_ptr<Promise<WarpedImage>> warpImage(
      const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
      const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) override;

  /// Camera thread: copies the frame's planes into the mailbox unless it is busy or closed.
  /// Returns whether the frame was taken. Does not throw.
  bool enqueue(const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame) override;

  /// Stores the function that receives every frame result (called from the worker; Nitro runs it
  /// on the JS thread that passed it).
  void setOnResult(const std::function<void(const FrameResult&)>& onResult) override;

  /// Sets the visible part of the upright frame, normalized, which metrics are measured against.
  /// Throws std::invalid_argument for a non-finite value or a non-positive size.
  void setVisibleRegion(const Rect& region) override;

  /// Stops and joins the frame worker.
  void release() override;

 private:
  void stopWorker();
  void runWorker();

  // Read by the worker for every frame and by detectImage; until `start`, DEFAULT_MIN_CONFIDENCE
  // of src/providers/appleVision.ts (tools/benchmark/results/calibration.json, measured on macOS).
  std::atomic<float> minConfidence_{0.8f};

  std::mutex settingsMutex_;  // guards onResult_ and visibleRegion_
  // A shared_ptr, so the worker takes a reference per frame without copying the function.
  std::shared_ptr<const std::function<void(const FrameResult&)>> onResult_;
  ::rnscanner::Rect visibleRegion_{0.f, 0.f, 1.f, 1.f};

  std::mutex workerMutex_;  // guards worker_ (start and stop)
  std::thread worker_;
  ::rnscanner::FrameMailbox mailbox_;
  FrameResult frameResult_;  // the worker's result, filled in place for every frame
};

}  // namespace margelo::nitro::rnscanner
