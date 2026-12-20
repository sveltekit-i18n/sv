# Benchmark

What `npm run bench` measured on `@sveltekit-i18n/sv` 1.3.1, written by the release that published it. A pull request compares its branch with its base in a comment; this file keeps the figures of each release beside its code.

Node v24.24.0, linux x64; `sv` 1.11.0 and `@sveltejs/sv-utils` 1.3.0. A time is the first call in a process of its own, as `sv` makes it, and the median of 11 processes; a spread leaves out the lowest and the highest quarter of them, rounded down.

## Sizes

Bytes of the bundle `sv` imports and of the tarball it downloads: the same on every machine.

| Row | Value |
| --- | ---: |
| dist/index.js, minified | 765,214 B |
| the tarball sv downloads, gzipped | 210,929 B |

## Times

Milliseconds, of one machine at one time: compare them only with figures measured beside them.

| Row | Median | Spread |
| --- | ---: | --- |
| import the add-on, sv loaded | 22.4 ms | 21.7 ms to 22.6 ms |
| run(), TypeScript, default options | 28.3 ms | 27.1 ms to 28.7 ms |
| run(), JavaScript, every option | 33.8 ms | 33.1 ms to 35.3 ms |
| run(), a project with its own hooks, layout loads and params | 38.9 ms | 37.3 ms to 39.7 ms |
| run(), the same with 2,000 lines in each of those | 158 ms | 155 ms to 167 ms |
| run(), the same with a second locale under routing: translated, with universal hooks | 159 ms | 158 ms to 165 ms |
