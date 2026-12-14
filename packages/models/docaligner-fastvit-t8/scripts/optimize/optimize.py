"""Rewrites DocAligner's FastViT-T8 ONNX file into a smaller one that computes the same.

    python optimize.py <upstream.onnx> <out.onnx>

Three changes, none of which touches what the model learned:

1. Each `Einsum("b'i,i...->...")` becomes `w0 * x0 + w1 * x1 (+ w2 * x2)`. The neck (a BiFPN) adds
   feature maps with learned, constant weights; PyTorch exported each sum as Unsqueeze, Concat and
   Einsum. Einsum is the only operator of the model that ONNX Runtime's CoreML provider does not
   support, so it cut the graph into 16 CoreML parts with copies in between.
2. The batch dimension, symbolic upstream, is fixed at 1 (the library always runs one image).
   The CoreML provider takes static shapes only when asked to avoid dynamic ones.
3. The large weight tensors are stored as float16, each followed by a Cast to float32. ONNX Runtime
   folds the Casts when it loads the model, so every platform still computes in float32. Small
   tensors keep float32: they are few bytes and most of the sensitivity. FastViT's token mixers
   subtract two nearly equal values, so rounding a 3x3 filter of a few KB there moves the heatmaps
   more than rounding any of the large tensors.

The output is deterministic: the same input and package versions (requirements.txt) give the same
bytes, whose SHA-256 is in manifest.json.
"""

import sys

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper

# Tensors with fewer elements stay float32 (see 3. above).
MIN_ELEMENTS = 4096


def constant_values(model, names):
    """The values of tensors that depend on no input, computed by ONNX Runtime itself."""
    probe = onnx.ModelProto()
    probe.CopyFrom(model)
    del probe.graph.output[:]
    for name in names:
        probe.graph.output.append(helper.make_tensor_value_info(name, TensorProto.FLOAT, None))
    session = ort.InferenceSession(probe.SerializeToString(), providers=["CPUExecutionProvider"])
    feed = {i.name: np.zeros(i.shape, np.float32) for i in session.get_inputs()}
    return dict(zip(names, session.run(names, feed)))


def replace_einsums(graph, weights, producer):
    nodes = []
    for node in graph.node:
        if node.op_type != "Einsum":
            nodes.append(node)
            continue
        equation = helper.get_attribute_value(node.attribute[0]).decode()
        concat = producer[node.input[1]]
        stacked = [producer[name] for name in concat.input]
        if (
            equation.replace(" ", "") != "i,i...->..."
            or concat.op_type != "Concat"
            or any(n.op_type != "Unsqueeze" for n in stacked)
        ):
            raise SystemExit(f"{node.name}: not a weighted sum of stacked tensors ({equation})")
        w = weights[node.input[0]]
        if w.shape != (len(stacked),):
            raise SystemExit(f"{node.name}: {w.shape} weights for {len(stacked)} tensors")
        total = None
        for k, (source, value) in enumerate(zip(stacked, w)):
            weight, term = f"{node.name}/weight_{k}", f"{node.name}/term_{k}"
            graph.initializer.append(
                numpy_helper.from_array(np.full((1, 1, 1, 1), value, np.float32), weight)
            )
            nodes.append(helper.make_node("Mul", [source.input[0], weight], [term], term))
            if total is None:
                total = term
                continue
            name = node.output[0] if k == len(w) - 1 else f"{node.name}/sum_{k}"
            nodes.append(helper.make_node("Add", [total, term], [name], f"{node.name}/add_{k}"))
            total = name
    return nodes


def drop_unused(graph, nodes):
    """Removes the nodes and initializers nothing reads any more."""
    while True:
        used = {i for n in nodes for i in n.input} | {o.name for o in graph.output}
        kept = [n for n in nodes if any(o in used for o in n.output)]
        if len(kept) == len(nodes):
            break
        nodes = kept
    initializers = [i for i in graph.initializer if i.name in used]
    del graph.initializer[:]
    graph.initializer.extend(initializers)
    return nodes


def halve_weights(graph):
    """Stores the weights as float16; returns the Casts that turn them back into float32."""
    casts = []
    for tensor in graph.initializer:
        if tensor.data_type != TensorProto.FLOAT or np.prod(tensor.dims) < MIN_ELEMENTS:
            continue
        half = numpy_helper.to_array(tensor).astype(np.float16)
        if not np.isfinite(half).all():
            raise SystemExit(f"{tensor.name}: a weight is too large for float16")
        name = tensor.name
        tensor.CopyFrom(numpy_helper.from_array(half, f"{name}/float16"))
        casts.append(
            helper.make_node("Cast", [tensor.name], [name], f"{name}/cast", to=TensorProto.FLOAT)
        )
    print(f"{len(casts)} tensors stored as float16")
    return casts


def main(source, target):
    model = onnx.load(source)
    graph = model.graph
    for value in [*graph.input, *graph.output]:
        batch = value.type.tensor_type.shape.dim[0]
        batch.ClearField("dim_param")
        batch.dim_value = 1
    del graph.value_info[:]  # shapes with the symbolic batch

    producer = {o: n for n in graph.node for o in n.output}
    einsums = [n for n in graph.node if n.op_type == "Einsum"]
    weights = constant_values(model, [n.input[0] for n in einsums])
    nodes = drop_unused(graph, replace_einsums(graph, weights, producer))
    nodes = halve_weights(graph) + nodes
    print(f"{len(einsums)} Einsum nodes replaced; {len(graph.node)} nodes, now {len(nodes)}")
    del graph.node[:]
    graph.node.extend(nodes)

    onnx.checker.check_model(model, full_check=True)
    with open(target, "wb") as f:
        f.write(model.SerializeToString(deterministic=True))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
