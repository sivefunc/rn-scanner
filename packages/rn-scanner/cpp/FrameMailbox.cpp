#include "FrameMailbox.hpp"

namespace rnscanner {

FrameMailbox::Slot* FrameMailbox::take() {
  std::unique_lock<std::mutex> lock(mutex_);
  posted_.wait(lock, [this] { return !open_ || state_ == State::Posted; });
  if (!open_) return nullptr;
  state_ = State::Busy;
  return &slot_;
}

void FrameMailbox::done() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (state_ == State::Busy) state_ = State::Free;
}

void FrameMailbox::open() {
  std::lock_guard<std::mutex> lock(mutex_);
  open_ = true;
}

void FrameMailbox::close() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    open_ = false;
    if (state_ == State::Posted) state_ = State::Free;
  }
  posted_.notify_all();
}

void FrameMailbox::clear() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (!open_ && state_ == State::Free) slot_ = Slot{};
}

}  // namespace rnscanner
