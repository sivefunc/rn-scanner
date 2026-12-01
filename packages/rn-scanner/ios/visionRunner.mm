#include "visionRunner.hpp"

#import <CoreGraphics/CoreGraphics.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>

#include "visionQuad.hpp"

namespace rnscanner {
namespace {

using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point start) {
  return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

// Vision's first document observation as an upright quad within `crop`. Vision returns at most
// one document per image.
VisionAnswer answerOf(VNDetectDocumentSegmentationRequest* request, const Rect& crop) {
  VisionAnswer a;
  VNRectangleObservation* obs = request.results.firstObject;
  if (obs == nil) return a;
  const auto pt = [](CGPoint p) { return Point{static_cast<float>(p.x), static_cast<float>(p.y)}; };
  a.any = true;
  a.confidence = obs.confidence;
  a.quad = visionToUpright(
      {pt(obs.topLeft), pt(obs.topRight), pt(obs.bottomRight), pt(obs.bottomLeft)}, crop);
  return a;
}

std::string describe(NSError* error) {
  return std::string("Apple Vision: ") +
         (error ? error.localizedDescription.UTF8String : "the request failed");
}

// The CGImage does not own the pixels: they belong to the caller, who outlives it.
void noRelease(void*, const void*, size_t) {}

// The still image's pixels as a CGImage, without a copy. Alpha is ignored, as by the core.
CGImageRef cgImageOf(const ImageView& view) {
  const size_t rowStride = static_cast<size_t>(view.planes[0].rowStride);
  CGDataProviderRef provider = CGDataProviderCreateWithData(
      nullptr, view.planes[0].data, rowStride * static_cast<size_t>(view.height), noRelease);
  if (!provider) return nullptr;
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  // CGBitmapInfo casts: the byte order and alpha constants are different enums.
  const bool bgra = view.format == PixelFormat::Bgra8;
  const CGBitmapInfo info =
      static_cast<CGBitmapInfo>(bgra ? kCGBitmapByteOrder32Little : kCGBitmapByteOrderDefault) |
      static_cast<CGBitmapInfo>(bgra ? kCGImageAlphaNoneSkipFirst : kCGImageAlphaNoneSkipLast);
  CGImageRef image = CGImageCreate(view.width, view.height, 8, 32, rowStride, space, info, provider,
                                   nullptr, false, kCGRenderingIntentDefault);
  CGColorSpaceRelease(space);
  CGDataProviderRelease(provider);
  return image;
}

}  // namespace

std::optional<std::string> visionDetectStill(const ImageView& image, Rect crop, VisionAnswer& out) {
  out = {};
  if (image.format != PixelFormat::Rgba8 && image.format != PixelFormat::Bgra8) {
    return std::string("Apple Vision: only RGBA and BGRA images are read");
  }
  // Whole pixels; the quad is placed with the crop actually used.
  const int x0 = std::clamp(static_cast<int>(std::floor(crop.x * image.width)), 0, image.width - 1);
  const int y0 =
      std::clamp(static_cast<int>(std::floor(crop.y * image.height)), 0, image.height - 1);
  const int x1 =
      std::clamp(static_cast<int>(std::ceil((crop.x + crop.w) * image.width)), x0 + 1, image.width);
  const int y1 = std::clamp(static_cast<int>(std::ceil((crop.y + crop.h) * image.height)), y0 + 1,
                            image.height);
  const Rect used{static_cast<float>(x0) / image.width, static_cast<float>(y0) / image.height,
                  static_cast<float>(x1 - x0) / image.width,
                  static_cast<float>(y1 - y0) / image.height};
  @autoreleasepool {
    CGImageRef whole = cgImageOf(image);
    if (!whole) return std::string("Apple Vision: cannot wrap the image's pixels");
    CGImageRef cropped = CGImageCreateWithImageInRect(whole, CGRectMake(x0, y0, x1 - x0, y1 - y0));
    CGImageRelease(whole);
    if (!cropped) return std::string("Apple Vision: cannot crop the image");
    VNDetectDocumentSegmentationRequest* request = [VNDetectDocumentSegmentationRequest new];
    VNImageRequestHandler* handler =
        [[VNImageRequestHandler alloc] initWithCGImage:cropped
                                           orientation:kCGImagePropertyOrientationUp
                                               options:@{}];
    NSError* error = nil;
    const BOOL ok = [handler performRequests:@[ request ] error:&error];
    CGImageRelease(cropped);
    if (!ok) return describe(error);
    out = answerOf(request, used);
  }
  return std::nullopt;
}

struct VisionFrameDetector::State {
  VNSequenceRequestHandler* handler = [VNSequenceRequestHandler new];
  VNDetectDocumentSegmentationRequest* request = [VNDetectDocumentSegmentationRequest new];
  NSArray<VNRequest*>* requests = @[ request ];
  CVPixelBufferRef buffer = nullptr;

