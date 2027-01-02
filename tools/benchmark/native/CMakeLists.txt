# ort_bench: one model on the official ONNX Runtime for macOS, through the native module's own
# session wrapper (packages/react-native-scanner/cpp/OrtSession.cpp). Built and run by
# tools/benchmark/src/native.ts.
cmake_minimum_required(VERSION 3.21)
project(rnscanner_ort_bench LANGUAGES CXX)

if(NOT APPLE)
  message(FATAL_ERROR "ort_bench compares the CPU with CoreML: macOS only.")
endif()
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Microsoft's release archive, the version the apps use (see AGENTS.md), pinned by hash.
include(FetchContent)
FetchContent_Declare(
  onnxruntime
  URL https://github.com/microsoft/onnxruntime/releases/download/v1.31.1/onnxruntime-osx-arm64-1.31.1.tgz
  URL_HASH SHA256=2e1344a1926ee50eb25b38153cb6992c3567515aef0e677a1a520a1798896d6f
  SOURCE_SUBDIR no-cmake-project)
FetchContent_MakeAvailable(onnxruntime)

set(MODULE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../../../packages/react-native-scanner/cpp)
add_executable(ort_bench ort_bench.cpp ${MODULE_DIR}/OrtSession.cpp)
target_include_directories(ort_bench PRIVATE ${MODULE_DIR})
target_include_directories(ort_bench SYSTEM PRIVATE ${onnxruntime_SOURCE_DIR}/include)
target_link_libraries(ort_bench PRIVATE ${onnxruntime_SOURCE_DIR}/lib/libonnxruntime.dylib)
target_compile_options(ort_bench PRIVATE -Wall -Wextra -Werror)
set_target_properties(ort_bench PROPERTIES BUILD_RPATH ${onnxruntime_SOURCE_DIR}/lib)
