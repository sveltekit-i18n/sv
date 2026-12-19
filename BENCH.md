# Benchmark

What `npm run bench` measured on `@sveltekit-i18n/sv` 1.3.0, written by the release that published it. A pull request compares its branch with its base in a comment; this file keeps the figures of each release beside its code.

Node v24.24.0, linux x64; `sv` 1.1.1 and `@sveltejs/sv-utils` 1.0.2. A time is the first call in a process of its own, as `sv` makes it, and the median of 11 processes; a spread leaves out the lowest and the highest quarter of them, rounded down.

## Sizes

Bytes of the bundle `sv` imports and of the tarball it downloads: the same on every machine.

| Row | Value |
| --- | ---: |
| dist/index.js, minified | 796,741 B |
| the tarball sv downloads, gzipped | 218,741 B |

## Times

Milliseconds, of one machine at one time: compare them only with figures measured beside them.

| Row | Median | Spread |
| --- | ---: | --- |
| import the add-on, sv loaded | 35.4 ms | 34.4 ms to 36 ms |
| run(), TypeScript, default options | 68.1 ms | 67 ms to 68.6 ms |
| run(), JavaScript, every option | 76 ms | 74.2 ms to 76.5 ms |
| run(), a project with its own hooks, layout loads and params | 82.8 ms | 81.8 ms to 85.3 ms |
| run(), the same with 2,000 lines in each of those | 292 ms | 285 ms to 297 ms |
| run(), the same with a second locale under routing: translated, with universal hooks | 297 ms | 296 ms to 299 ms |