  ~State() {
    if (buffer) CVPixelBufferRelease(buffer);
  }

  // Copies the frame's luma and chroma into `buffer` (NV12, IOSurface-backed so Vision can hand it
  // to the GPU or Neural Engine without another copy). Allocates only when the size changes. The
  // camera's own buffer is not kept: holding it would starve VisionCamera's buffer pool.
  bool fill(const ImageView& image) {
    const int w = image.width, h = image.height;
    if (!buffer || static_cast<int>(CVPixelBufferGetWidth(buffer)) != w ||
        static_cast<int>(CVPixelBufferGetHeight(buffer)) != h) {
      if (buffer) CVPixelBufferRelease(buffer);
      buffer = nullptr;
      NSDictionary* attributes = @{(id)kCVPixelBufferIOSurfacePropertiesKey : @{}};
      // Full range, as the core reads every frame: a video-range frame (16..235) is seen with
      // slightly less contrast, which does not move the page's edges.
      if (CVPixelBufferCreate(kCFAllocatorDefault, w, h,
                              kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                              (__bridge CFDictionaryRef)attributes, &buffer) != kCVReturnSuccess) {
        buffer = nullptr;
        return false;
      }
    }
    if (CVPixelBufferLockBaseAddress(buffer, 0) != kCVReturnSuccess) return false;
    const Plane& y = image.planes[0];
    auto* dstY = static_cast<uint8_t*>(CVPixelBufferGetBaseAddressOfPlane(buffer, 0));
    const size_t strideY = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0);
    for (int r = 0; r < h; ++r) {
      std::memcpy(dstY + r * strideY, y.data + static_cast<size_t>(r) * y.rowStride,
                  static_cast<size_t>(w));
    }
    // Chroma sample by sample: the copies keep the camera's layout (interleaved NV12 on iOS,
    // planar or interleaved elsewhere), see planesToImageView.
    const Plane& u = image.planes[1];
    const Plane& v = image.planes[2];
    auto* dstUV = static_cast<uint8_t*>(CVPixelBufferGetBaseAddressOfPlane(buffer, 1));
    const size_t strideUV = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1);
    const int cw = (w + 1) / 2, ch = (h + 1) / 2;
    for (int r = 0; r < ch; ++r) {
      const uint8_t* su = u.data + static_cast<size_t>(r) * u.rowStride;
      const uint8_t* sv = v.data + static_cast<size_t>(r) * v.rowStride;
      uint8_t* d = dstUV + r * strideUV;
      for (int c = 0; c < cw; ++c) {
        d[2 * c] = su[c * u.pixelStride];
        d[2 * c + 1] = sv[c * v.pixelStride];
      }
    }
    CVPixelBufferUnlockBaseAddress(buffer, 0);
    return true;
  }
};

VisionFrameDetector::VisionFrameDetector() : state_(std::make_unique<State>()) {}

VisionFrameDetector::~VisionFrameDetector() = default;

std::optional<std::string> VisionFrameDetector::detect(const ImageView& frame, Rotation rotation,
                                                       VisionAnswer& out, double& copyMs,
                                                       double& visionMs) {
  out = {};
  copyMs = visionMs = 0;
  if (frame.format != PixelFormat::Yuv420) {
    return std::string("Apple Vision: camera frames must be YUV 4:2:0");
  }
  // A plain std::thread has no autorelease pool: without this one, Vision's per-frame objects
  // would pile up until the thread ends.
  @autoreleasepool {
    auto start = Clock::now();
    const bool filled = state_->fill(frame);
    copyMs = msSince(start);
    if (!filled) return std::string("Apple Vision: cannot copy the frame into a pixel buffer");

    start = Clock::now();
    NSError* error = nil;
    const BOOL ok = [state_->handler
        performRequests:state_->requests
        onCVPixelBuffer:state_->buffer
            orientation:static_cast<CGImagePropertyOrientation>(visionOrientation(rotation))
                  error:&error];
    visionMs = msSince(start);
    if (!ok) return describe(error);
    out = answerOf(state_->request, Rect{0.f, 0.f, 1.f, 1.f});
  }
  return std::nullopt;
}

}  // namespace rnscanner
