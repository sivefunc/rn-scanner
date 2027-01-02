// Orders the asynchronous model loads of a detector against each other and against `release`.
#pragma once

#include <cstdint>
#include <mutex>

namespace rnscanner {

/// Each load gets a ticket when it is asked for; a later ticket, or `invalidate` (release), makes
/// it stale. A load commits its result with `commit`, which runs only for the newest ticket, so a
/// slow load that finishes after a newer one, or after a release, changes nothing; `current` lets
/// it skip work that `commit` would throw away. `commit` and
/// `invalidate` run their function under one lock: a model swap and the worker start or stop it
/// goes with are never interleaved with another's.
///
/// Threading: every member may be called from any thread. The functions passed in run on the
/// calling thread, under the gate's lock: they must not call the gate.
class LoadGate {
 public:
  /// Identifies one load, from `begin`; larger is newer. Never wraps in practice (64 bits).
  using Ticket = std::uint64_t;

  /// A ticket for a new load; every ticket handed out before is stale from now on.
  Ticket begin() {
    std::lock_guard<std::mutex> lock(mutex_);
    return ++newest_;
  }

  /// Whether `ticket` is still the newest. It may stop being so right after: only `commit` decides.
  bool current(Ticket ticket) {
    std::lock_guard<std::mutex> lock(mutex_);
    return ticket == newest_;
  }

  /// Runs `f` if `ticket` is still the newest; returns whether it ran. Exceptions of `f` propagate
  /// (the ticket stays the newest).
  template <typename F>
  bool commit(Ticket ticket, F&& f) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (ticket != newest_) return false;
    f();
    return true;
  }

  /// Makes every ticket handed out stale, then runs `f`.
  template <typename F>
  void invalidate(F&& f) {
    std::lock_guard<std::mutex> lock(mutex_);
    ++newest_;
    f();
  }

 private:
  std::mutex mutex_;
  Ticket newest_ = 0;
};

}  // namespace rnscanner
