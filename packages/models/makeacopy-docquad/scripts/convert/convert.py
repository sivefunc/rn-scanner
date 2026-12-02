"""Convert MakeACopy's DocQuadNet-256 from NCNN (.param + .bin) back to ONNX.

MakeACopy ships the model only as NCNN, converted from ONNX opset 17. The graph uses a handful of
standard layers, so it can be rebuilt one layer at a time with onnx.helper. This script handles
exactly the layer types and parameters DocQuadNet-256 uses and refuses anything else, so a change
upstream fails loudly instead of converting wrongly.

Output: input `in0` [1,3,H,W] float32, output `heatmap` [1,4,H/4,W/4] = Sigmoid(out0). MakeACopy's
postprocessor treats `out0` as logits (see README.md), and rn-scanner's heatmap decoder expects
values 0..1, hence the Sigmoid. The mask head (`out1`) is not an output: nothing decodes it yet,
and dropping it removes its two convolutions from the graph.

Usage:
  python -I convert.py <model.ncnn.param> <model.ncnn.bin> <out.onnx> [--size 256]

Formats, from NCNN's source (src/paramdict.cpp, src/modelbin.cpp, docs/developer-guide/
operation-param-weight-table.md):
- .param: magic 7767517, then "<layers> <blobs>", then one line per layer:
  type name n_in n_out inputs... outputs... key=value...
- .bin: each layer's weights in layer order. A weight blob loaded with type 0 starts with a 4-byte
  tag: 0x00000000 is float32, 0x01306B47 is float16 (padded to 4 bytes). Bias blobs (type 1) are
  raw float32 with no tag.
"""

import argparse
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

PARAM_MAGIC = 7767517
TAG_FP32 = 0x00000000
TAG_FP16 = 0x01306B47
OPSET = 17
ONE_SIXTH = np.float32(1.0 / 6.0)


class Layer:
    def __init__(self, line):
        parts = line.split()
        self.type, self.name = parts[0], parts[1]
        n_in, n_out = int(parts[2]), int(parts[3])
        self.inputs = parts[4 : 4 + n_in]
        self.outputs = parts[4 + n_in : 4 + n_in + n_out]
        self.params = {}
        for kv in parts[4 + n_in + n_out :]:
            key, value = kv.split("=")
            if int(key) < 0:
                raise ValueError(f"{self.name}: array parameter {kv} is not supported")
            self.params[int(key)] = float(value) if "." in value or "e" in value else int(value)

    def p(self, key, default=None):
        return self.params.get(key, default)

    def require_keys(self, allowed):
        extra = set(self.params) - set(allowed)
        if extra:
            raise ValueError(f"{self.name} ({self.type}): unsupported parameters {sorted(extra)}")


class WeightReader:
    def __init__(self, path):
        self.data = open(path, "rb").read()
        self.offset = 0

    def _take(self, nbytes):
        if self.offset + nbytes > len(self.data):
            raise ValueError(".bin ends before the weights the .param describes")
        chunk = self.data[self.offset : self.offset + nbytes]
        self.offset += nbytes
        return chunk

    def tagged(self, count):
        """A type-0 blob: 4-byte storage tag, then float32 or float16 values."""
        tag = int.from_bytes(self._take(4), "little")
        if tag == TAG_FP32:
            return np.frombuffer(self._take(4 * count), dtype="<f4").copy()
        if tag == TAG_FP16:
            nbytes = (2 * count + 3) // 4 * 4  # NCNN pads fp16 data to 4 bytes
            return np.frombuffer(self._take(nbytes)[: 2 * count], dtype="<f2").astype(np.float32)
        raise ValueError(f"weight storage tag {tag:#010x} is not float32 or float16")

    def raw(self, count):
        """A type-1 blob (biases): raw float32, no tag."""
        return np.frombuffer(self._take(4 * count), dtype="<f4").copy()


def conv_out(size, kernel, stride, pad_begin, pad_end, dilation):
    return (size + pad_begin + pad_end - dilation * (kernel - 1) - 1) // stride + 1


