// One-slot hand-off of camera frames from the camera thread to the detector's worker thread.
#pragma once

#include <chrono>
#include <condition_variable>
#include <mutex>

#include "frameAdapter.hpp"

namespace rnscanner {

/// A mailbox with one slot. The camera thread fills the slot only while it is free; the worker
/// takes the frame, processes it in place and frees the slot. Frames that arrive meanwhile are
/// dropped, so the worker always gets the newest frame after it finishes one and the camera
/// thread never waits for the model.
///
/// Threading: `offer` from the camera thread; `take` and `done` from the one worker thread;
/// `open` and `close` from any thread. A slot the worker took stays its own until `done`, even
/// across `close` and `open`, so no offer writes over pixels being read. No member allocates; `clear`
/// frees what the offers allocated.
class FrameMailbox {
 public:
  /// One frame: its pixels (copied) and what the result reports about it.
  struct Slot {
    PlaneCopies copies;
    AdaptedFrame frame;
    /// Capture time, milliseconds of the camera clock.
    double timestampMs = 0;
    /// When the camera thread started on the frame, and how long copying it took, milliseconds.
    std::chrono::steady_clock::time_point startedAt;
    double copyMs = 0;
    /// The frame's `getIsMirrored()`.
    bool mirrored = false;
    /// Video-range YUV (luma 16..235) rather than full range.
    bool videoRange = false;
  };

  /// Producer: when the mailbox is open and the slot free, calls `fill(slot)` under the lock and
  /// posts the frame if it returns true. Returns whether a frame was posted. Never waits for the
  /// worker; `fill` must not throw.
  template <typename Fill>
  bool offer(Fill&& fill) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!open_ || state_ != State::Free || !fill(slot_)) return false;
      state_ = State::Posted;
    }
    posted_.notify_one();
    return true;
  }

  /// Worker: waits for a posted frame and returns its slot, which stays busy (offers fail) until
  /// `done`. Returns nullptr once the mailbox is closed.
  Slot* take();

  /// Worker: frees the slot taken last.
  void done();

  /// Accepts frames from now on (once the worker has freed a slot it holds).
  void open();

  /// Refuses further frames and wakes the worker, whose `take` then returns nullptr. A frame
  /// posted but not taken is discarded; a slot the worker holds stays busy until `done`.
  void close();

  /// Frees the pixels of the last frame, about 1.5 MB, unless the mailbox is open or the worker holds the slot.
  /// Without it they stay until the garbage collector takes the detector's JavaScript object, which does not know
  /// how big it is.
  void clear();

 private:
  enum class State { Free, Posted, Busy };

  std::mutex mutex_;
  std::condition_variable posted_;
  bool open_ = false;
  State state_ = State::Free;
  Slot slot_;
};

}  // namespace rnscanner
