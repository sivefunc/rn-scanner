// One ONNX Runtime session: a model with one float input and one float output, run on the CPU.
#pragma once

#include <onnxruntime_cxx_api.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::rnscanner {

/// Owns the ONNX Runtime environment, the session of one model and its input and output tensors.
/// The tensors wrap float buffers allocated once by the constructor, so `run` allocates nothing
/// for them and writes the result in place.
///
/// Not thread-safe: one thread at a time may fill `input()`, call `run` and read `output()`.
class OrtSession {
 public:
  /// What the session needs to know about the model; the names and shapes come from its manifest.
  struct Spec {
    /// Name of the input tensor.
    std::string inputName;
    /// Shape of the input tensor, batch included, for example {1, 3, 256, 256}.
    std::vector<int64_t> inputShape;
    /// Name of the output tensor.
    std::string outputName;
    /// Shape of the output tensor, batch included, for example {1, 4, 128, 128}.
    std::vector<int64_t> outputShape;
    /// Threads ONNX Runtime uses inside one operator (intra-op), at least 1.
    int intraOpThreads = 2;
  };

  /// Turns ONNX Runtime's telemetry off, loads the model with the CPU execution provider and full
  /// graph optimization (`ORT_ENABLE_ALL`) and allocates the tensors. Takes tens to hundreds of
  /// milliseconds.
  ///
  /// @param modelPath Absolute path of the `.onnx` file.
  /// @throws Ort::Exception if ONNX Runtime cannot load the model; std::invalid_argument for an
  ///         empty or non-positive shape, fewer than 1 thread, or a model without a tensor of the
  ///         spec's names and shapes (a dimension the model leaves dynamic matches any size).
  OrtSession(const std::string& modelPath, Spec spec);

  OrtSession(const OrtSession&) = delete;
  OrtSession& operator=(const OrtSession&) = delete;

  /// The input buffer, `inputSize()` floats laid out as `Spec::inputShape`; fill it before `run`.
  float* input() { return input_.data(); }
  /// Number of floats in `input()`.
  size_t inputSize() const { return input_.size(); }
  /// The output buffer, laid out as `Spec::outputShape`; valid after a successful `run`.
  const float* output() const { return output_.data(); }

  /// Runs the model on `input()` and writes `output()`. Never throws: an ONNX Runtime error (an
  /// `Ort::Exception`) or any other exception is caught and its message returned.
  ///
  /// @return std::nullopt on success, otherwise the error message.
  std::optional<std::string> run() noexcept;

 private:
  Spec spec_;
  Ort::Env env_;
  Ort::Session session_;
  Ort::MemoryInfo memoryInfo_;
  std::vector<float> input_;
  std::vector<float> output_;
  Ort::Value inputTensor_;
  Ort::Value outputTensor_;
};

}  // namespace margelo::nitro::rnscanner
