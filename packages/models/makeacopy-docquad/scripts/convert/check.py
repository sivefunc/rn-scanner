"""Check that the converted ONNX model computes what MakeACopy's NCNN model computes.

Runs NCNN and ONNX Runtime on the same letterboxed frames and compares `out0` (the corner logits,
before the Sigmoid convert.py appends). The converted model counts as the same model only when the
largest absolute difference is at most 1e-4 on every frame.

Usage:
  python -I check.py <model.ncnn.param> <model.ncnn.bin> <converted.onnx> <frames dir> [--count 20]

<frames dir> is searched recursively for .jpeg/.jpg/.png files; --count of them, evenly spaced in
sorted order, are used (for example the extracted SmartDoc 2015 Challenge 1 frames).
With --per-layer, it also prints the largest difference of every intermediate blob on the first
frame, to find where the two graphs part.
"""

import argparse
import math
import pathlib
import sys

import ncnn
import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image

LIMIT = 1e-4
SIZE = 256


def letterbox(path):
    """RGB, 0..1, NCHW, scaled to fit 256x256 on black, centred (DocQuadDetector.java)."""
    img = Image.open(path).convert("RGB")
    w, h = img.size
    s = min(SIZE / w, SIZE / h)
    nw, nh = round(w * s), round(h * s)
    canvas = Image.new("RGB", (SIZE, SIZE), (0, 0, 0))
    canvas.paste(img.resize((nw, nh), Image.BILINEAR), (round((SIZE - nw) / 2), round((SIZE - nh) / 2)))
    return np.ascontiguousarray(np.asarray(canvas, np.float32).transpose(2, 0, 1) / 255.0)


def ncnn_net(param, bin_path):
    net = ncnn.Net()
    # Full float32 everywhere: NCNN defaults to fp16 storage and arithmetic on ARM.
    net.opt.use_vulkan_compute = False
    net.opt.use_fp16_packed = False
    net.opt.use_fp16_storage = False
    net.opt.use_fp16_arithmetic = False
    net.opt.use_bf16_storage = False
    net.opt.num_threads = 1
    net.load_param(param)
    net.load_model(bin_path)
    return net


def run_ncnn(net, x, blobs):
    ex = net.create_extractor()
    ex.input("in0", ncnn.Mat(x))
    out = {}
    for name in blobs:
        ret, mat = ex.extract(name)
        if ret != 0:
            raise RuntimeError(f"NCNN could not extract {name}")
        out[name] = np.array(mat)
    return out


def ort_session(onnx_path, extra):
    """The converted model with `out0` (and `extra` blobs) added as outputs."""
    model = onnx.load(onnx_path)
    produced = {o for n in model.graph.node for o in n.output}
    for name in ["out0", *extra]:
        if name in produced and name not in {o.name for o in model.graph.output}:
            model.graph.output.append(onnx.ValueInfoProto(name=name))
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    return ort.InferenceSession(model.SerializeToString(), opts, providers=["CPUExecutionProvider"])


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("param")
    parser.add_argument("bin")
    parser.add_argument("onnx")
    parser.add_argument("frames")
    parser.add_argument("--count", type=int, default=20)
    parser.add_argument("--per-layer", action="store_true")
    args = parser.parse_args()

    files = sorted(p for p in pathlib.Path(args.frames).rglob("*") if p.suffix.lower() in (".jpeg", ".jpg", ".png"))
    if len(files) < args.count:
        sys.exit(f"{args.frames}: {len(files)} images, {args.count} needed")
    picked = [files[i * len(files) // args.count] for i in range(args.count)]

    blobs = []
    if args.per_layer:
        lines = open(args.param).read().splitlines()[2:]
        for line in lines:
            parts = line.split()
            if parts[0] in ("Input", "Split"):
                continue
            n_in, n_out = int(parts[2]), int(parts[3])
            blobs += parts[4 + n_in : 4 + n_in + n_out]

    net = ncnn_net(args.param, args.bin)
    sess = ort_session(args.onnx, blobs)
    names = [o.name for o in sess.get_outputs()]

    worst = 0.0
    for i, path in enumerate(picked):
        x = letterbox(path)
        ref = run_ncnn(net, x, ["out0"])["out0"]
        got = dict(zip(names, sess.run(None, {"in0": x[None]})))
        diff = float(np.abs(got["out0"][0] - ref).max())
        # NaN propagates through max() above, and max(worst, nan) keeps worst: a NaN or an infinity
        # in either output would otherwise hide in an "ok".
        if not math.isfinite(diff):
            print(f"FAIL: {path}: out0 has a value that is not finite (NaN or infinity)")
            return 1
        worst = max(worst, diff)
        span = (float(ref.min()), float(ref.max()))
        name = f"{path.parent.parent.name}/{path.parent.name}/{path.name}"
        print(f"{i + 1:2d} {name}  out0 {span[0]:.1f}..{span[1]:.1f}  max |out0 diff| {diff:.3g}")
        if args.per_layer and i == 0:
            ref_all = run_ncnn(net, x, blobs)
            for name in blobs:
                if name in got:
                    a, b = got[name][0], ref_all[name]
                    print(f"     blob {name:>6} {str(b.shape):>16}  max diff {float(np.abs(a.reshape(b.shape) - b).max()):.3g}")

    verdict = "ok" if worst <= LIMIT else "FAIL"
    print(f"{verdict}: largest |out0 diff| over {len(picked)} frames is {worst:.3g} (limit {LIMIT:g})")
    return 0 if worst <= LIMIT else 1


if __name__ == "__main__":
    sys.exit(main())
