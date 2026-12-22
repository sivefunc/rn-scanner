# Host tests of the native module's platform-free code (the frame adapter, the Apple Vision corner
# conversion, the frame mailbox, load gate and fallback policy), against the C++ core.
# Built on its own, like the core: cmake -S packages/rn-scanner/cpp/tests -B build-native.
cmake_minimum_required(VERSION 3.21)
project(rnscanner_native_tests LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The core as a library only; its own tests are built by its own project.
set(RNSCANNER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(../../../../cpp/core "${CMAKE_CURRENT_BINARY_DIR}/rnscanner_core")

# Same test framework and version as the core's tests (cpp/core/CMakeLists.txt).
include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()
FetchContent_Declare(
  doctest
  URL https://github.com/doctest/doctest/archive/refs/tags/v2.5.3.tar.gz
  URL_HASH SHA256=174ebc4e769928959614789c5b4e9c3d0a0f81a62bb608756b127bfebfb21331
  SOURCE_SUBDIR no-cmake-project)
FetchContent_MakeAvailable(doctest)

add_executable(
  rnscanner_native_tests
  ../../../../cpp/core/tests/main.cpp frameAdapter_test.cpp visionQuad_test.cpp lifecycle_test.cpp
  fallbackPolicy_test.cpp
  ../frameAdapter.cpp ../visionQuad.cpp ../FrameMailbox.cpp)
target_include_directories(rnscanner_native_tests PRIVATE ..)
target_include_directories(rnscanner_native_tests SYSTEM PRIVATE ${doctest_SOURCE_DIR})
target_link_libraries(rnscanner_native_tests PRIVATE rnscanner_core)
if(NOT MSVC)
  target_compile_options(rnscanner_native_tests PRIVATE -Wall -Wextra -Werror)
endif()

enable_testing()
add_test(NAME rnscanner_native_tests COMMAND rnscanner_native_tests)

# macOS only: the Apple Vision runner (ios/visionRunner.mm) against the real Vision framework, which
# the iOS simulator cannot stand in for (its document request answers the same outline for every
# image). Objective-C++ with ARC, as CocoaPods compiles it.
if(APPLE)
  enable_language(OBJCXX)
  add_executable(rnscanner_vision_tests ../../../../cpp/core/tests/main.cpp visionRunner_test.mm
                                        ../../ios/visionRunner.mm ../visionQuad.cpp)
  target_include_directories(rnscanner_vision_tests PRIVATE .. ../../ios)
  target_include_directories(rnscanner_vision_tests SYSTEM PRIVATE ${doctest_SOURCE_DIR})
  target_compile_options(rnscanner_vision_tests PRIVATE -fobjc-arc -Wall -Wextra -Werror)
  # The replay frames the tests read.
  target_compile_definitions(rnscanner_vision_tests
                             PRIVATE RNSCANNER_REPO_DIR="${CMAKE_CURRENT_SOURCE_DIR}/../../../..")
  target_link_libraries(
    rnscanner_vision_tests PRIVATE rnscanner_core "-framework Foundation" "-framework Vision"
                                   "-framework CoreVideo" "-framework CoreGraphics"
                                   "-framework ImageIO")
  add_test(NAME rnscanner_vision_tests COMMAND rnscanner_vision_tests)

  # Not a test: Apple Vision over a list of images, for the calibration of its confidence threshold
  # (tools/benchmark/src/calibrate.ts --vision). See vision_bench.mm.
  add_executable(vision_bench vision_bench.mm ../../ios/visionRunner.mm ../visionQuad.cpp)
  target_include_directories(vision_bench PRIVATE .. ../../ios)
  target_compile_options(vision_bench PRIVATE -fobjc-arc -Wall -Wextra -Werror)
  target_link_libraries(
    vision_bench PRIVATE rnscanner_core "-framework Foundation" "-framework Vision"
                         "-framework CoreVideo" "-framework CoreGraphics" "-framework ImageIO")
endif()
