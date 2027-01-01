// Image operations: perspective correction and enhancement of a document image on the capture
// path, and the luma of an RGBA or BGRA image. Pure C++20, standard library only.
//
// Warp and enhance run once per capture, not per frame, so unlike the per-frame functions they may
// allocate. `lumaPlane` runs per frame on the web and does not.
#pragma once

#include <cstdint>
#include <utility>

#include "rnscanner/types.hpp"

namespace rnscanner {

/// A writable 8-bit RGBA image owned by the caller.
struct RgbaImage {
  /// First byte; R, G, B, A in memory order.
  uint8_t* data;
  int width;
  int height;
  /// Distance in bytes between the start of two consecutive rows; at least `width * 4`.
  int rowStride;
};

/// Size in pixels of the upright rectangle a quad turns into: the larger of the two opposite
/// edge lengths, for width (top and bottom edge) and for height (left and right edge), measured
/// in the pixels of an image of `srcWidth` by `srcHeight`. Each is at least 1, so the result can
/// size a destination buffer, and at most twice the longer side of the source: a quad inside the
/// image is never that long, and one reaching far outside cannot ask for an absurd buffer. It is
/// {0, 0} if the quad is not finite or a size is not positive.
///
/// @param q Corners in order TL, TR, BR, BL, normalized in the source image.
std::pair<int, int> warpSize(const Quad& q, int srcWidth, int srcHeight);

/// Cuts the quad `q` out of `src` and straightens it into `dst`, which fills the whole of `dst`.
///
/// The homography from the destination rectangle to the quad is solved from the four corner
/// pairs (direct linear transform, 8x8 Gaussian elimination with partial pivoting) and each
/// destination pixel is sampled bilinearly at its center; samples outside the image repeat the
/// edge pixels.
///
/// @param src `Rgba8` image; its stored orientation is the one `q` is normalized to.
/// @param q   Corners in order TL, TR, BR, BL of the document, normalized 0..1 in `src`; TL ends
///            up at the top left of `dst`.
/// @param dst Caller-owned buffer already sized by the caller (see `warpSize`); every pixel is
///            written, alpha included.
/// @return false, with `dst` untouched, if `src` is not `Rgba8` or has no data, `dst` has no data
///         or a non-positive size, or `q` is not a valid quad (`isValidQuad`; a counter-clockwise
///         quad would come out mirrored).
bool warpPerspective(const ImageView& src, const Quad& q, RgbaImage& dst);

/// Writes the BT.601 luma of an RGBA or BGRA image, with integer weights (77 R + 150 G + 29 B,
/// rounded, over 256): the plane `measureLuma` reads, for images that have none. Native still
/// images and the web build both use it, so both give the same photometrics, and `Enhance::Gray`
/// gives the same values.
///
/// Per-frame hot path on the web: it does not allocate and does not throw.
///
/// @param src `Rgba8` or `Bgra8` image with 4 bytes per pixel; rows may be padded. Nothing is
///            written for `Yuv420` or a null plane.
/// @param out Caller-owned buffer of `src.width * src.height` bytes, rows tightly packed, in the
///            orientation of `src`.
void lumaPlane(const ImageView& src, uint8_t* out);

/// Look of the scanned page.
enum class Enhance {
  /// Per-channel stretch of the 1st to 99th percentile to the full range: whitens the paper and
  /// removes a color cast, keeps the colors of the content.
  Color,
  /// BT.601 luma.
  Gray,
  /// Black ink on white paper, from an adaptive threshold that tolerates shadows.
  BlackWhite,
};

/// Enhances `img` in place; alpha is left as it is.
///
/// - Gray: BT.601 luma, written to R, G and B.
/// - BlackWhite: Bradley adaptive threshold over an integral image of the luma. A pixel is black
///   when its luma is at least 15% below the mean of the square window around it (window side
///   `min(width, height) / 16`, clipped at the borders), white otherwise. Strokes much wider than
///   the window come out hollow, which suits text but not large dark areas.
/// - Color: per-channel 1st to 99th percentile contrast stretch. A channel whose percentiles
///   coincide is left unchanged.
///
/// Allocates (an integral image or histograms). Does nothing if `img` has no data or a
/// non-positive size.
void enhance(RgbaImage& img, Enhance mode);

}  // namespace rnscanner
