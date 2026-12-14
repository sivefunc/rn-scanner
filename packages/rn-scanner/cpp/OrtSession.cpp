#include "OrtSession.hpp"

#include <onnxruntime_session_options_config_keys.h>

#include <cstdio>
#include <cstdlib>
#include <exception>
#include <mutex>
#include <stdexcept>
#include <string>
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

// ONNX Runtime 1.31.1 on Android and iOS contains Microsoft's 1DS telemetry client, on by default
// in its official builds. rn-scanner sends nothing. `DisableTelemetryEvents` alone is too late:
// creating the environment already uploads a `ProcessInfo` event (device model, CPU, OS, app name,
// an installation id), seen on the iOS simulator as a POST to mobile.events.data.microsoft.com.
// The library reads the environment variable ORT_DISABLE_TELEMETRY (a string in its binary, next
// to the CI variables that also turn it off), so it is set before the first environment exists.
// The variable and the environment are per process, so this also covers other ONNX Runtime users
// in the same app. setenv runs once, before any ONNX Runtime thread that could read it.
// https://onnxruntime.ai/docs/api/c/struct_ort_api.html (DisableTelemetryEvents)
//
// RNSCANNER_ORT_TELEMETRY is defined only when the app opts in at build time
// (`RnScanner_enableOrtTelemetry=true` in gradle.properties on Android,
// `$RnScannerEnableOrtTelemetry = true` in the Podfile on iOS); then ONNX Runtime keeps its own
// default and this code leaves the variable and the environment untouched.
Ort::Env environment() {
#ifndef RNSCANNER_ORT_TELEMETRY
  static std::once_flag telemetryOff;
  std::call_once(telemetryOff, [] { setenv("ORT_DISABLE_TELEMETRY", "1", 1); });
#endif
  Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "rn-scanner");
#ifndef RNSCANNER_ORT_TELEMETRY
  env.DisableTelemetryEvents();
#endif
  return env;
}

std::string shapeText(const std::vector<int64_t>& shape) {
  std::string text = "[";
  for (size_t i = 0; i < shape.size(); ++i) {
    if (i > 0) text += ", ";
    text += std::to_string(shape[i]);
  }
  return text + "]";
}

// Returns the first of `expected` that the model's input (or output) `name` matches: same rank,
// same size in every dimension the model fixes. ONNX Runtime reports a dynamic or symbolic
// dimension as -1, and a tensor of unknown rank with an empty shape. An input of unknown rank
// matches the first shape. An output of unknown rank is refused: its buffer is bound to one shape
// before `Run`, and ONNX Runtime fails a run whose output has another ("OrtValue shape
// verification failed", seen with [1, 8] bound and [1, 4, 2] produced), so such a model would
// fail on every frame. Throws std::invalid_argument when the tensor is missing, is an output of
// unknown rank, or matches none. The web detector checks the same (checkModelShapes in
// src/web/engine.ts).
const std::vector<int64_t>& checkTensor(Ort::Session& session, bool input, const std::string& name,
                                        const std::vector<std::vector<int64_t>>& expected) {
  const char* kind = input ? "input" : "output";
  if (expected.empty())
    throw std::invalid_argument(std::string(kind) + " '" + name + "' has no shape");
  Ort::AllocatorWithDefaultOptions allocator;
  const size_t count = input ? session.GetInputCount() : session.GetOutputCount();
  for (size_t i = 0; i < count; ++i) {
    const Ort::AllocatedStringPtr n = input ? session.GetInputNameAllocated(i, allocator)
                                            : session.GetOutputNameAllocated(i, allocator);
    if (name != n.get()) continue;
    const Ort::TypeInfo type = input ? session.GetInputTypeInfo(i) : session.GetOutputTypeInfo(i);
    const std::vector<int64_t> shape = type.GetTensorTypeAndShapeInfo().GetShape();
    if (shape.empty()) {
      if (input) return expected.front();
      throw std::invalid_argument("the model's output '" + name +
                                  "' does not state its shape; the manifest gives " +
                                  shapeText(expected.front()));
    }
    for (const std::vector<int64_t>& want : expected) {
      bool same = shape.size() == want.size();
      for (size_t d = 0; same && d < shape.size(); ++d) {
        same = shape[d] < 0 || shape[d] == want[d];
      }
      if (same) return want;
    }
    std::string wanted;
    for (size_t k = 0; k < expected.size(); ++k) {
      if (k > 0) wanted += " or ";
      wanted += shapeText(expected[k]);
    }
    throw std::invalid_argument(std::string("the model's ") + kind + " '" + name + "' has shape " +
                                shapeText(shape) + ", the manifest gives " + wanted);
  }
  throw std::invalid_argument(std::string("the model has no ") + kind + " named '" + name + "'");
}

