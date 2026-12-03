# Test fixtures

Photos used by the end-to-end test (`src/e2e.test.ts`). Both come from Wikimedia Commons, were
downloaded as the 1280 px wide rendition Commons serves, and are otherwise unmodified. Neither
shows people or personal data.

| File                    | Source                                                                                                                                                                                                                                                                   | Author       | License                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------------------------------------------------- |
| `notebook-on-desk.jpg`  | [White work table with notes, smartphone and laptop (Unsplash).jpg](<https://commons.wikimedia.org/wiki/File:White_work_table_with_notes,_smartphone_and_laptop_(Unsplash).jpg>) (originally [unsplash.com/photos/pUAM5hPaCRI](https://unsplash.com/photos/pUAM5hPaCRI)) | JESHOOTS.COM | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `table-no-document.jpg` | [Empty coffee shop interior with wooden table and water skis.jpg](https://commons.wikimedia.org/wiki/File:Empty_coffee_shop_interior_with_wooden_table_and_water_skis.jpg) (originally [unsplash.com/photos/jUOaONoXJQk](https://unsplash.com/photos/jUOaONoXJQk))       | Drew Coffman | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

## Annotations

`annotations.json` holds, per file, the image size and the document's corners, normalized 0..1
in the upright image and ordered TL, TR, BR, BL (`null` when the photo has no document). The
corners of the open notebook were placed by eye on its outer cover corners, checked on 3x crops
and by drawing the quad back onto the photo; they are accurate to a few pixels.

## Expected detection

These tests run DocAligner FastViT-T8 (`packages/models/docaligner-fastvit-t8`), not the default
model, DocAligner LCNet-100: they check the pipeline, and LCNet-100 finds no page in
`notebook-on-desk.jpg`.

`expected-notebook.json` holds the corners (TL, TR, BR, BL, normalized) and peaks that the web
pipeline of the end-to-end test finds on `notebook-on-desk.jpg`: jpeg-js decoding, the core's
preprocess and decode in WebAssembly, and onnxruntime-web. `notebook-on-desk-decoded.png` is that
photo as jpeg-js decodes it, stored losslessly (derived from the JPEG above, same license). Its name
differs from the JPEG's by more than the extension because an Android release build turns bundled
images into resources named without it, and two files with one name fail the build.

The example app's self-test runs the native `detectImage` on the PNG and passes when every
coordinate is within 1e-3 of the expected values; the end-to-end test checks that the web pipeline
still finds them. The PNG exists because JPEG decoders differ: on this photo jpeg-js and Android's
libjpeg-turbo differ by up to 69 levels per channel, which moves the bottom-right corner by 7e-3,
while the same pixels give the same corners on both platforms.

Regenerate both files only when the pipeline, the model or the photo changes on purpose (needs
`bun run wasm:build` and `bun run fetch` in the model package):

```sh
bun packages/rn-scanner/src/e2e.expected.ts
```
