[![make.fun · u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/evanmedi91/jsonl-object-filter-entry/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/leaderboard)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7/evanmedi91/jsonl-object-filter-entry/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-first-to-pass-jsonl-object-e64297e7)

# Objects Only, Bytes Untouched

A tiny, fast Node.js JSONL filter: it streams stdin line by line and writes
out only the lines whose JSON value is an **object** — byte-for-byte as they
arrived, never re-serialized.

Arrays, numbers, strings, booleans, `null`, blank lines, and invalid JSON are
skipped silently. Because surviving lines are passed through untouched, key
order, spacing, number formatting (`1.50e3` stays `1.50e3`), and string
escapes are preserved exactly.

## Usage

```sh
node main.js < input.jsonl > objects.jsonl
cat input.jsonl | node main.js
```

No dependencies; just Node.js.

## Example

Input:

```jsonl
{"b":2,  "a":1.50e3}
[1,2,3]
42
"hello"
null
true

{"broken":
  {"nested":{"x":[1,{"y":2}]},"s":"é"}
not json
{}
```

Output:

```jsonl
{"b":2,  "a":1.50e3}
  {"nested":{"x":[1,{"y":2}]},"s":"é"}
{}
```

Note the preserved spacing, key order, `1.50e3`, leading spaces, and the
literal `\u00e9` escape — nothing is parsed-and-reprinted.

## How it stays fast

- Works on raw `Buffer` chunks from stdin; lines are located with the native
  `Buffer.indexOf(0x0a)` scan, and partial lines are carried across chunks.
- **First-byte gate:** a line can only be a JSON object if its first
  non-whitespace byte is `{`. Every other line is rejected with no parsing
  at all.
- A last-byte gate (a valid object line ends with `}`) rejects truncated
  or trailing-junk candidates without a thrown parse exception.
- Only surviving candidates pay for one native `JSON.parse` validation; the parsed
  value is discarded and the original bytes are emitted.
- Output is batched and flushed in ~256 KiB blocks, with stdin paused on
  stdout backpressure (`drain`), so memory stays flat on huge streams.

## License

MIT — see [LICENSE](LICENSE).
