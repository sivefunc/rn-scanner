// Type of `core.js`, which `bun run wasm:build` writes next to this file (Emscripten,
// `-sMODULARIZE -sEXPORT_ES6`). The functions of the module are typed in src/web/core.ts.

/** Creates one instance of the WebAssembly core; takes Emscripten's module options. */
declare const factory: (options: object) => Promise<unknown>
export default factory
