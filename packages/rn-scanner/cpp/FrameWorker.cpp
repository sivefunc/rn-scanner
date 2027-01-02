#include "FrameWorker.hpp"

namespace margelo::nitro::rnscanner {

void FrameWorker::start(std::function<void()> body) {
  std::lock_guard<std::mutex> lock(threadMutex_);
  if (thread_.joinable()) return;
  // Within this capacity the worker's results never allocate for their peaks.
  result_.peaks.reserve(4);
  mailbox_.open();
  try {
    // A plain std::thread: never attached to the JVM, so the garbage collector never waits for it.
    thread_ = std::thread([body = std::move(body)] {
      nameThisThread("rnscanner");
      body();
    });
  } catch (...) {
    mailbox_.close();  // no worker: offers would be accepted and never processed
    throw;
  }
}

void FrameWorker::stop() {
  std::lock_guard<std::mutex> lock(threadMutex_);
  if (!thread_.joinable()) return;
  mailbox_.close();
  thread_.join();
  mailbox_.clear();
}

bool FrameWorker::offer(const std::shared_ptr<margelo::nitro::camera::HybridFrameSpec>& frame) {
  return mailbox_.offer(
      [&frame](::rnscanner::FrameMailbox::Slot& slot) { return copyFrame(*frame, slot); });
}

void FrameWorker::setOnResult(const std::function<void(const FrameResult&)>& onResult) {
  auto stored = std::make_shared<const OnResult>(onResult);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  onResult_ = std::move(stored);
}

void FrameWorker::setVisibleRegion(const Rect& region) {
  const ::rnscanner::Rect r = toVisibleRegion(region);
  std::lock_guard<std::mutex> lock(settingsMutex_);
  visible_ = r;
}

}  // namespace margelo::nitro::rnscanner
