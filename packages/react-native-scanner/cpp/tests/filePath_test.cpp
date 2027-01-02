// What an app passes as a model's path, as expo-asset gives it in each case.
#include "filePath.hpp"

#include <doctest/doctest.h>

using rnscanner::filePath;

TEST_CASE("filePath: a URI gives its path, decoded") {
  CHECK(filePath("file:///data/user/0/app/files/model.onnx") ==
        "/data/user/0/app/files/model.onnx");
  // iOS after an over-the-air update.
  CHECK(filePath("file:///var/mobile/Library/Application%20Support/.expo-internal/a.onnx") ==
        "/var/mobile/Library/Application Support/.expo-internal/a.onnx");
  CHECK(filePath("file:///a/canci%C3%B3n/m.onnx") == "/a/canci\xC3\xB3n/m.onnx");
  CHECK(filePath("file://localhost/data/model.onnx") == "/data/model.onnx");
}

TEST_CASE("filePath: a plain path is not touched, nor is a % that escapes nothing") {
  CHECK(filePath("/data/a%20b.onnx") == "/data/a%20b.onnx");
  CHECK(filePath("file:///a/100%/m%2.onnx") == "/a/100%/m%2.onnx");
  CHECK(filePath("file:///a%2") == "/a%2");
  CHECK(filePath("") == "");
}
