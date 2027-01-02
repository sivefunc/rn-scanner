// The camera side of a detector, the same for every native one: the thread that analyzes frames,
// what it reads from the settings, and where its results go.
#pragma once

#include <functional>
#include <memory>
#include <mutex>
#include <rnscanner/types.hpp>
#include <thread>
#include <utility>

#include "FrameMailbox.hpp"
#include "detectorCommon.hpp"

namespace margelo::nitro::rnscanner {

/// Camera frames go from `offer` (camera thread) through a one-slot mailbox to a `std::thread` that
/// runs a detector's analysis on each one and hands the result to the function of `setOnResult`.
///
/// Threading: every member but `run` may be called from any thread, except the worker's own.
class FrameWorker {
 public:
  ~FrameWorker() { stop(); }

  /// Accepts frames and starts the thread with `body`, which calls `run`; does nothing while it
  /// runs. When the thread cannot start, frames stay refused and the exception propagates.
  void start(std::function<void()> body);

  /// Refuses frames, and waits for the one being analyzed and for the thread to end. What `body`
  /// uses must live until this returns.
  void stop();

  /// Camera thread: copies `frame` into the mailbox unless it is busy or closed; returns whether
  /// the frame was taken. Does not throw. Allocates nothing once the plane copies have grown to the
  /// frame size; VisionCamera's getters create their own wrappers (JNI on Android), and only after
  /// the mailbox has found a free slot.
  bool offer(const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame);

  /// The function that receives every frame's result, called from the worker (Nitro runs it on the
  /// JS thread that passed it).
  void setOnResult(const std::function<void(const FrameResult&)>& onResult);

  /// The visible part of the upright frame, normalized, that `run` hands to the analysis; the whole
  /// frame until set. Throws std::invalid_argument as `toVisibleRegion`.
  void setVisibleRegion(const Rect& region);

  /// On the worker thread, from `body`: calls `analyze(slot, visible, out)` for every frame until
  /// `stop`, and delivers `out`. `analyze` fills everything but `out.frame`, `out.timings.startMs`,
  /// `copyMs` and `totalMs`, and adds its steps to the other timings, which start at 0. A frame
  /// whose analysis throws is dropped. `out` is one result reused for every frame, so filling it
  /// does not allocate.
  template <typename Analyze>
  void run(Analyze&& analyze);

 private:
  using OnResult = std::function<void(const FrameResult&)>;

  std::mutex settingsMutex_;  // guards onResult_ and visible_
  // A shared_ptr, so the worker takes a reference per frame without copying the function.
  std::shared_ptr<const OnResult> onResult_;
  ::rnscanner::Rect visible_{0.f, 0.f, 1.f, 1.f};

  std::mutex threadMutex_;  // guards thread_ (start and stop); never taken by the worker
  std::thread thread_;
  ::rnscanner::FrameMailbox mailbox_;
  FrameResult result_;
};

template <typename Analyze>
void FrameWorker::run(Analyze&& analyze) {
  while (::rnscanner::FrameMailbox::Slot* slot = mailbox_.take()) {
    std::shared_ptr<const OnResult> onResult;
    bool analyzed = false;
    try {
      ::rnscanner::Rect visible;
      {
        std::lock_guard<std::mutex> lock(settingsMutex_);
        onResult = onResult_;
        visible = visible_;
      }
      result_.timings = startTimings(slot->startedAt, slot->copyMs);
      result_.frame = frameInfoOf(*slot);
      analyze(std::as_const(*slot), visible, result_);
      result_.timings.totalMs = msSince(slot->startedAt);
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
      (*onResult)(result_);
    } catch (...) {
      // Nothing may escape a std::thread; a result that cannot be delivered is dropped.
    }
  }
}

/// The luma range of the frame in `slot`, as `measureDetection` takes it.
inline ::rnscanner::LumaRange lumaRangeOf(const ::rnscanner::FrameMailbox::Slot& slot) {
  return slot.videoRange ? ::rnscanner::LumaRange::Video : ::rnscanner::LumaRange::Full;
}

}  // namespace margelo::nitro::rnscanner
