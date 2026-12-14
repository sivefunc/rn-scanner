# FastViT-T8: from version 1.0.0 to 2.0.0

`optimize.py` rewrites the ONNX file DocAligner publishes (version 1.0.0 of this package) into the one
version 2.0.0 ships. The model is not retrained and gives the same corners. It is a one-off tool;
nothing in the library runs Python.

| Change                                                                             | Why                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The 52 largest weight tensors are stored as float16, with a `Cast` back to float32 | The file goes from 13.2 MB to 6.7 MB. ONNX Runtime folds the `Cast`s when it loads the model, so it computes in float32 on every platform, as before                                                                             |
| The 15 `Einsum` nodes become `Mul` and `Add`                                       | They are weighted sums with constant weights. `Einsum` is the one operator of the model that ONNX Runtime's CoreML provider lacks, and it cut the model into 16 parts. Without it CoreML takes the model whole (`coreML` option) |
| The batch dimension is 1 instead of symbolic                                       | The library always runs one image                                                                                                                                                                                                |

Tensors under 4096 elements stay float32: they are few bytes, and rounding them moved the corners'
peaks far more than rounding the large ones.

## Accuracy before and after

| Dataset                        | Pages found: 1.0.0 | 2.0.0          | Mean JI: 1.0.0 | 2.0.0  | Corner error p50: 1.0.0 | 2.0.0   |
| ------------------------------ | ------------------ | -------------- | -------------- | ------ | ----------------------- | ------- |
| SmartDoc 2015, every frame     | 24887 of 24889     | 24887 of 24889 | 0.9797         | 0.9797 | 0.209 %                 | 0.208 % |
| Synthetic                      | 851 of 1000        | 851 of 1000    | 0.8087         | 0.8087 | 0.330 %                 | 0.330 % |
| Large pages (`sizes`)          | 280 of 375         | 280 of 375     | 0.7207         | 0.7207 | 0.294 %                 | 0.294 % |
| Pages cut by the frame (`cut`) | 15 of 114          | 15 of 114      | 0.0858         | 0.0858 | 9.047 %                 | 9.047 % |

On the 200 synthetic scenes with no page, both report none.

The summaries are in `tools/benchmark/results/`; version 1.0.0's are in the git history. The largest
difference between the two files' heatmaps on 10 synthetic scenes is `maxDifference` in
`tools/benchmark/results/native-mac.json`.

## Running it

Python 3.12, in a virtual environment outside the repository; every package is pinned with its hash
(`requirements.txt`, generated with `uv pip compile requirements.in --generate-hashes --universal
--python-version 3.12 --no-header`):

```sh
gh release download models-docaligner-fastvit-t8-v1 --dir <dir>
python3 -m venv <venv>
<venv>/bin/pip install --require-hashes -r requirements.txt
<venv>/bin/python -I optimize.py <dir>/fastvit_t8_h_e_bifpn_256_fp32.onnx fastvit_t8_h_e_bifpn_256_fp16_weights.onnx
```

It is deterministic: it writes the same file, byte for byte, as the `sha256` in `manifest.json`
(`835d62532121c8f119aa8ecd5c4a6115c6b9263621b8974d0acccef9c224757a`).
