// When the native detector runs its fallback model on camera frames. The web detector has the same
// machine in TypeScript (src/logic/fallback.ts), checked against the same cases.
#pragma once

namespace rnscanner {

/// Which model runs on each camera frame of a detector with a fallback (`FallbackModel` of the
/// JavaScript API). `n` is `afterMisses`.
///
/// - On the main model: a frame where it finds the page sets the counter to 0. After `n` frames in
///   a row where it finds nothing, the fallback runs on the same frame (its result is the frame's);
///   if the fallback finds the page, the next frames go to the fallback, else the counter restarts
///   from 0, so the fallback runs on one frame in `n` while there is no page in view.
/// - On the fallback: a frame where it finds nothing goes back to the main model (counter 0). After
///   `n` frames in a row where it finds the page, the main model gets the next frame with the
///   counter at `n - 1`: if it finds the page it keeps it; if not, the fallback runs on that same
///   frame again, so the page does not drop out of view.
///
/// Two ints and a flag; no allocation, no exception. Not thread-safe: the detector uses it under
/// its model mutex. Still images do not use it.
class FallbackPolicy {
 public:
  /// A policy on the main model, counter 0. `afterMisses` below 1 counts as 1.
  explicit FallbackPolicy(int afterMisses = 1) : n_(afterMisses < 1 ? 1 : afterMisses) {}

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
