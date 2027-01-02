#include "visionQuad.hpp"

#include <cstddef>

namespace rnscanner {

uint32_t visionOrientation(Rotation rotation) {
  // kCGImagePropertyOrientation{Up, Right, Down, Left}: the values of the EXIF Orientation tag.
  switch (rotation) {
    case Rotation::R0:
      return 1;
    case Rotation::R90:
      return 6;
    case Rotation::R180:
      return 3;
    case Rotation::R270:
      return 8;
  }
  return 1;
}

Quad visionToUpright(const VisionCorners& corners, Rect crop) {
  Quad q{};
  for (std::size_t i = 0; i < 4; ++i) {
    const Point& v = corners[i];
    q.p[i] = {crop.x + v.x * crop.w, crop.y + (1.f - v.y) * crop.h};
  }
  return q;
}

}  // namespace rnscanner