def convert(param_path, bin_path, size):
    lines = [line for line in open(param_path).read().splitlines() if line.strip()]
    if int(lines[0]) != PARAM_MAGIC:
        raise ValueError(f"{param_path}: not an NCNN .param file (magic {lines[0]})")
    layers = [Layer(line) for line in lines[2:]]
    weights = WeightReader(bin_path)

    nodes, inits = [], []
    shapes = {}  # blob name -> (C, H, W); a pooled vector is (C, 1, 1)
    alias = {}  # Split outputs -> their input
    outputs = {}

    def blob(name):
        return alias.get(name, name)

    def init(name, array):
        inits.append(numpy_helper.from_array(array.astype(np.float32), name))
        return name

    for layer in layers:
        ins = [blob(i) for i in layer.inputs]
        out = layer.outputs[0] if layer.outputs else None
        t = layer.type

        if t == "Input":
            layer.require_keys([])
            shapes[out] = (3, size, size)

        elif t == "Split":
            layer.require_keys([])
            for o in layer.outputs:
                alias[o] = ins[0]

        elif t in ("Convolution", "ConvolutionDepthWise"):
            keys = [0, 1, 11, 12, 13, 14, 2, 3, 4, 5, 6, 9] + ([7] if t == "ConvolutionDepthWise" else [])
            layer.require_keys(keys)
            c_in, h, w = shapes[ins[0]]
            c_out = layer.p(0)
            kw, kh = layer.p(1), layer.p(11, layer.p(1))
            dw, dh = layer.p(2, 1), layer.p(12, layer.p(2, 1))
            sw, sh = layer.p(3, 1), layer.p(13, layer.p(3, 1))
            pl, pt = layer.p(4, 0), layer.p(14, layer.p(4, 0))
            group = layer.p(7, 1)
            if pl < 0 or pt < 0:
                raise ValueError(f"{layer.name}: NCNN 'same' padding ({pl}, {pt}) is not supported")
            n = layer.p(6)
            if n != c_out * (c_in // group) * kh * kw:
                raise ValueError(f"{layer.name}: weight size {n} does not match the shapes")
            wt = weights.tagged(n).reshape(c_out, c_in // group, kh, kw)
            bias = weights.raw(c_out) if layer.p(5, 0) else np.zeros(c_out, np.float32)
            conv_out_name = f"{out}_conv" if layer.p(9, 0) else out
            nodes.append(
                helper.make_node(
                    "Conv",
                    [ins[0], init(f"{layer.name}_w", wt), init(f"{layer.name}_b", bias)],
                    [conv_out_name],
                    name=layer.name,
                    kernel_shape=[kh, kw],
                    strides=[sh, sw],
                    dilations=[dh, dw],
                    pads=[pt, pl, pt, pl],  # NCNN defaults pad_bottom and pad_right to top and left
                    group=group,
                )
            )
            act = layer.p(9, 0)
            if act == 1:
                nodes.append(helper.make_node("Relu", [conv_out_name], [out], name=f"{layer.name}_relu"))
            elif act != 0:
                raise ValueError(f"{layer.name}: activation type {act} is not supported")
            shapes[out] = (
                c_out,
                conv_out(h, kh, sh, pt, pt, dh),
                conv_out(w, kw, sw, pl, pl, dw),
            )

        elif t == "Pooling":
            layer.require_keys([0, 4])
            if layer.p(0) != 1 or layer.p(4) != 1:
                raise ValueError(f"{layer.name}: only global average pooling is supported")
            nodes.append(helper.make_node("GlobalAveragePool", ins, [out], name=layer.name))
            shapes[out] = (shapes[ins[0]][0], 1, 1)

        elif t == "InnerProduct":
            # On a pooled [1,C,1,1] vector, a fully connected layer is a 1x1 convolution.
            layer.require_keys([0, 1, 2, 9])
            c_in = shapes[ins[0]][0]
            if shapes[ins[0]][1:] != (1, 1):
                raise ValueError(f"{layer.name}: InnerProduct is only supported after global pooling")
            c_out = layer.p(0)
            if layer.p(2) != c_out * c_in:
                raise ValueError(f"{layer.name}: weight size does not match the shapes")
            wt = weights.tagged(c_out * c_in).reshape(c_out, c_in, 1, 1)
            bias = weights.raw(c_out) if layer.p(1, 0) else np.zeros(c_out, np.float32)
            fc_out = f"{out}_fc" if layer.p(9, 0) else out
            nodes.append(
                helper.make_node(
                    "Conv",
                    [ins[0], init(f"{layer.name}_w", wt), init(f"{layer.name}_b", bias)],
                    [fc_out],
                    name=layer.name,
                    kernel_shape=[1, 1],
                )
            )
            act = layer.p(9, 0)
            if act == 1:
                nodes.append(helper.make_node("Relu", [fc_out], [out], name=f"{layer.name}_relu"))
            elif act != 0:
                raise ValueError(f"{layer.name}: activation type {act} is not supported")
            shapes[out] = (c_out, 1, 1)

        elif t == "HardSwish":
            # NCNN: x * clamp(alpha * x + beta, 0, 1). ONNX HardSwish fixes alpha 1/6, beta 0.5.
            layer.require_keys([0, 1])
            if np.float32(layer.p(0, 0.2)) != ONE_SIXTH or layer.p(1, 0.5) != 0.5:
                raise ValueError(f"{layer.name}: HardSwish with alpha {layer.p(0)}, beta {layer.p(1)}")
            nodes.append(helper.make_node("HardSwish", ins, [out], name=layer.name))
            shapes[out] = shapes[ins[0]]

        elif t == "HardSigmoid":
            layer.require_keys([0, 1])
            nodes.append(
                helper.make_node(
                    "HardSigmoid",
                    ins,
                    [out],
                    name=layer.name,
                    alpha=float(np.float32(layer.p(0, 0.2))),
                    beta=float(layer.p(1, 0.5)),
                )
            )
            shapes[out] = shapes[ins[0]]

        elif t == "BinaryOp":
            # NCNN broadcasts a pooled vector over the channels of a feature map; [1,C,1,1] does
            # the same in ONNX.
            layer.require_keys([0])
            op = {0: "Add", 2: "Mul"}.get(layer.p(0, 0))
            if op is None:
                raise ValueError(f"{layer.name}: BinaryOp type {layer.p(0)} is not supported")
            nodes.append(helper.make_node(op, ins, [out], name=layer.name))
            a, b = shapes[ins[0]], shapes[ins[1]]
            shapes[out] = a if a[1] * a[2] >= b[1] * b[2] else b

        elif t == "Interp":
            # Bilinear (0=2) with align_corner 0 (6=0): ONNX Resize linear, half_pixel.
            layer.require_keys([0, 3, 4, 6])
            if layer.p(0) != 2 or layer.p(6, 0) != 0:
                raise ValueError(f"{layer.name}: only bilinear without align_corners is supported")
            c = shapes[ins[0]][0]
            oh, ow = layer.p(3), layer.p(4)
            sizes = f"{layer.name}_sizes"
            inits.append(numpy_helper.from_array(np.array([1, c, oh, ow], np.int64), sizes))
            nodes.append(
                helper.make_node(
                    "Resize",
                    [ins[0], "", "", sizes],
                    [out],
                    name=layer.name,
                    mode="linear",
                    coordinate_transformation_mode="half_pixel",
                )
            )
            shapes[out] = (c, oh, ow)

        else:
            raise ValueError(f"{layer.name}: layer type {t} is not supported")

        for o in layer.outputs:
            if o in ("out0", "out1"):
                outputs[o] = shapes[blob(o)]

    if weights.offset != len(weights.data):
        raise ValueError(f".bin has {len(weights.data) - weights.offset} bytes the .param does not use")
    if "out0" not in outputs:
        raise ValueError("the graph has no out0")

    c, h, w = outputs["out0"]
    nodes.append(helper.make_node("Sigmoid", ["out0"], ["heatmap"], name="heatmap_sigmoid"))
    graph = helper.make_graph(
        nodes,
        "docquadnet256",
        [helper.make_tensor_value_info("in0", TensorProto.FLOAT, [1, 3, size, size])],
        [helper.make_tensor_value_info("heatmap", TensorProto.FLOAT, [1, c, h, w])],
        inits,
    )
    model = helper.make_model(
        graph,
        opset_imports=[helper.make_opsetid("", OPSET)],
        producer_name="rn-scanner scripts/convert",
    )
    model.ir_version = 8  # the IR version of opset 17
    model = prune(model)
    onnx.checker.check_model(model, full_check=True)
    return model


def prune(model):
    """Drop the nodes and initializers no graph output depends on (the mask head)."""
    graph = model.graph
    needed = {o.name for o in graph.output}
    keep = []
    for node in reversed(graph.node):
        if any(o in needed for o in node.output):
            keep.append(node)
            needed.update(i for i in node.input if i)
    keep.reverse()
    del graph.node[:]
    graph.node.extend(keep)
    inits = [i for i in graph.initializer if i.name in needed]
    del graph.initializer[:]
    graph.initializer.extend(inits)
    return model


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("param")
    parser.add_argument("bin")
    parser.add_argument("out")
    parser.add_argument("--size", type=int, default=256, help="input width and height (default 256)")
    args = parser.parse_args()
    model = convert(args.param, args.bin, args.size)
    onnx.save(model, args.out)
    print(f"{args.out}: {len(model.graph.node)} nodes, input in0 [1,3,{args.size},{args.size}], output heatmap")


if __name__ == "__main__":
    sys.exit(main())
