// One ONNX Runtime session: a model with one float input and one or more float outputs, run on the
// CPU, or with CoreML on Apple platforms when asked to.
#pragma once

#include <onnxruntime_cxx_api.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::rnscanner {

/// Owns the ONNX Runtime environment, the session of one model and its input and output tensors.
/// The tensors wrap float buffers allocated once by the constructor, so `run` allocates nothing
/// for them and writes the results in place.
///
/// Not thread-safe: one thread at a time may fill `input()`, call `run` and read `output(i)`.
class OrtSession {
 public:
  /// What the session needs to know about the model; the names and shapes come from its manifest.
  struct Spec {
    /// Name of the input tensor.
    std::string inputName;
    /// Shape of the input tensor, batch included, for example {1, 3, 256, 256}.
    std::vector<int64_t> inputShape;
    /// An output the caller reads.
    struct Output {
      /// Name of the output tensor.
      std::string name;
      /// The shapes it may have, batch included, for example {{1, 8}, {1, 4, 2}}. The first one
      /// the model's own shape matches is used (the first one when the model states no shape).
      std::vector<std::vector<int64_t>> shapes;
    };
    /// The outputs, in the order `output(i)` gives them; at least one.
    std::vector<Output> outputs;
    /// Threads ONNX Runtime uses inside one operator (intra-op), at least 1.
    int intraOpThreads = 2;
    /// Apple platforms: run the model with CoreML; a model CoreML refuses runs on the CPU. Ignored
    /// elsewhere.
    bool coreML = false;
  };

  /// Turns ONNX Runtime's telemetry off, loads the model with full graph optimization
  /// (`ORT_ENABLE_ALL`) on the CPU, or with CoreML (`Spec::coreML`), and allocates the tensors.
  /// Takes tens to hundreds of milliseconds; with CoreML, which compiles the model, up to seconds.
  ///
  /// @param modelPath Absolute path of the `.onnx` file.
  /// @throws Ort::Exception if ONNX Runtime cannot load the model; std::invalid_argument for no
  ///         output, an empty or non-positive shape, fewer than 1 thread, or a model without a
  ///         tensor of the spec's names and shapes (a dimension the model leaves dynamic matches
  ///         any size; an output whose rank the model does not state matches none).
  OrtSession(const std::string& modelPath, Spec spec);

  OrtSession(const OrtSession&) = delete;
  OrtSession& operator=(const OrtSession&) = delete;

  /// The input buffer, `inputSize()` floats laid out as `Spec::inputShape`; fill it before `run`.
  float* input() { return input_.data(); }
  /// Whether the model was loaded with CoreML: false without `Spec::coreML`, and when CoreML
  /// refused the model and it runs on the CPU. With true, ONNX Runtime may still run operators
  /// CoreML lacks on the CPU.
  bool usesCoreML() const { return usesCoreML_; }
  /// Number of floats in `input()`.
  size_t inputSize() const { return input_.size(); }
  /// The buffer of output `i` (in the order of `Spec::outputs`), laid out as the shape it matched;
  /// valid after a successful `run`.
  const float* output(size_t i) const { return outputs_[i].data(); }

  /// Runs the model on `input()` and writes every `output(i)`. Never throws: an ONNX Runtime error
  /// (an `Ort::Exception`) or any other exception is caught and its message returned.
  ///
  /// @return std::nullopt on success, otherwise the error message.
  std::optional<std::string> run() noexcept;

 private:
  Spec spec_;
  Ort::Env env_;
  // Before session_: set while that one is constructed.
  bool usesCoreML_ = false;
  Ort::Session session_;
  Ort::MemoryInfo memoryInfo_;
  std::vector<float> input_;
  Ort::Value inputTensor_;
  // One buffer and one tensor per output; neither vector is resized after the constructor.
  std::vector<std::vector<float>> outputs_;
  std::vector<Ort::Value> outputTensors_;
  // `Spec::outputs` names as C strings, for `Run`.
  std::vector<const char*> outputNames_;
};

}  // namespace margelo::nitro::rnscanner
