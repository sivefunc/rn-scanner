// The native document detector exposed to JavaScript as `DocumentDetector`.
#pragma once

#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <rnscanner/decode.hpp>
#include <rnscanner/luma.hpp>
#include <rnscanner/preprocess.hpp>
#include <rnscanner/types.hpp>
#include <string>
#include <thread>

#include "FallbackPolicy.hpp"
#include "FrameMailbox.hpp"
#include "HybridDocumentDetectorSpec.hpp"
#include "LoadGate.hpp"
#include "OrtSession.hpp"
#include "detectorCommon.hpp"

namespace margelo::nitro::rnscanner {

/// C++ implementation of the `DocumentDetector` Nitro spec (`src/specs/DocumentDetector.nitro.ts`),
/// created from JavaScript by `createDocumentDetector()`, `loadDetector()` or
/// `useDocumentDetector()`. Default-constructible, as Nitro autolinking requires.
///
/// Threading: every member may be called from any thread. `configure`, `detectImage` and
/// `warpImage` run on Nitro's thread pool. Camera frames go from `enqueue` (camera thread) through
/// a one-slot mailbox to a worker `std::thread`, started by `configure` and joined by `release` and
/// the destructor. Detections hold a mutex, so they run one at a time over the models' tensors.
/// With a fallback model, camera frames choose the model by a `FallbackPolicy` (under the same
/// mutex); still images try the fallback when the main model finds nothing.
/// Model loads are ordered by a `LoadGate`: only the newest `configure` commits, none after a
/// `release`, and each commit or release swaps the model and starts or stops the worker as one
/// step.
///
/// Inside this namespace `rnscanner::` names this namespace, not the core's: refer to the core as
/// `::rnscanner::`.
class HybridDocumentDetector : public HybridDocumentDetectorSpec {
 public:
  HybridDocumentDetector() : HybridObject(TAG) {}
  ~HybridDocumentDetector() override;

  /// Version of the C++ core compiled into this module (`RNSCANNER_CORE_VERSION`).
  std::string getCoreVersion() override;

  /// Whether CoreML runs the main model or parts of it (`OrtSession::usesCoreML`); false with no
  /// model loaded. Never waits for a detection.
  bool getUsesCoreML() override;

  /// Loads `modelPath` with the tensors `model` describes, and the fallback model when one is
  /// given, off the calling thread; replaces the models loaded before, then starts the frame worker
  /// if it is not running. The promise rejects with the reason when a model cannot be loaded (its
  /// tensors' fixed sizes must match its description) or `afterMisses` is not a whole number from
  /// 1, and when a later `configure` or a `release` came first: no further model is loaded then,
  /// and models that finish loading late never replace newer ones. On a rejection the models
  /// loaded before stay.
  std::shared_ptr<Promise<void>> configure(
      const DetectorModel& model, const std::string& modelPath,
      const std::optional<DetectorFallback>& fallback) override;

  /// Detects the document in an upright image, off the calling thread, feeding the model `crop`
  /// (normalized, clamped to the image) or the whole image; then the fallback model, if there is
  /// one and the main model found nothing. Never rejects.
  std::shared_ptr<Promise<FrameResult>> detectImage(
      const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
      const std::optional<Rect>& crop) override;

  /// Straightens the quad of an upright image into a new RGBA buffer and applies the filter, on
  /// Nitro's thread pool. Needs no model and takes no lock. Rejects when the pixels cannot be read
  /// or the quad is not valid.
  std::shared_ptr<Promise<WarpedImage>> warpImage(
      const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image,
      const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter) override;

  /// Camera thread: copies the frame's planes into the mailbox unless it is busy or closed.
  /// Returns whether the frame was taken. Does not throw.
  bool enqueue(const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame) override;

  /// Stores the function that receives every frame result (called from the worker; Nitro runs it
  /// on the JS thread that passed it).
  void setOnResult(const std::function<void(const FrameResult&)>& onResult) override;

  /// Sets the visible part of the upright frame, normalized. Throws std::invalid_argument for a
  /// non-finite value or a non-positive size (also once converted to float).
  void setVisibleRegion(const Rect& region) override;

