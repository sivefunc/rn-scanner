// The native detector's fallback policy, on the same cases as the web one
// (src/logic/fallback.test.ts), so both switch models on the same frames.
#include "FallbackPolicy.hpp"

#include <doctest/doctest.h>

#include <climits>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <string>

namespace {

// Runs the policy over frames as the detector does. Each frame says what each model would find:
// '.' neither, 'm' only the main model, 'f' only the fallback, 'b' both. Returns, per frame, what
// ran: 'M' the main model, 'F' the fallback, 'B' the main model then the fallback.
std::string run(int afterMisses, const std::string& frames) {
  rnscanner::FallbackPolicy policy(afterMisses);
  std::string out;
  for (char page : frames) {
    const bool mainFinds = page == 'm' || page == 'b';
    const bool fallbackFinds = page == 'f' || page == 'b';
    if (policy.onFallback()) {
      policy.fallback(fallbackFinds);
      out += 'F';
    } else if (policy.main(mainFinds)) {
      policy.fallback(fallbackFinds);
      out += 'B';
    } else {
      out += 'M';
    }
  }
  return out;
}

}  // namespace

TEST_CASE("fallback policy: without a page the fallback runs on every n-th frame") {
  CHECK(run(3, "......") == "MMBMMB");
}

TEST_CASE("fallback policy: a frame where the main model finds the page restarts the count") {
  CHECK(run(3, "..m..") == "MMMMM");
}

TEST_CASE("fallback policy: after n misses the fallback takes over, main model every n + 1") {
  CHECK(run(2, "ffffffff") == "MBFFBFFB");
}

TEST_CASE("fallback policy: the main model keeps the frames once it finds the page again") {
  CHECK(run(2, "ffffbbb") == "MBFFMMM");
}

TEST_CASE("fallback policy: the main model gets the next frame when the fallback loses the page") {
  CHECK(run(2, "ff.ff") == "MBFMB");
}

TEST_CASE("fallback policy: with n = 1 every miss of the main model tries the fallback") {
  CHECK(run(1, "f.f") == "BFB");
}

TEST_CASE("fallback policy: afterMisses is any whole number from 1, as in the web detector") {
  using rnscanner::afterMissesCount;
  CHECK(afterMissesCount(1) == 1);
  // No upper limit: above 2^20, the limit of a tensor dimension, and above what an int holds.
  CHECK(afterMissesCount(1048577) == 1048577);
  CHECK(afterMissesCount(1e300) == INT_MAX);
  const double inf = std::numeric_limits<double>::infinity();
  for (const double bad : {0.0, -1.0, 1.5, std::nan(""), inf}) {
    CAPTURE(bad);
    CHECK_THROWS_AS(afterMissesCount(bad), std::invalid_argument);
  }
}
