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
