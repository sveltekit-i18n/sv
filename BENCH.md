# Benchmark

What `npm run bench` measured on `@sveltekit-i18n/sv` 1.4.0, written by the release that published it. A pull request compares its branch with its base in a comment; this file keeps the figures of each release beside its code.

Node v24.24.0, linux x64; `sv` 1.12.1 and `@sveltejs/sv-utils` 1.3.0. A time is the first call in a process of its own, as `sv` makes it, and the median of 11 processes; a spread leaves out the lowest and the highest quarter of them, rounded down.

## Sizes

Bytes of the bundle `sv` imports and of the tarball it downloads: the same on every machine.

| Row | Value |
| --- | ---: |
| dist/index.js, minified | 765,679 B |
| the tarball sv downloads, gzipped | 211,469 B |

## Times

Milliseconds, of one machine at one time: compare them only with figures measured beside them.

| Row | Median | Spread |
| --- | ---: | --- |
| import the add-on, sv loaded | 34.4 ms | 33.9 ms to 34.9 ms |
| run(), TypeScript, default options | 48.5 ms | 48 ms to 49.1 ms |
| run(), JavaScript, every option | 57.1 ms | 55.4 ms to 57.7 ms |
| run(), a project with its own hooks, layout loads and params | 64.5 ms | 64.2 ms to 65.5 ms |
| run(), the same with 2,000 lines in each of those | 244 ms | 242 ms to 249 ms |
| run(), the same with a second locale under routing: translated, with universal hooks | 262 ms | 255 ms to 265 ms |
