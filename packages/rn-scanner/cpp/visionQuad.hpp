// Apple Vision's document corners to the library's quads. Standard library and the core only, so
// it builds and is tested on the host (tests/visionQuad_test.cpp); the code that calls Vision
// lives in ios/HybridAppleVisionDetector.mm.
#pragma once

#include <array>
#include <cstdint>
#include <rnscanner/types.hpp>

namespace rnscanner {

/// The `CGImagePropertyOrientation` (EXIF orientation, 1..8) that tells Vision how to turn a
/// stored frame upright, for the clockwise `rotation` that makes it upright: R0 → 1 (up),
/// R90 → 6 (right), R180 → 3 (down), R270 → 8 (left). Never a mirrored value: the quad is not
/// mirrored for a front camera (see `FrameInfo.mirrored`).
///
/// EXIF 6 is an image whose content is turned 90 degrees to the left in memory (its top is on the
/// left) and needs a quarter turn clockwise to be shown, the same frame as VisionCamera's `Left`,
/// for which `rotationFor` gives R90. Checked against Vision on macOS: a page rotated that way in
/// memory and passed with 6 gives the corners of the upright page.
uint32_t visionOrientation(Rotation rotation);

/// Corners of a Vision `VNRectangleObservation` in its own space: normalized 0..1 in the image as
/// Vision was told to see it (after the orientation it was given, so upright), origin at the
/// bottom left, y up. Order: `topLeft`, `topRight`, `bottomRight`, `bottomLeft`, which Vision
/// names by position in that space (not by which way the page reads).
using VisionCorners = std::array<Point, 4>;

/// Converts Vision's corners to a quad normalized to the whole upright image, x right, y down,
/// ordered TL, TR, BR, BL.
///
/// `crop` is the part of the upright image Vision saw, normalized (x, y its top-left corner); the
/// whole image is `{0, 0, 1, 1}`. Vision's corners are relative to that part.
///
/// Vision's labels are positions, so the quad's TL is the corner at the top left of the image,
/// even for a page turned upside down (the model's quad would start at the page's own top left).
/// Flipping y keeps the order clockwise on screen. Does not validate the quad (`isValidQuad`).
Quad visionToUpright(const VisionCorners& corners, Rect crop);

}  // namespace rnscanner
