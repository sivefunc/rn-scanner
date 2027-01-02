// Apple Vision's document request on the core's images, with no Nitro or React Native in it, so it
// also runs on macOS in the host tests (cpp/tests/visionRunner_test.mm). Used by
// HybridAppleVisionDetector.cpp. Implemented in Objective-C++ (visionRunner.mm).
#pragma once

#include <memory>
#include <optional>
#include <rnscanner/types.hpp>
#include <string>

namespace rnscanner {

/// What Vision answered for one image.
struct VisionAnswer {
  /// True when Vision returned a document; false leaves `confidence` 0 and `quad` zeros.
  bool any = false;
  /// Vision's confidence for the document, 0..1.
  float confidence = 0.f;
  /// Corners TL, TR, BR, BL normalized to the whole upright image (see `visionToUpright`). Not
  /// validated: check `isValidQuad` before showing it.
  Quad quad{};
};

/// Runs Vision on a still image (RGBA or BGRA, taken as upright), seeing only `crop` (normalized,
/// inside the image, positive size; rounded out to whole pixels). The pixels are wrapped, not
/// copied, and must stay valid during the call. Returns why Vision could not run, or nothing.
/// Allocates (a CGImage and Vision's objects): the capture path.
std::optional<std::string> visionDetectStill(const ImageView& image, Rect crop, VisionAnswer& out);

/// Runs Vision on camera frames, reusing its request, its handler and the pixel buffer it reads,
/// one frame after another. Not thread-safe: one thread at a time (the detector's worker).
class VisionFrameDetector {
 public:
  VisionFrameDetector();
  ~VisionFrameDetector();
  VisionFrameDetector(const VisionFrameDetector&) = delete;
  VisionFrameDetector& operator=(const VisionFrameDetector&) = delete;

  /// Copies `frame` (8-bit YUV 4:2:0 in its stored orientation, as `planesToImageView` makes it)
  /// into an NV12 pixel buffer and runs Vision on it, telling Vision the turn that makes it upright
  /// (`visionOrientation(rotation)`), so the answer is in the upright frame. Allocates only when
  /// the frame size changes, apart from Vision's own results. Returns why it could not run, or
  /// nothing.
  ///
  /// @param copyMs   Time spent copying the frame, milliseconds.
  /// @param visionMs Time spent in Vision's request, milliseconds.
  std::optional<std::string> detect(const ImageView& frame, Rotation rotation, VisionAnswer& out,
                                    double& copyMs, double& visionMs);

 private:
  struct State;  // Vision's objects and the pixel buffer, in visionRunner.mm
  std::unique_ptr<State> state_;
};

}  // namespace rnscanner
