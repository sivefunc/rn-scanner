// Apple Vision over a list of images, for the calibration of `appleVisionMinConfidence`
// (tools/benchmark/src/calibrate.ts --vision). macOS only: it runs the library's still-image path
// (`visionDetectStill` of ios/visionRunner.mm) on the real Vision framework of the Mac, which is
// not an iPhone's Vision; the calibration says so.
//
//   ls images/*.jpeg | build-native/vision_bench > vision.jsonl
//
// Reads one image path per line on stdin (any format ImageIO reads, taken as upright) and prints
// one JSON line per image on stdout: `{"path":..., "found":..., "confidence":..., "quad":...}`.
// `found` is true when Vision returned a document whose quad is valid (`isValidQuad`), the
// detector's test before its confidence threshold; `confidence` is Vision's (0 with no document);
// `quad` is TL, TR, BR, BL normalized to the image, or null with no document. An image that cannot
// be read or run gives `"error"` instead.
#include "visionRunner.hpp"

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

#include <cstdint>
#include <cstdio>
#include <iostream>
#include <rnscanner/geometry.hpp>
#include <string>
#include <vector>

using namespace rnscanner;

namespace {

// `s` as the inside of a JSON string: quotes, backslashes and control characters escaped.
std::string jsonEscape(const std::string& s) {
  std::string out;
  for (const char c : s) {
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (static_cast<unsigned char>(c) < 0x20) {
      char buf[8];
      std::snprintf(buf, sizeof buf, "\\u%04x", c);
      out += buf;
    } else {
      out += c;
    }
  }
  return out;
}

// The image at `path` drawn into upright RGBA, or false when ImageIO cannot read it.
bool loadRgba(const std::string& path, int& w, int& h, std::vector<uint8_t>& px) {
  @autoreleasepool {
    NSURL* url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path.c_str()]];
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, nullptr);
    if (!src) return false;
    CGImageRef cg = CGImageSourceCreateImageAtIndex(src, 0, nullptr);
    CFRelease(src);
    if (!cg) return false;
    w = static_cast<int>(CGImageGetWidth(cg));
    h = static_cast<int>(CGImageGetHeight(cg));
    px.assign(static_cast<size_t>(w) * h * 4, 0);
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx =
        CGBitmapContextCreate(px.data(), w, h, 8, 4 * w, space,
                              static_cast<CGBitmapInfo>(kCGBitmapByteOrderDefault) |
                                  static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast));
    if (ctx) {
      CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), cg);
      CGContextRelease(ctx);
    }
    CGColorSpaceRelease(space);
    CGImageRelease(cg);
    return ctx != nullptr;
  }
}

}  // namespace

int main() {
  std::string path;
  std::vector<uint8_t> px;
  while (std::getline(std::cin, path)) {
    if (path.empty()) continue;
    const std::string p = jsonEscape(path);
    int w = 0, h = 0;
    if (!loadRgba(path, w, h, px)) {
      std::printf("{\"path\":\"%s\",\"error\":\"cannot read the image\"}\n", p.c_str());
      continue;
    }
    const ImageView view{PixelFormat::Rgba8, w, h, {{px.data(), 4 * w, 4}, {}, {}}};
    VisionAnswer a;
    if (const auto error = visionDetectStill(view, rnscanner::Rect{0.f, 0.f, 1.f, 1.f}, a)) {
      std::printf("{\"path\":\"%s\",\"error\":\"%s\"}\n", p.c_str(), jsonEscape(*error).c_str());
      continue;
    }
    const bool found = a.any && isValidQuad(a.quad, static_cast<float>(w) / h);
    std::printf("{\"path\":\"%s\",\"found\":%s,\"confidence\":%.4f,\"quad\":", p.c_str(),
                found ? "true" : "false", a.confidence);
    if (a.any) {
      const auto& q = a.quad.p;
      std::printf("[[%.5f,%.5f],[%.5f,%.5f],[%.5f,%.5f],[%.5f,%.5f]]}\n", q[0].x, q[0].y, q[1].x,
                  q[1].y, q[2].x, q[2].y, q[3].x, q[3].y);
    } else {
      std::printf("null}\n");
    }
    std::fflush(stdout);
  }
  return 0;
}