Ort::SessionOptions sessionOptions(int intraOpThreads) {
  if (intraOpThreads < 1) throw std::invalid_argument("intraOpThreads must be at least 1");
  // Without an execution provider appended, ONNX Runtime runs every node on its CPU provider.
  Ort::SessionOptions options;
  options.SetIntraOpNumThreads(intraOpThreads);
  options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
#ifdef __ANDROID__
  // ONNX Runtime's threads busy-wait for the next operator by default. On a budget phone with the
  // camera running, sleeping instead took the app from 144 % to 118 % of a core at the same
  // detection rate (tools/benchmark/README.md, "Recorded runs"). ONNX Runtime recommends it on
  // devices (onnxruntime_session_options_config_keys.h), but its Android build has spinning on. On
  // a Mac each run took longer without it, so Apple platforms keep the default until an iPhone is
  // measured.
  options.AddConfigEntry(kOrtSessionOptionsConfigAllowIntraOpSpinning, "0");
#endif
  return options;
}

// Sets `usesCoreML` to whether CoreML got at least one part of the model. A session made with
// CoreML does not say so by itself: ONNX Runtime gives the operators CoreML does not take to the
// CPU, all of them if need be, without an error.
Ort::Session openSession(const Ort::Env& env, const std::string& modelPath,
                         const OrtSession::Spec& spec, bool& usesCoreML) {
  usesCoreML = false;
#ifdef __APPLE__
  if (spec.coreML) {
    try {
      Ort::SessionOptions options = sessionOptions(spec.intraOpThreads);
      // MLProgram, not the default NeuralNetwork format: that one lacks operators the default model
      // uses, which would split it between CoreML and the CPU.
      // https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html
      options.AppendExecutionProvider("CoreML", {{"ModelFormat", "MLProgram"}});
      options.AddConfigEntry(kOrtSessionOptionsRecordEpGraphAssignmentInfo, "1");
      Ort::Session session(env, modelPath.c_str(), options);
      for (const auto& part : session.GetEpGraphAssignmentInfo()) {
        if (part.GetEpName() == "CoreMLExecutionProvider") usesCoreML = true;
      }
      if (!usesCoreML) {
        std::fprintf(stderr, "[rn-scanner] CoreML takes no part of this model, using the CPU\n");
      }
      return session;
    } catch (const Ort::Exception& e) {
      // CoreML refuses some models when it compiles them (makeacopy-docquad, for one). They still
      // run on the CPU, so the scanner works; the log says why it is not faster.
      std::fprintf(stderr, "[rn-scanner] CoreML cannot run this model, using the CPU: %s\n",
                   e.what());
    }
  }
#endif
  return Ort::Session(env, modelPath.c_str(), sessionOptions(spec.intraOpThreads));
}

}  // namespace

OrtSession::OrtSession(const std::string& modelPath, Spec spec)
    : spec_(std::move(spec)),
      env_(environment()),
      session_(openSession(env_, modelPath, spec_, usesCoreML_)),
      memoryInfo_(Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault)),
      input_(elementCount(spec_.inputShape)),
      // The tensor wraps the vector's memory (no copy); the vector is never resized after this.
      inputTensor_(Ort::Value::CreateTensor<float>(memoryInfo_, input_.data(), input_.size(),
                                                   spec_.inputShape.data(),
                                                   spec_.inputShape.size())) {
  if (spec_.outputs.empty()) throw std::invalid_argument("the model needs at least one output");
  // Checked at load, so a manifest that does not match its model fails `configure` rather than
  // every detection.
  checkTensor(session_, true, spec_.inputName, {spec_.inputShape});
  // Reserved first: the tensors point into the buffers, which must not move.
  outputs_.reserve(spec_.outputs.size());
  outputTensors_.reserve(spec_.outputs.size());
  outputNames_.reserve(spec_.outputs.size());
  for (Spec::Output& out : spec_.outputs) {
    // The model's own shape among the accepted ones: an output given to `Run` must have it.
    std::vector<int64_t> matched = checkTensor(session_, false, out.name, out.shapes);
    out.shapes = {std::move(matched)};
    const std::vector<int64_t>& shape = out.shapes.front();
    std::vector<float>& buffer = outputs_.emplace_back(elementCount(shape));
    outputTensors_.push_back(Ort::Value::CreateTensor<float>(
        memoryInfo_, buffer.data(), buffer.size(), shape.data(), shape.size()));
    outputNames_.push_back(out.name.c_str());
  }
}

std::optional<std::string> OrtSession::run() noexcept {
  try {
    const char* inputNames[] = {spec_.inputName.c_str()};
    // The overload with caller-provided outputs writes into `outputTensors_` instead of
    // allocating new tensors per run.
    session_.Run(Ort::RunOptions{nullptr}, inputNames, &inputTensor_, 1, outputNames_.data(),
                 outputTensors_.data(), outputTensors_.size());
    return std::nullopt;
  } catch (const std::exception& e) {
    // Ort::Exception derives from std::exception; its message names the failing call.
    return std::string(e.what());
  } catch (...) {
    return std::string("unknown error in ONNX Runtime");
  }
}

}  // namespace margelo::nitro::rnscanner
