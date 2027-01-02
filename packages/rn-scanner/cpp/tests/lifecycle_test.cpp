// The detectors' lifecycle pieces that need no camera or model: the frame mailbox's slot rule and
// the load gate's ordering of configure and release.
#include <doctest/doctest.h>

#include <chrono>
#include <thread>

#include "FrameMailbox.hpp"
#include "LoadGate.hpp"

using rnscanner::FrameMailbox;
using rnscanner::LoadGate;

namespace {

// An offer that writes a marker into the slot's timestamp.
bool offer(FrameMailbox& m, double marker) {
  return m.offer([marker](FrameMailbox::Slot& s) {
    s.timestampMs = marker;
    return true;
  });
}

}  // namespace

TEST_CASE("FrameMailbox: clear frees the pixels, but not those the worker reads") {
  FrameMailbox m;
  const auto fill = [](FrameMailbox::Slot& s) {
    s.copies.bytes[0].assign(1000, 7);
    return true;
  };
  size_t kept = 1;  // not 0: a `look` that never runs must fail the check
  // What the slot holds when the next frame arrives.
  const auto look = [&kept](FrameMailbox::Slot& s) {
    kept = s.copies.bytes[0].capacity();
    return false;
  };
  m.open();
  REQUIRE(m.offer(fill));
  FrameMailbox::Slot* s = m.take();
  m.close();
  m.clear();
  CHECK(s->copies.bytes[0].size() == 1000);
  m.done();
  m.clear();
  m.open();
  m.offer(look);
  CHECK(kept == 0);
}

TEST_CASE("FrameMailbox: closed refuses, one slot, busy until done") {
  FrameMailbox m;
  CHECK_FALSE(offer(m, 1));
  m.open();
  CHECK(offer(m, 1));
  CHECK_FALSE(offer(m, 2));  // posted, not taken: the slot is not free
  FrameMailbox::Slot* s = m.take();
  REQUIRE(s != nullptr);
  CHECK(s->timestampMs == 1);
  CHECK_FALSE(offer(m, 3));  // busy while the worker reads it
  m.done();
  CHECK(offer(m, 4));
}

// A reopen used to free a slot the worker still held, so the next offer wrote over the pixels it
// was reading.
TEST_CASE("FrameMailbox: close and open keep a taken slot busy until done") {
  FrameMailbox m;
  m.open();
  REQUIRE(offer(m, 1));
  FrameMailbox::Slot* s = m.take();
  REQUIRE(s != nullptr);
  m.close();
  m.open();
  CHECK_FALSE(offer(m, 2));
  CHECK(s->timestampMs == 1);
  m.done();
  CHECK(offer(m, 3));
}

TEST_CASE("FrameMailbox: close drops a posted frame and wakes the worker") {
  FrameMailbox m;
  m.open();
  REQUIRE(offer(m, 1));
  m.close();
  CHECK(m.take() == nullptr);
  m.open();
  CHECK(offer(m, 2));  // the dropped frame's slot is free again

  FrameMailbox waiting;
  waiting.open();
  std::thread worker([&] { CHECK(waiting.take() == nullptr); });
  // So the worker is blocked in take() and close() has to wake it; a close() that does not makes
  // join() hang.
  std::this_thread::sleep_for(std::chrono::milliseconds(50));
  waiting.close();
  worker.join();
}

TEST_CASE("LoadGate: only the newest load commits, none after invalidate") {
  LoadGate gate;
  int model = 0;
  const auto a = gate.begin();
  const auto b = gate.begin();
  // B finishes first and commits; A, older, finishes later and must not replace it.
  CHECK(gate.commit(b, [&] { model = 2; }));
  CHECK_FALSE(gate.commit(a, [&] { model = 1; }));
  CHECK(model == 2);

  // A release while C loads: C commits nothing.
  const auto c = gate.begin();
  gate.invalidate([&] { model = 0; });
  CHECK_FALSE(gate.commit(c, [&] { model = 3; }));
  CHECK(model == 0);

  // A load asked for after the release commits.
  const auto d = gate.begin();
  CHECK(gate.commit(d, [&] { model = 4; }));
  CHECK(model == 4);
}

TEST_CASE("LoadGate: a ticket is current until a later load or an invalidate") {
  LoadGate gate;
  const auto a = gate.begin();
  CHECK(gate.current(a));
  const auto b = gate.begin();
  CHECK_FALSE(gate.current(a));
  CHECK(gate.current(b));
  gate.invalidate([] {});
  CHECK_FALSE(gate.current(b));
}

TEST_CASE("LoadGate: a commit that throws leaves its ticket current") {
  LoadGate gate;
  const auto t = gate.begin();
  CHECK_THROWS(gate.commit(t, [] { throw 1; }));
  bool ran = false;
  CHECK(gate.commit(t, [&] { ran = true; }));
  CHECK(ran);
}
