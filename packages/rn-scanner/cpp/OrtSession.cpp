#include "OrtSession.hpp"

#include <exception>
#include <stdexcept>
#include <utility>

namespace margelo::nitro::rnscanner {
namespace {

// Number of elements of a tensor shape; every dimension must be positive (no dynamic -1).
size_t elementCount(const std::vector<int64_t>& shape) {
  if (shape.empty()) throw std::invalid_argument("tensor shape is empty");
  size_t n = 1;
  for (int64_t d : shape) {
    if (d <= 0) throw std::invalid_argument("tensor shape has a dimension below 1");
    n *= static_cast<size_t>(d);
  }
  return n;
}

// ONNX Runtime 1.31.1 on Android contains Microsoft's 1DS telemetry, on by default in its official
// builds. rn-scanner sends nothing: telemetry is turned off before any session exists (creating a
// session is one of the events it records). The environment is one per process in ONNX Runtime,
// so this also covers other ONNX Runtime users in the same app.
// https://onnxruntime.ai/docs/api/c/struct_ort_api.html (DisableTelemetryEvents)
Ort::Env environment() {
  Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "rn-scanner");
  env.DisableTelemetryEvents();
  return env;
}

Ort::SessionOptions sessionOptions(int intraOpThreads) {
  if (intraOpThreads < 1) throw std::invalid_argument("intraOpThreads must be at least 1");
  // No execution provider is appended, so ONNX Runtime runs every node on its CPU provider.
  Ort::SessionOptions options;
  options.SetIntraOpNumThreads(intraOpThreads);
  options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
  return options;
}

}  // namespace

OrtSession::OrtSession(const std::string& modelPath, Spec spec)
    : spec_(std::move(spec)),
      env_(environment()),
      session_(env_, modelPath.c_str(), sessionOptions(spec_.intraOpThreads)),
      memoryInfo_(Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault)),
      input_(elementCount(spec_.inputShape)),
      output_(elementCount(spec_.outputShape)),
      // The tensors wrap the vectors' memory (no copy); the vectors are never resized after this.
      inputTensor_(Ort::Value::CreateTensor<float>(memoryInfo_, input_.data(), input_.size(),
                                                   spec_.inputShape.data(),
                                                   spec_.inputShape.size())),
      outputTensor_(Ort::Value::CreateTensor<float>(memoryInfo_, output_.data(), output_.size(),
                                                    spec_.outputShape.data(),
                                                    spec_.outputShape.size())) {}

std::optional<std::string> OrtSession::run() noexcept {
  try {
    const char* inputNames[] = {spec_.inputName.c_str()};
    const char* outputNames[] = {spec_.outputName.c_str()};
    // The overload with caller-provided outputs writes into `outputTensor_` instead of
    // allocating a new tensor per run.
    session_.Run(Ort::RunOptions{nullptr}, inputNames, &inputTensor_, 1, outputNames,
                 &outputTensor_, 1);
    return std::nullopt;
  } catch (const std::exception& e) {
    // Ort::Exception derives from std::exception; its message names the failing call.
    return std::string(e.what());
  } catch (...) {
    return std::string("unknown error in ONNX Runtime");
  }
}

}  // namespace margelo::nitro::rnscanner
