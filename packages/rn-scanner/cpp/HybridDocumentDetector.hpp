// The native document detector exposed to JavaScript as `DocumentDetector`.
#pragma once

#include <memory>
#include <mutex>
#include <rnscanner/preprocess.hpp>
#include <string>

#include "HybridDocumentDetectorSpec.hpp"
#include "OrtSession.hpp"

namespace margelo::nitro::rnscanner {

/// C++ implementation of the `DocumentDetector` Nitro spec (`src/specs/DocumentDetector.nitro.ts`),
/// created from JavaScript by `createDocumentDetector()` or `loadDetector()`.
/// Default-constructible, as Nitro autolinking requires.
///
/// Threading: every member may be called from any thread. `configure` and `detectImage` run on
/// Nitro's thread pool; detections hold a mutex, so they run one at a time over the model's
/// tensors, and `release` waits for a running detection to finish.
///
/// Inside this namespace `rnscanner::` names this namespace, not the core's: refer to the core as
/// `::rnscanner::`.
class HybridDocumentDetector : public HybridDocumentDetectorSpec {
 public:
  HybridDocumentDetector() : HybridObject(TAG) {}

  /// Version of the C++ core compiled into this module (`RNSCANNER_CORE_VERSION`).
  std::string getCoreVersion() override;

  /// Loads `modelPath` with the tensors `model` describes, off the calling thread; replaces the
  /// model loaded before. The promise rejects with the reason when the model cannot be loaded.
  std::shared_ptr<Promise<void>> configure(const DetectorModel& model,
                                           const std::string& modelPath) override;

  /// Detects the document in an upright image, off the calling thread. Never rejects.
  std::shared_ptr<Promise<DetectionResult>> detectImage(
      const std::shared_ptr<margelo::nitro::image::HybridImageSpec>& image) override;

  /// Frees the model and its tensors.
  void release() override;

 private:
  /// A loaded model: its session plus what the core needs to feed it and read its output.
  struct Model {
    std::unique_ptr<OrtSession> session;
    ::rnscanner::InputSpec input;
    int heatmapHeight;
    int heatmapWidth;
    float threshold;
  };

  DetectionResult detect(margelo::nitro::image::HybridImageSpec& image);

  std::mutex mutex_;  // guards model_ and the use of its tensors
  std::unique_ptr<Model> model_;
};

}  // namespace margelo::nitro::rnscanner
