// Speed, memory and output of one model on ONNX Runtime, through the native module's own session
// wrapper (packages/react-native-scanner/cpp/OrtSession.cpp), with no app around it. macOS only.
// tools/benchmark/src/native.ts builds it and runs it once per model and provider, in turns.
//
//   ort_bench <model.onnx> <cpu|coreml> <inputs.f32> <runs> <gap ms> <out.f32>
//
// `inputs.f32`: {1, 3, 256, 256} float tensors, one after another, as `preprocess` writes them; run
// k uses tensor k modulo their number. `gap ms` sleeps between runs, as a camera does between
// frames: back-to-back runs would hide the time to wake the threads or the GPU. The heatmaps
// {1, 4, 128, 128} of every tensor go to `out.f32`, to compare two runs value by value. Prints one
// line of JSON. The model's tensors are those of DocAligner's heatmap models (`img`, `heatmap`).

#include <sys/resource.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "OrtSession.hpp"

namespace {

using Clock = std::chrono::steady_clock;
constexpr size_t kInputFloats = 3 * 256 * 256;
constexpr size_t kOutputFloats = 4 * 128 * 128;
// The app's default (`DetectorOptions.threads`).
constexpr int kThreads = 2;
// The first runs allocate ONNX Runtime's arena and are left out.
constexpr size_t kWarmup = 5;

double msSince(Clock::time_point t) {
  return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}

// CPU time of the process, all threads, milliseconds.
double cpuMs() {
  rusage u{};
  getrusage(RUSAGE_SELF, &u);
  const auto ms = [](const timeval& t) { return t.tv_sec * 1e3 + t.tv_usec / 1e3; };
  return ms(u.ru_utime) + ms(u.ru_stime);
}

// Peak resident memory of the process, MiB (macOS gives ru_maxrss in bytes).
double peakMb() {
  rusage u{};
  getrusage(RUSAGE_SELF, &u);
  return static_cast<double>(u.ru_maxrss) / (1024.0 * 1024.0);
}

// Nearest-rank percentile, as apps/example/src/perf.ts.
double percentile(std::vector<double> v, double p) {
  std::sort(v.begin(), v.end());
  const auto rank =
      static_cast<size_t>(std::max(1.0, std::ceil(p * static_cast<double>(v.size()))));
  return v[rank - 1];
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 7) {
    std::fprintf(stderr,
                 "usage: ort_bench <model> <cpu|coreml> <inputs.f32> <runs> <gap ms> <out.f32>\n");
    return 2;
  }
  const int runs = std::atoi(argv[4]), gapMs = std::atoi(argv[5]);

  std::ifstream in(argv[3], std::ios::binary);
  const std::vector<char> bytes((std::istreambuf_iterator<char>(in)),
                                std::istreambuf_iterator<char>());
  const size_t count = bytes.size() / (kInputFloats * sizeof(float));
  if (count == 0 || runs < 1) {
    std::fprintf(stderr, "no input tensor in %s, or no runs\n", argv[3]);
    return 2;
  }

  try {
    const auto loadStart = Clock::now();
    margelo::nitro::rnscanner::OrtSession::Spec spec;
    spec.inputName = "img";
    spec.inputShape = {1, 3, 256, 256};
    spec.outputs.push_back({"heatmap", {{1, 4, 128, 128}}});
    spec.intraOpThreads = kThreads;
    spec.coreML = std::strcmp(argv[2], "coreml") == 0;
    margelo::nitro::rnscanner::OrtSession session(argv[1], std::move(spec));
    const double loadMs = msSince(loadStart);
    if (std::strcmp(argv[2], "coreml") == 0 && !session.usesCoreML()) {
      // The session fell back to the CPU: its numbers are not CoreML's.
      throw std::runtime_error("CoreML refused the model");
    }

    // Runs the model on tensor `k` and returns how long the run took.
    const auto run = [&](size_t k) {
      std::memcpy(session.input(), bytes.data() + (k % count) * kInputFloats * sizeof(float),
                  kInputFloats * sizeof(float));
      const auto start = Clock::now();
      if (auto error = session.run()) throw std::runtime_error(*error);
      return msSince(start);
    };
    for (size_t k = 0; k < kWarmup; ++k) run(k);

    std::vector<double> times;
    const double cpuStart = cpuMs();
    for (int k = 0; k < runs; ++k) {
      times.push_back(run(static_cast<size_t>(k)));
      if (gapMs > 0) std::this_thread::sleep_for(std::chrono::milliseconds(gapMs));
    }
    const double cpuPerRun = (cpuMs() - cpuStart) / runs;

    std::ofstream out(argv[6], std::ios::binary);
    for (size_t k = 0; k < count; ++k) {
      run(k);
      out.write(reinterpret_cast<const char*>(session.output(0)),
                static_cast<std::streamsize>(kOutputFloats * sizeof(float)));
    }
    out.close();  // sets failbit when a write, the last flush included, or the open failed
    if (!out) throw std::runtime_error(std::string("cannot write ") + argv[6]);
    std::printf("{\"loadMs\":%.2f,\"p50\":%.3f,\"p95\":%.3f,\"cpuMs\":%.2f,\"peakMb\":%.1f}\n",
                loadMs, percentile(times, 0.5), percentile(times, 0.95), cpuPerRun, peakMb());
    return 0;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "%s\n", e.what());
    return 1;
  }
}
