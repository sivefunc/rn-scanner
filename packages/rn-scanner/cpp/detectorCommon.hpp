// What the native detectors share (`HybridDocumentDetector`, and on iOS
// `HybridAppleVisionDetector`): reading still images and camera frames, measuring a found quad,
// error results and the warp. Both report the same `FrameResult` from the same code, so a quad
// gets the same metrics and photometrics whichever detector found it.
#pragma once

#include <NitroImage/HybridImageSpec.hpp>
#include <VisionCamera/HybridFrameSpec.hpp>
#include <chrono>
#include <exception>
#include <new>
#include <optional>
#include <rnscanner/luma.hpp>
#include <rnscanner/types.hpp>
#include <string>
#include <tuple>
#include <variant>
#include <vector>

#include "DetectionTimings.hpp"
#include "FrameMailbox.hpp"
#include "FrameResult.hpp"
#include "PageFilter.hpp"
#include "Point.hpp"
#include "Rect.hpp"
#include "WarpedImage.hpp"

namespace margelo::nitro::rnscanner {

using Clock = std::chrono::steady_clock;
/// `FrameResult.quad`: null or the four corners.
using QuadOrNull = std::variant<nitro::NullType, std::tuple<Point, Point, Point, Point>>;
/// `FrameResult.metrics`: null or the metrics.
using MetricsOrNull = std::variant<nitro::NullType, QuadMetrics>;

/// The whole image, normalized.
constexpr ::rnscanner::Rect kWholeImage{0.f, 0.f, 1.f, 1.f};

/// Milliseconds since `start`, steady clock.
double msSince(Clock::time_point start);

/// `DetectionTimings` of a detection that started at `start` and spent `copyMs` getting its pixels;
/// the other steps are 0 until they run. `startMs` is on the clock of JavaScript's
/// `performance.now()`, which on Apple is not `Clock`.
DetectionTimings startTimings(Clock::time_point start, double copyMs);

/// Names the calling thread, up to 15 characters, for profilers and `top -H`.
void nameThisThread(const char* name);

/// Turns `out` into an error result in place (`fallback` false); keeps its timings and frame.
void setFailure(FrameResult& out, std::string message);

/// A new error result for `frame` (by default a still image's: zeros).
FrameResult failure(std::string message, const FrameInfo& frame = FrameInfo(0, 0, 0, 0, false));

/// Runs a still-image detection, `detect()`, and turns an exception it throws into an error
/// result, so `detectImage` resolves as documented instead of rejecting. Reporting
/// std::bad_alloc needs no heap memory: "out of memory" fits std::string's inline buffer.
/// `start` is when `detectImage` was called: every result's `totalMs` counts from it, errors too.
template <typename Detect>
FrameResult stillResult(Clock::time_point start, Detect&& detect) {
  FrameResult result;
  try {
    result = detect();
  } catch (const std::bad_alloc&) {
    result = failure("out of memory");
  } catch (const std::exception& e) {
    result = failure(e.what());
  }
  // An error result made before the first step, or after an exception, has no timings yet.
  if (result.timings.startMs == 0) result.timings = startTimings(start, 0);
  result.timings.totalMs = msSince(start);
  return result;
}

/// `setVisibleRegion`'s region in the core's floats. Throws std::invalid_argument for a
/// non-finite value or a size that is not positive once converted (a width of 1e-50 is 0 as a
/// float, and an empty region would leave the model's input unwritten).
::rnscanner::Rect toVisibleRegion(const Rect& region);

/// The part of `a` inside `b`; zero-sized when they do not overlap.
::rnscanner::Rect intersect(const ::rnscanner::Rect& a, const ::rnscanner::Rect& b);

/// `crop` of `detectImage` checked and clamped to the image: the whole image when unset, an error
/// message when a value is not finite or it does not overlap the image.
std::variant<::rnscanner::Rect, std::string> clampCrop(const std::optional<Rect>& crop);

/// The pixels of a react-native-nitro-image Image, copied into CPU memory.
struct ImagePixels {
  margelo::nitro::image::RawPixelData raw;  ///< owns the memory `view` points into
  ::rnscanner::ImageView view;              ///< RGBA or BGRA, upright
};

/// Reads the pixels of `image` into `out`. Returns why it could not, or nothing on success.
std::optional<std::string> readPixels(margelo::nitro::image::HybridImageSpec& image,
                                      ImagePixels& out);

/// BT.601 luma of an RGBA or BGRA view, `width * height` bytes with no padding, with the integer
/// weights of the web build (rns_measure_luma in cpp/core/wasm/exports.cpp), so both give the same
/// photometrics. For still images: allocates.
std::vector<uint8_t> lumaOf(const ::rnscanner::ImageView& view);

/// Camera thread: copies an 8-bit YUV 4:2:0 frame's planes into `slot` (`planesToImageView`) with
/// its timestamp, mirroring, range and how long the copy took. False when the frame is invalid,
/// closed meanwhile or of another format. Does not throw; allocates only when a plane is larger
/// than any before.
bool copyFrame(margelo::nitro::camera::HybridFrameSpec& frame,
               ::rnscanner::FrameMailbox::Slot& slot) noexcept;

/// `FrameResult.frame` of a camera frame in `slot`: its upright size, time, turn and mirroring.
FrameInfo frameInfoOf(const ::rnscanner::FrameMailbox::Slot& slot);

/// Writes `found`, `quad`, `metrics` and `photo` of `out` for a detection on an image whose stored
/// size is `width` by `height`, turned upright by `rotation`. `quad` (TL, TR, BR, BL, normalized
/// in the upright image) is reported only when `found`; metrics are measured against `bounds`
/// (the visible region), photometrics on `luma` (stored orientation, same size, code range
/// `range`) inside the quad's bounding box when found, else inside `bounds`. Clears `error` and
/// `fallback`.
/// Allocation-free.
void measureDetection(bool found, const ::rnscanner::Quad& quad, int width, int height,
                      ::rnscanner::Rotation rotation, const ::rnscanner::Rect& bounds,
                      const ::rnscanner::Plane& luma, ::rnscanner::LumaRange range,
                      FrameResult& out);

/// Straightens `quad` of an upright image into a new RGBA buffer and applies `filter`. The
/// capture path: allocates. Throws when the pixels cannot be read or the quad is not valid.
WarpedImage warp(margelo::nitro::image::HybridImageSpec& image,
                 const std::tuple<Point, Point, Point, Point>& quad, PageFilter filter);

}  // namespace margelo::nitro::rnscanner
