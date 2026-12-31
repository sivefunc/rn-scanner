// When the native detector runs its fallback model on camera frames. The web detector has the same
// machine in TypeScript (src/logic/fallback.ts), checked against the same cases.
#pragma once

#include <algorithm>
#include <climits>
#include <cmath>
#include <stdexcept>

namespace rnscanner {

/// `afterMisses` of the JavaScript API as the `n` of a `FallbackPolicy`. Accepts what the web
/// detector accepts (`createFallbackPolicy` in src/logic/fallback.ts): any whole number from 1.
/// Values above INT_MAX count as INT_MAX, a number of frames no session reaches. Throws
/// std::invalid_argument for anything else.
inline int afterMissesCount(double value) {
  if (!(value >= 1) || !std::isfinite(value) || std::floor(value) != value) {
    throw std::invalid_argument("afterMisses must be a whole number of at least 1");
  }
  return static_cast<int>(std::min(value, static_cast<double>(INT_MAX)));
}

/// Which model runs on each camera frame of a detector with a fallback (`FallbackModel` of the
/// JavaScript API). `n` is `afterMisses`. It switches by the rule documented on the
/// `FallbackPolicy` interface of src/logic/fallback.ts.
///
/// Two ints and a flag; no allocation, no exception. Not thread-safe: the detector uses it under
/// its model mutex. Still images do not use it.
class FallbackPolicy {
 public:
  /// A policy on the main model, counter 0; `afterMisses` is at least 1 (`afterMissesCount`).
  explicit FallbackPolicy(int afterMisses = 1) : n_(afterMisses) {}

  /// True when the next frame goes to the fallback model.
  bool onFallback() const { return onFallback_; }

  /// Reports whether the main model found the page on a frame. Returns true when the fallback must
  /// run on the same frame (then report its result with `fallback`).
  bool main(bool found) {
    if (found) {
      count_ = 0;
      return false;
    }
    ++count_;
    return count_ >= n_;
  }

  /// Reports whether the fallback model found the page on a frame.
  void fallback(bool found) {
    if (!found) {
      onFallback_ = false;
      count_ = 0;
    } else if (!onFallback_) {
      onFallback_ = true;
      count_ = 0;
    } else if (++count_ >= n_) {
      onFallback_ = false;
      count_ = n_ - 1;
    }
  }

 private:
  int n_;
  int count_ = 0;
  bool onFallback_ = false;
};

}  // namespace rnscanner
