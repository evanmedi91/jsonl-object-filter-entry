#!/usr/bin/env node
'use strict';
// Objects Only, Bytes Untouched
// Stream JSONL from stdin; write only lines whose JSON value is an object,
// byte-for-byte as received (never re-serialized). Non-objects, blank
// lines, and invalid JSON are skipped silently.
//
// Speed notes:
//  * Raw Buffer chunks; lines found with native indexOf(0x0a). A line split
//    across chunks is kept as a parts list and concatenated once, so a
//    small leftover never forces a copy of the whole next chunk and a huge
//    line never degrades into repeated re-copying.
//  * First-byte gate: only a line whose first non-whitespace byte is '{'
//    can be an object; arrays/numbers/strings/true/false/null/garbage are
//    rejected with zero parsing.
//  * Last-byte gate: a valid object line must end (modulo whitespace) with
//    '}', so truncated or trailing-junk candidates are rejected without
//    paying for a thrown JSON.parse exception.
//  * Survivors pay exactly one native JSON.parse validation; the value is
//    discarded and the original bytes are emitted, preserving key order,
//    spacing, number formatting and string escapes.
//  * Output parts are batched and written as one Buffer.concat per
//    ~256 KiB, pausing stdin on stdout backpressure; memory stays flat.

const stdin = process.stdin;
const stdout = process.stdout;
const NL = Buffer.from('\n');
const FLUSH_AT = 262144;

let pendingParts = []; // fragments of a line split across chunks
let pendingBytes = 0;
let outParts = [];
let outBytes = 0;

function flush() {
  if (outBytes === 0) return;
  const buf = outParts.length === 1 ? outParts[0] : Buffer.concat(outParts, outBytes);
  outParts = [];
  outBytes = 0;
  if (!stdout.write(buf)) {
    stdin.pause();
    stdout.once('drain', () => stdin.resume());
  }
}

function handleLine(line) {
  const n = line.length;
  if (n < 2) return; // shortest object is "{}"
  let i = 0;
  if (line[0] !== 0x7b) { // '{' fast path: most object lines start here
    while (i < n && (line[i] === 0x20 || line[i] === 0x09 || line[i] === 0x0d)) i++;
    if (i >= n || line[i] !== 0x7b) return;
  }
  let j = n - 1;
  while (j > i && (line[j] === 0x20 || line[j] === 0x09 || line[j] === 0x0d)) j--;
  if (line[j] !== 0x7d) return; // must end with '}'
  try {
    JSON.parse(line.toString('utf8', i, j + 1));
  } catch {
    return; // brace-shaped, but invalid JSON
  }
  outParts.push(line, NL);
  outBytes += n + 1;
  if (outBytes >= FLUSH_AT) flush();
}

stdin.on('data', (chunk) => {
  let start = 0;
  if (pendingBytes > 0) {
    const idx = chunk.indexOf(0x0a);
    if (idx === -1) {
      pendingParts.push(chunk);
      pendingBytes += chunk.length;
      return;
    }
    pendingParts.push(chunk.subarray(0, idx));
    pendingBytes += idx;
    handleLine(Buffer.concat(pendingParts, pendingBytes));
    pendingParts = [];
    pendingBytes = 0;
    start = idx + 1;
  }
  let idx;
  while ((idx = chunk.indexOf(0x0a, start)) !== -1) {
    if (idx > start) handleLine(chunk.subarray(start, idx));
    start = idx + 1;
  }
  if (start < chunk.length) {
    // Copy the tail so the (large) chunk buffer can be released.
    const tail = Buffer.from(chunk.subarray(start));
    pendingParts.push(tail);
    pendingBytes += tail.length;
  }
});

stdin.on('end', () => {
  if (pendingBytes > 0) {
    handleLine(pendingParts.length === 1
      ? pendingParts[0]
      : Buffer.concat(pendingParts, pendingBytes));
    pendingParts = [];
    pendingBytes = 0;
  }
  flush();
});

stdout.on('error', (err) => {
  if (err && err.code === 'EPIPE') process.exit(0);
  throw err;
});
