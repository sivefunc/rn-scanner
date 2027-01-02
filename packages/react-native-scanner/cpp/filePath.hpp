// The model's path, from what an app has at hand.
#pragma once

#include <string>
#include <string_view>

namespace rnscanner {

/// The path of a `file://` URI, percent-decoded; any other string as it is, a plain path that is.
///
/// expo-asset gives an app the model as a URI. After an over-the-air update (expo-updates) on iOS,
/// its folder is `Application Support`, `Application%20Support` in the URI: a path that is not
/// decoded does not exist, and only on updated phones. An escape that is not two hexadecimal digits
/// stays as it is.
inline std::string filePath(const std::string& pathOrUri) {
  constexpr std::string_view kScheme = "file://";
  if (pathOrUri.compare(0, kScheme.size(), kScheme) != 0) return pathOrUri;
  const auto hex = [](char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  // `file://localhost/...` is the same file (RFC 8089).
  constexpr std::string_view kHost = "localhost/";
  const bool host = pathOrUri.compare(kScheme.size(), kHost.size(), kHost) == 0;
  const std::size_t start = kScheme.size() + (host ? kHost.size() - 1 : 0);
  std::string path;
  path.reserve(pathOrUri.size());
  for (std::size_t i = start; i < pathOrUri.size(); i++) {
    if (pathOrUri[i] == '%' && i + 2 < pathOrUri.size()) {
      const int high = hex(pathOrUri[i + 1]);
      const int low = hex(pathOrUri[i + 2]);
      if (high >= 0 && low >= 0) {
        path += static_cast<char>(high * 16 + low);
        i += 2;
        continue;
      }
    }
    path += pathOrUri[i];
  }
  return path;
}

}  // namespace rnscanner
