// The native document detector exposed to JavaScript as `DocumentDetector`.
#pragma once

#include <string>

#include "HybridDocumentDetectorSpec.hpp"

namespace margelo::nitro::rnscanner {

/// C++ implementation of the `DocumentDetector` Nitro spec (`src/specs/DocumentDetector.nitro.ts`),
/// created from JavaScript by `createDocumentDetector()`. Default-constructible, as Nitro
/// autolinking requires. Holds no state yet; safe to call from any thread.
///
/// Inside this namespace `rnscanner::` names this namespace, not the core's: refer to the core as
/// `::rnscanner::`.
class HybridDocumentDetector : public HybridDocumentDetectorSpec {
 public:
  HybridDocumentDetector() : HybridObject(TAG) {}

  /// Version of the C++ core compiled into this module (`RNSCANNER_CORE_VERSION`).
  std::string getCoreVersion() override;
};

}  // namespace margelo::nitro::rnscanner
