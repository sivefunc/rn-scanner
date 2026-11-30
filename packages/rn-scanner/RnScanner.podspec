# iOS library of rn-scanner: the Nitro module and the C++ core, built from source, linked against
# ONNX Runtime. Follows the Nitro module template (react-native-nitro-modules 0.37.2), like
# android/build.gradle on Android.
require "json"
require File.join(__dir__, "ios", "onnxruntime")

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# Downloads (once, then cached) and checks the pinned ONNX Runtime, see ios/onnxruntime.rb.
RnScannerOnnxRuntime.vendor(File.join(__dir__, "ios", "onnxruntime"))

Pod::Spec.new do |s|
  s.name         = "RnScanner"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://github.com/sivefunc/rn-scanner"
  s.license      = package["license"]
  s.authors      = "rn-scanner contributors"

  # ONNX Runtime's iOS build needs iOS 15.1 (its MinimumOSVersion); React Native needs more.
  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://github.com/sivefunc/rn-scanner.git", :tag => "#{s.version}" }

  s.source_files = [
    # The module (C++ HybridObject, ONNX Runtime session, frame mailbox and adapter)
    "cpp/*.{hpp,cpp}",
    # The C++ core of this repository (cpp/core), compiled through one wrapper per source file
    "ios/core/*.cpp",
  ]

  # ONNX Runtime 1.31.1: a static library with its C and C++ headers.
  s.vendored_frameworks = "ios/onnxruntime/onnxruntime.xcframework"
  # What the static library needs from the system: CoreML for its CoreML execution provider (unused:
  # the session runs on the CPU), sqlite3 and zlib for its telemetry client's storage and uploads
  # (turned off by OrtSession).
  s.frameworks = "CoreML"
  s.libraries = "sqlite3", "z"

  s.pod_target_xcconfig = {
    # The core's headers (`#include <rnscanner/...>`). Through a node_modules symlink, `..` is
    # resolved from the package's real directory by the file system.
    "HEADER_SEARCH_PATHS" => "\"$(PODS_TARGET_SRCROOT)/../../cpp/core/include\"",
    # `#include <onnxruntime_cxx_api.h>`, as on Android; the headers are the same in every slice.
    # As system headers, so their documentation warnings stay out of the app's build log.
    "SYSTEM_HEADER_SEARCH_PATHS" =>
      "\"$(PODS_TARGET_SRCROOT)/ios/onnxruntime/onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers\"",
  }

  load File.join(__dir__, "nitrogen", "generated", "ios", "RnScanner+autolinking.rb")
  add_nitrogen_files(s)

  s.dependency "React-jsi"
  s.dependency "React-callinvoker"
  # VisionCamera's Frame (enqueue's argument) and react-native-nitro-image's Image (detectImage's).
  s.dependency "VisionCamera"
  s.dependency "NitroImage"
  install_modules_dependencies(s)
end
