# 3.21 for PROJECT_IS_TOP_LEVEL, which turns the tests and -Werror on only for a standalone build.
cmake_minimum_required(VERSION 3.21)
project(rnscanner_core LANGUAGES CXX)

option(RNSCANNER_BUILD_TESTS "Build the unit tests (needs network access on first configure)"
       ${PROJECT_IS_TOP_LEVEL})
# Warnings are errors when the core is built on its own (and in CI), not when an app's build
# includes it: a warning added by a future compiler must not break that build.
option(RNSCANNER_WERROR "Treat compiler warnings as errors" ${PROJECT_IS_TOP_LEVEL})
set(RNSCANNER_WARNINGS -Wall -Wextra $<$<BOOL:${RNSCANNER_WERROR}>:-Werror>)

add_library(rnscanner_core STATIC src/preprocess.cpp src/geometry.cpp src/decode.cpp
            src/luma.cpp src/imageops.cpp)
target_compile_features(rnscanner_core PUBLIC cxx_std_20)
target_include_directories(rnscanner_core PUBLIC include)
if(NOT MSVC)
  target_compile_options(rnscanner_core PRIVATE ${RNSCANNER_WARNINGS})
endif()

if(RNSCANNER_BUILD_TESTS)
  include(FetchContent)
  # Extracted files get the extraction time, so a new version rebuilds what depends on it.
  if(POLICY CMP0135)
    cmake_policy(SET CMP0135 NEW)
  endif()
  # doctest is a test-only dependency. Its own CMakeLists declares a minimum CMake version that
  # CMake 4 rejects, and only the header is needed, so it is fetched without being configured.
  FetchContent_Declare(
    doctest
    URL https://github.com/doctest/doctest/archive/refs/tags/v2.5.3.tar.gz
    URL_HASH SHA256=174ebc4e769928959614789c5b4e9c3d0a0f81a62bb608756b127bfebfb21331
    SOURCE_SUBDIR no-cmake-project)
  FetchContent_MakeAvailable(doctest)

  add_executable(rnscanner_core_tests tests/main.cpp tests/preprocess_test.cpp
                                   tests/geometry_test.cpp tests/decode_test.cpp
                                   tests/luma_test.cpp tests/imageops_test.cpp)
  target_link_libraries(rnscanner_core_tests PRIVATE rnscanner_core)
  target_include_directories(rnscanner_core_tests SYSTEM PRIVATE ${doctest_SOURCE_DIR})
  if(NOT MSVC)
    target_compile_options(rnscanner_core_tests PRIVATE ${RNSCANNER_WARNINGS})
  endif()

  enable_testing()
  add_test(NAME rnscanner_core_tests COMMAND rnscanner_core_tests)

  # Writes the host reference of the WebAssembly parity test (see the comment in the source).
  if(NOT EMSCRIPTEN)
    add_executable(rnscanner_parity_fixture tools/parity_fixture.cpp)
    target_link_libraries(rnscanner_parity_fixture PRIVATE rnscanner_core)
    if(NOT MSVC)
      target_compile_options(rnscanner_parity_fixture PRIVATE ${RNSCANNER_WARNINGS})
    endif()
  endif()
endif()