  /// Stops and joins the frame worker, then frees the models and their tensors. A `configure`
  /// still loading then commits nothing.
  void release() override;

 private:
  /// A loaded model: its session plus what the core needs to feed it and read its output.
  struct Model {
    std::unique_ptr<OrtSession> session;
    ::rnscanner::InputSpec input;
    /// True for a `coords` model (session output 0 the 8 corner values, output 1 the presence
    /// when `hasPresence`); false for `heatmap` (session output 0 the heatmaps).
    bool coords;
    int heatmapHeight;  ///< heatmap only
    int heatmapWidth;   ///< heatmap only
    /// Lowest heatmap peak, or lowest presence of a `coords` model.
    float threshold;
    bool hasPresence;                ///< coords only
    ::rnscanner::CornerOrder order;  ///< coords only
    bool yx;                         ///< coords only
    bool cropToVisibleRegion;
  };

  /// What one detection runs on: the stored image, its upright turn, the visible region (fed to
  /// the model when its manifest says so, and what metrics are measured against) and the luma
  /// plane photometrics read (same size and orientation as `image`).
  struct Input {
    const ::rnscanner::ImageView& image;
    ::rnscanner::Rotation rotation;
    ::rnscanner::Rect bounds;
    ::rnscanner::Plane luma;
    ::rnscanner::LumaRange range = ::rnscanner::LumaRange::Full;
    /// What the model sees; unset: `bounds` if the manifest crops to the visible region, else the
    /// whole image.
    std::optional<::rnscanner::Rect> crop = std::nullopt;
  };

  /// Loads one model (session and tensors) as `model` describes it. Throws when it cannot.
  static std::unique_ptr<Model> load(const DetectorModel& model, const std::string& modelPath);

  /// `detectImage` on its own thread; `start` is when it was called.
  FrameResult detect(margelo::nitro::image::HybridImageSpec& image, const std::optional<Rect>& crop,
                     Clock::time_point start);
  /// Runs the model or models and the measurements on `in`, writing every field of `out` but
  /// `frame`, and adding the time of its steps to `out.timings`, which the caller starts
  /// (`startTimings`). A camera frame (`cameraFrame`) picks the models by `policy_` and updates it;
  /// a still image runs the fallback only when the main model finds nothing. Locks `mutex_`.
  /// Allocation-free once `out.peaks` has a capacity of 4 (error results allocate).
  void analyze(const Input& in, FrameResult& out, bool cameraFrame);
  /// Preprocesses `in` for `model`, runs it and decodes its output into `d`, adding the time of
  /// each step to `timings`. Under `mutex_`. Returns the error message when the run fails;
  /// allocation-free otherwise.
  static std::optional<std::string> run(Model& model, const Input& in, ::rnscanner::Detection& d,
                                        DetectionTimings& timings);
  /// Under `loads_`: opens the mailbox and starts the worker unless it runs; on failure leaves
  /// both closed and throws.
  void startWorker();
  /// Under `loads_`, or from the destructor: closes the mailbox and joins the worker.
  void stopWorker();
  void runWorker();

  std::mutex mutex_;  // guards model_, fallback_, policy_ and the use of the models' tensors
  std::unique_ptr<Model> model_;
  std::unique_ptr<Model> fallback_;  // null without a fallback model
  // Written with model_, read without the mutex: a detection holds that one for its whole run.
  std::atomic<bool> usesCoreML_{false};
  ::rnscanner::FallbackPolicy policy_;

  std::mutex settingsMutex_;  // guards onResult_ and visibleRegion_
  // A shared_ptr, so the worker takes a reference per frame without copying the function.
  std::shared_ptr<const std::function<void(const FrameResult&)>> onResult_;
  ::rnscanner::Rect visibleRegion_{0.f, 0.f, 1.f, 1.f};

  ::rnscanner::LoadGate loads_;  // orders configure commits and release; guards worker_
  std::thread worker_;
  ::rnscanner::FrameMailbox mailbox_;
  FrameResult frameResult_;  // the worker's result, filled in place for every frame
};

}  // namespace margelo::nitro::rnscanner
