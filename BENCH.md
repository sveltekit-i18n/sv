# Benchmark

What `npm run bench` measured on `@sveltekit-i18n/sv` 1.1.1, written by the release that published it. A pull request compares its branch with its base in a comment; this file keeps the figures of each release beside its code.

Node v24.22.3, linux x64; `sv` 1.1.1 and `@sveltejs/sv-utils` 1.0.2. A time is the first call in a process of its own, as `sv` makes it, and the median of 11 processes; a spread leaves out the lowest and the highest quarter of them, rounded down.

## Sizes

Bytes of the bundle `sv` imports and of the tarball it downloads: the same on every machine.

| Row | Value |
| --- | ---: |
| dist/index.js, minified | 794,159 B |
| the tarball sv downloads, gzipped | 217,304 B |

## Times

Milliseconds, of one machine at one time: compare them only with figures measured beside them.

| Row | Median | Spread |
| --- | ---: | --- |
| import the add-on, sv loaded | 29.5 ms | 26.5 ms to 29.9 ms |
| run(), TypeScript, default options | 53 ms | 50.1 ms to 56.3 ms |
| run(), JavaScript, every option | 59.4 ms | 56.2 ms to 60.6 ms |
| run(), a project with its own hooks, layout loads and params | 63.5 ms | 60.3 ms to 67.5 ms |
| run(), the same with 2,000 lines in each of those | 225 ms | 208 ms to 233 ms |
| run(), the same with a second locale under routing: translated, with universal hooks | 234 ms | 221 ms to 244 ms |
