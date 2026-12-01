// Host tests of the Apple Vision corner conversion: Vision's bottom-left-origin corners must come
// out as a clockwise TL, TR, BR, BL quad in the upright image, inside the crop Vision saw, and
// each frame orientation must map to the EXIF orientation that turns it upright.
#include "visionQuad.hpp"

#include <doctest/doctest.h>

#include <rnscanner/geometry.hpp>

#include "frameAdapter.hpp"

using namespace rnscanner;

namespace {

void checkPoint(Point got, Point want) {
  CHECK(got.x == doctest::Approx(want.x).epsilon(1e-6));
  CHECK(got.y == doctest::Approx(want.y).epsilon(1e-6));
}

constexpr Rect kWhole{0.f, 0.f, 1.f, 1.f};

}  // namespace

TEST_CASE("visionToUpright flips y and keeps Vision's order as TL, TR, BR, BL") {
  // Vision's answer on macOS for apps/example/assets/replay/page-tilted.png (768x1024), a page
  // seen with perspective whose top edge is the short one near the image top.
  const VisionCorners v{
      {{0.2569f, 0.8125f}, {0.7222f, 0.8008f}, {0.8472f, 0.1992f}, {0.1458f, 0.2070f}}};
  const Quad q = visionToUpright(v, kWhole);
  checkPoint(q.p[0], {0.2569f, 0.1875f});
  checkPoint(q.p[1], {0.7222f, 0.1992f});
  checkPoint(q.p[2], {0.8472f, 0.8008f});
  checkPoint(q.p[3], {0.1458f, 0.7930f});
  // TL is above BL and left of TR on screen; the quad is clockwise, so the core accepts it.
  CHECK(q.p[0].y < q.p[3].y);
  CHECK(q.p[0].x < q.p[1].x);
  CHECK(isValidQuad(q, 768.f / 1024.f));
}

TEST_CASE("visionToUpright of a page turned upside down is still a valid clockwise quad") {
  // Vision names corners by position, so a page rotated 180 degrees comes back with the same
  // labels as an upright one: TL at the image's top left.
  const VisionCorners v{{{0.2f, 0.9f}, {0.8f, 0.85f}, {0.75f, 0.1f}, {0.25f, 0.15f}}};
  const Quad q = visionToUpright(v, kWhole);
  CHECK(isValidQuad(q, 0.75f));
  // The same corners in counter-clockwise order (a mirrored page) stay invalid after the flip.
  const VisionCorners mirrored{{v[1], v[0], v[3], v[2]}};
  CHECK_FALSE(isValidQuad(visionToUpright(mirrored, kWhole), 0.75f));
}

TEST_CASE("visionToUpright places corners relative to the crop Vision saw") {
  const Rect crop{0.25f, 0.5f, 0.5f, 0.25f};
  // The crop's own corners: Vision's (0, 1) is the crop's top left, (1, 0) its bottom right.
  const VisionCorners v{{{0.f, 1.f}, {1.f, 1.f}, {1.f, 0.f}, {0.f, 0.f}}};
  const Quad q = visionToUpright(v, crop);
  checkPoint(q.p[0], {0.25f, 0.5f});
  checkPoint(q.p[1], {0.75f, 0.5f});
  checkPoint(q.p[2], {0.75f, 0.75f});
  checkPoint(q.p[3], {0.25f, 0.75f});
  // A point inside: Vision (0.5, 0.25) is half across and three quarters down the crop.
  const Quad mid =
      visionToUpright({{{0.5f, 0.25f}, {0.5f, 0.25f}, {0.5f, 0.25f}, {0.5f, 0.25f}}}, crop);
  checkPoint(mid.p[0], {0.5f, 0.6875f});
}

TEST_CASE("visionOrientation turns each camera orientation upright") {
  // The orientation VisionCamera reports → the rotation the core applies → what Vision is told.
  // EXIF 6 is a frame whose content is turned left (VisionCamera Left); 8 turned right.
  CHECK(visionOrientation(rotationFor(CameraOrientation::Up)) == 1);
  CHECK(visionOrientation(rotationFor(CameraOrientation::Left)) == 6);
  CHECK(visionOrientation(rotationFor(CameraOrientation::Down)) == 3);
  CHECK(visionOrientation(rotationFor(CameraOrientation::Right)) == 8);
}
