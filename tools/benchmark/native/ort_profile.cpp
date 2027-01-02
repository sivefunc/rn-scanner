// Where the time of one model goes on an Android phone, operator by operator: ONNX Runtime's own
// profiler, with the session settings of the native module, run from adb with no app around it.
// tools/benchmark/src/profile.ts builds it, runs it on the phone and reads the profile.
//
//   ort_profile <model.onnx> <input name> <inputs.f32> <runs> <gap ms> <profile prefix>
//
// `inputs.f32`: {1, 3, 256, 256} float tensors, one after another, as `preprocess` writes them; run
// k uses tensor k modulo their number. `gap ms` sleeps between runs, as a camera does between
// frames. Runs the model twice over: without the profiler, whose p50 says what the profiler costs,
// then with it. Prints one line of JSON.
//
// The settings are those of `sessionOptions` in packages/react-native-scanner/cpp/OrtSession.cpp on Android.
// Repeated here, because the library has no profiling switch: keep the two the same.

#include <onnxruntime_cxx_api.h>
#include <onnxruntime_session_options_config_keys.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <thread>
#include <vector>

namespace {

using Clock = std::chrono::steady_clock;
constexpr size_t kInputFloats = 3 * 256 * 256;
// The app's default (`DetectorOptions.threads`).
constexpr int kThreads = 2;
// The first runs allocate ONNX Runtime's arena; the profile keeps them, profile.ts drops them.
constexpr int kWarmup = 5;

double msSince(Clock::time_point t) {
  return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}

// Nearest-rank percentile, as apps/example/src/perf.ts.
double percentile(std::vector<double> v, double p) {
  std::sort(v.begin(), v.end());
  const auto rank =
      static_cast<size_t>(std::max(1.0, std::ceil(p * static_cast<double>(v.size()))));
  return v[rank - 1];
}

struct Times {
  std::vector<double> ms;
  std::string profile;  // the file the profiler wrote, if any
};

Times measure(Ort::Env& env, const char* model, const char* inputName,
              const std::vector<char>& bytes, int runs, int gapMs, const char* profilePrefix) {
  Ort::SessionOptions options;
  options.SetIntraOpNumThreads(kThreads);
  options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
  options.AddConfigEntry(kOrtSessionOptionsConfigAllowIntraOpSpinning, "0");
  if (profilePrefix != nullptr) options.EnableProfiling(profilePrefix);
  Ort::Session session(env, model, options);
  Ort::AllocatorWithDefaultOptions allocator;
  std::vector<std::string> names;
  for (size_t i = 0; i < session.GetOutputCount(); ++i) {
    names.emplace_back(session.GetOutputNameAllocated(i, allocator).get());
  }
  std::vector<const char*> outputs;
  for (const std::string& n : names) outputs.push_back(n.c_str());

  const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
  std::vector<float> input(kInputFloats);
  const int64_t shape[] = {1, 3, 256, 256};
  Ort::Value tensor =
      Ort::Value::CreateTensor<float>(memory, input.data(), input.size(), shape, 4);
  const size_t count = bytes.size() / (kInputFloats * sizeof(float));
  Times out;
  for (int k = 0; k < kWarmup + runs; ++k) {
    std::memcpy(input.data(),
                bytes.data() + (static_cast<size_t>(k) % count) * kInputFloats * sizeof(float),
                kInputFloats * sizeof(float));
    const auto start = Clock::now();
    session.Run(Ort::RunOptions{nullptr}, &inputName, &tensor, 1, outputs.data(), outputs.size());
    if (k >= kWarmup) out.ms.push_back(msSince(start));
    if (gapMs > 0) std::this_thread::sleep_for(std::chrono::milliseconds(gapMs));
  }
  if (profilePrefix != nullptr) out.profile = session.EndProfilingAllocated(allocator).get();
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 7) {
    std::fprintf(stderr,
                 "usage: ort_profile <model> <input> <inputs.f32> <runs> <gap ms> <prefix>\n");
    return 2;
  }
  const int runs = std::atoi(argv[4]), gapMs = std::atoi(argv[5]);
  std::ifstream in(argv[3], std::ios::binary);
  const std::vector<char> bytes((std::istreambuf_iterator<char>(in)),
                                std::istreambuf_iterator<char>());
  if (bytes.size() < kInputFloats * sizeof(float) || runs < 1) {
    std::fprintf(stderr, "no input tensor in %s, or no runs\n", argv[3]);
    return 2;
  }
  try {
    // Before the environment exists, as OrtSession.cpp: creating it sends an event.
    setenv("ORT_DISABLE_TELEMETRY", "1", 1);
    Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "ort_profile");
    const Times plain = measure(env, argv[1], argv[2], bytes, runs, gapMs, nullptr);
    const Times profiled = measure(env, argv[1], argv[2], bytes, runs, gapMs, argv[6]);
    std::printf("{\"p50\":%.3f,\"p95\":%.3f,\"profiledP50\":%.3f,\"profile\":\"%s\",\"warmup\":%d}\n",
                percentile(plain.ms, 0.5), percentile(plain.ms, 0.95),
                percentile(profiled.ms, 0.5), profiled.profile.c_str(), kWarmup);
    return 0;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "%s\n", e.what());
    return 1;
  }
}
