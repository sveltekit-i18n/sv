# Benchmark

What `npm run bench` measured on `@sveltekit-i18n/sv` 1.1.2, written by the release that published it. A pull request compares its branch with its base in a comment; this file keeps the figures of each release beside its code.

Node v24.22.3, linux x64; `sv` 1.1.1 and `@sveltejs/sv-utils` 1.0.2. A time is the first call in a process of its own, as `sv` makes it, and the median of 11 processes; a spread leaves out the lowest and the highest quarter of them, rounded down.

## Sizes

Bytes of the bundle `sv` imports and of the tarball it downloads: the same on every machine.

| Row | Value |
| --- | ---: |
| dist/index.js, minified | 794,159 B |
| the tarball sv downloads, gzipped | 217,310 B |

## Times

Milliseconds, of one machine at one time: compare them only with figures measured beside them.

| Row | Median | Spread |
| --- | ---: | --- |
| import the add-on, sv loaded | 34.6 ms | 34.2 ms to 35.1 ms |
| run(), TypeScript, default options | 66.9 ms | 66.7 ms to 67.8 ms |
| run(), JavaScript, every option | 74.1 ms | 73.8 ms to 75.6 ms |
| run(), a project with its own hooks, layout loads and params | 81.8 ms | 81.5 ms to 82.1 ms |
| run(), the same with 2,000 lines in each of those | 285 ms | 280 ms to 287 ms |
| run(), the same with a second locale under routing: translated, with universal hooks | 294 ms | 289 ms to 297 ms |
