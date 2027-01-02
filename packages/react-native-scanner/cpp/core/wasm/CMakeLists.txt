# The core compiled to WebAssembly with Emscripten, plus the doctest suite compiled the same way.
#
#   emcmake cmake -S packages/react-native-scanner/cpp/core/wasm -B build-wasm -G Ninja && cmake --build build-wasm
#
# Writes packages/react-native-scanner/wasm/core.{js,wasm} (the module loaded by src/web/core.ts) and
# packages/react-native-scanner/wasm/core_tests.{js,wasm} (run with `bun packages/react-native-scanner/wasm/core_tests.js`).
cmake_minimum_required(VERSION 3.21)
project(rnscanner_core_wasm LANGUAGES CXX)

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "Configure this project with emcmake (Emscripten).")
endif()

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# Applies to the core library and the tests alike, so the suite runs the code the module ships.
add_compile_options(-O3 -msimd128)

set(RNSCANNER_BUILD_TESTS ON CACHE BOOL "" FORCE)
set(RNSCANNER_WERROR ON CACHE BOOL "" FORCE)
add_subdirectory(.. core)

set(RNSCANNER_WASM_OUT ${CMAKE_CURRENT_SOURCE_DIR}/../../../wasm)

# Browsers only (a page or a worker): with `node` in the list Emscripten adds a branch that imports
# `node:module`, which bundlers for the web cannot resolve. Bun and Node load it too when the caller
# instantiates the binary itself through `instantiateWasm` (src/web/core.ts does).
add_executable(rnscanner_core_wasm exports.cpp)
target_link_libraries(rnscanner_core_wasm PRIVATE rnscanner_core)
target_compile_options(rnscanner_core_wasm PRIVATE -Wall -Wextra -Werror)
target_link_options(
  rnscanner_core_wasm PRIVATE
  -O3
  -msimd128
  -sMODULARIZE
  -sEXPORT_ES6
  -sENVIRONMENT=web,worker
  -sALLOW_MEMORY_GROWTH
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32)
set_target_properties(rnscanner_core_wasm PROPERTIES OUTPUT_NAME core RUNTIME_OUTPUT_DIRECTORY
                                                     ${RNSCANNER_WASM_OUT})

# The doctest suite from the same sources. doctest reports a failed REQUIRE by throwing, so the
# suite needs exception catching; -sEXIT_RUNTIME makes the process exit with the test result.
target_compile_options(rnscanner_core_tests PRIVATE -fwasm-exceptions)
target_link_options(rnscanner_core_tests PRIVATE -O3 -msimd128 -fwasm-exceptions
                    -sENVIRONMENT=node -sEXIT_RUNTIME -sALLOW_MEMORY_GROWTH)
set_target_properties(rnscanner_core_tests PROPERTIES OUTPUT_NAME core_tests
                                                      RUNTIME_OUTPUT_DIRECTORY ${RNSCANNER_WASM_OUT})
