# Font of the social images

`ScannerTitle.ttf` is one cut (weight 800, width 78) of Mona Sans, the variable font that the pages use, from
`@fontsource-variable/mona-sans` 6.0.2. `next/og` needs a file with one cut, and not in WOFF2. Made with:

```sh
fonttools varLib.instancer mona-sans-latin-wdth-normal.woff2 wght=800 wdth=78
```

Mona Sans is by GitHub, under the SIL Open Font License 1.1 (`LICENSE`), which reserves its name: a changed file, as this
one, has to have another, also inside.
