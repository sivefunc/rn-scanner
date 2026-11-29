cmake_minimum_required(VERSION 3.20)
project(rnscanner_core LANGUAGES CXX)

option(RNSCANNER_BUILD_TESTS "Build the unit tests (needs network access on first configure)"
       ${PROJECT_IS_TOP_LEVEL})

add_library(rnscanner_core STATIC src/preprocess.cpp src/geometry.cpp src/decode.cpp
            src/photometrics.cpp src/imageops.cpp)
target_compile_features(rnscanner_core PUBLIC cxx_std_20)
target_include_directories(rnscanner_core PUBLIC include)
if(NOT MSVC)
  target_compile_options(rnscanner_core PRIVATE -Wall -Wextra -Werror)
endif()

if(RNSCANNER_BUILD_TESTS)
  include(FetchContent)
  # doctest is a test-only dependency. Its own CMakeLists declares a minimum CMake version that
  # CMake 4 rejects, and only the header is needed, so it is fetched without being configured.
  FetchContent_Declare(
    doctest
    GIT_REPOSITORY https://github.com/doctest/doctest.git
    GIT_TAG v2.4.11
    GIT_SHALLOW TRUE
    SOURCE_SUBDIR no-cmake-project)
  FetchContent_MakeAvailable(doctest)

  add_executable(rnscanner_core_tests tests/main.cpp tests/preprocess_test.cpp
                                   tests/geometry_test.cpp tests/decode_test.cpp
                                   tests/photometrics_test.cpp tests/imageops_test.cpp)
  target_link_libraries(rnscanner_core_tests PRIVATE rnscanner_core)
  target_include_directories(rnscanner_core_tests SYSTEM PRIVATE ${doctest_SOURCE_DIR})
  if(NOT MSVC)
    target_compile_options(rnscanner_core_tests PRIVATE -Wall -Wextra -Werror)
  endif()

  enable_testing()
  add_test(NAME rnscanner_core_tests COMMAND rnscanner_core_tests)

  # Writes the host reference of the WebAssembly parity test (see the comment in the source).
  if(NOT EMSCRIPTEN)
    add_executable(rnscanner_parity_fixture tools/parity_fixture.cpp)
    target_link_libraries(rnscanner_parity_fixture PRIVATE rnscanner_core)
    if(NOT MSVC)
      target_compile_options(rnscanner_parity_fixture PRIVATE -Wall -Wextra -Werror)
    endif()
  endif()
endif()
