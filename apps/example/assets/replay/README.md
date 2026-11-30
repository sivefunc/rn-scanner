# Replay frames

Frames of the example app's Replay tab, which runs the scanner without a camera. None shows a
person or personal data.

| File                   | Source                                                                                       | License                                         |
| ---------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `page-straight.png`    | Synthetic: rendered by `../../scripts/render-replay-frames.ts`, a page seen from straight on | MIT, like this repository (generated, no input) |
| `page-rotated.png`     | The same script: the page rotated                                                            | MIT                                             |
| `page-tilted.png`      | The same script: the page seen with perspective                                              | MIT                                             |
| `page-small.png`       | The same script: a smaller page, rotated                                                     | MIT                                             |
| `notebook-on-desk.jpg` | Not copied here: the app loads `packages/rn-scanner/fixtures/notebook-on-desk.jpg`           | CC0 1.0, see the fixtures README for the source |

The synthetic frames are 768x1024 PNGs (the size and aspect of the camera frames) of an A4-shaped
page with a made-up layout (bars for a title, a picture and lines of text, no readable text) over
a dark surface. Regenerate them with `bun apps/example/scripts/render-replay-frames.ts`; the
output is deterministic.
