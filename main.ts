// Objects Only, Bytes Untouched -- a JSON Lines filter for Node 22.
//
// Brief: the program receives exactly one command-line argument, the path
// to a JSON Lines file (0 bytes to 20 MB). For each input line, in input
// order, if the line parses per RFC 8259 as a single JSON value whose top
// level is an object, write the original line's bytes unchanged to
// standard output followed by \n. Everything else is dropped: arrays,
// strings, numbers, booleans, null, malformed JSON, blank lines. Never
// reformat, reorder or re-escape what passes: bytes in, same bytes out.
// Exit code 0. Standard library only, no network, deterministic.
//
// How it works: the file is read as raw bytes and split on \n only (a
// trailing \r from a CRLF ending belongs to the line ending, not to the
// line). Each candidate line is first checked as strict UTF-8, then run
// through a hand-written iterative RFC 8259 validator (explicit stack,
// so deeply nested values cannot overflow the call stack the way a
// recursive parser would). The validator accepts exactly the JSON
// grammar: whitespace is space, tab, CR and LF only; strings forbid raw
// control characters and allow only the RFC escapes with four hex
// digits after \u; numbers follow the RFC grammar (no leading zeros, a
// fraction and an exponent each need at least one digit); literals are
// exactly true, false and null. The whole line must be consumed and the
// top-level value must be an object. Passing lines are written out as
// the original bytes, untouched.
//
// Fallback: with no argument it reads the single file in /input and
// writes the filtered bytes to the matching file in /output, the usual
// program-harness shape.
import * as fs from "node:fs";
import * as path from "node:path";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Iterative RFC 8259 validator. Returns true when `s` is exactly one
// JSON value (plus surrounding JSON whitespace) whose top level is an
// object.
function isJsonObjectLine(s: string): boolean {
  const n = s.length;
  let i = 0;
  const ws = (): void => {
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
      else break;
    }
  };
  const parseString = (): boolean => {
    // s[i] === '"'
    i++;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 0x22) { i++; return true; }          // closing quote
      if (c < 0x20) return false;                    // raw control char
      if (c === 0x5c) {                              // backslash escape
        i++;
        if (i >= n) return false;
        const e = s[i];
        if (e === '"' || e === "\\" || e === "/" || e === "b" ||
            e === "f" || e === "n" || e === "r" || e === "t") {
          i++;
        } else if (e === "u") {
          if (i + 4 >= n) return false;
          for (let k = 1; k <= 4; k++) {
            const h = s.charCodeAt(i + k);
            const hex = (h >= 0x30 && h <= 0x39) ||
                        (h >= 0x41 && h <= 0x46) ||
                        (h >= 0x61 && h <= 0x66);
            if (!hex) return false;
          }
          i += 5;
        } else return false;
      } else i++;
    }
    return false;                                    // unterminated
  };
  const parseNumber = (): boolean => {
    if (s[i] === "-") i++;
    if (i >= n) return false;
    if (s[i] === "0") i++;
    else if (s[i] >= "1" && s[i] <= "9") {
      while (i < n && s[i] >= "0" && s[i] <= "9") i++;
    } else return false;
    if (s[i] === ".") {
      i++;
      if (!(i < n && s[i] >= "0" && s[i] <= "9")) return false;
      while (i < n && s[i] >= "0" && s[i] <= "9") i++;
    }
    if (s[i] === "e" || s[i] === "E") {
      i++;
      if (s[i] === "+" || s[i] === "-") i++;
      if (!(i < n && s[i] >= "0" && s[i] <= "9")) return false;
      while (i < n && s[i] >= "0" && s[i] <= "9") i++;
    }
    return true;
  };

  ws();
  if (s[i] !== "{") return false;                    // top level: object
  // Explicit container stack: "{" or "[" for each open container.
  // States per container are tracked with a parallel stack of phases:
  //   object: "key" (expect member or }), "colon", "value", "comma"
  //   array:  "value" (expect element or ]), "comma"
  const stack: string[] = ["{"];
  const phase: string[] = ["key"];
  i++;                                               // consume "{"
  while (stack.length > 0) {
    ws();
    if (i >= n) return false;
    const top = stack[stack.length - 1];
    const ph = phase[phase.length - 1];
    const c = s[i];
    if (top === "{") {
      if (ph === "key") {
        if (c === "}") { i++; stack.pop(); phase.pop(); continue; }
        if (c !== '"') return false;
        if (!parseString()) return false;
        phase[phase.length - 1] = "colon";
        continue;
      }
      if (ph === "colon") {
        if (c !== ":") return false;
        i++;
        phase[phase.length - 1] = "value";
        continue;
      }
      if (ph === "comma") {
        if (c === "}") { i++; stack.pop(); phase.pop(); continue; }
        if (c !== ",") return false;
        i++;
        phase[phase.length - 1] = "key-after-comma";
        continue;
      }
      if (ph === "key-after-comma") {
        if (c !== '"') return false;                 // no trailing comma
        if (!parseString()) return false;
        phase[phase.length - 1] = "colon";
        continue;
      }
      // ph === "value": fall through to value parsing below.
    } else {                                         // top === "["
      if (ph === "comma") {
        if (c === "]") { i++; stack.pop(); phase.pop(); continue; }
        if (c !== ",") return false;
        i++;
        phase[phase.length - 1] = "value-after-comma";
        continue;
      }
      if (ph === "value" && c === "]") {
        i++; stack.pop(); phase.pop(); continue;
      }
      // "value" / "value-after-comma": parse a value below; a "]"
      // here in value-after-comma is a trailing comma and fails the
      // value dispatch, as it should.
    }
    // Parse one value at s[i]; on success the enclosing container
    // moves to its "comma" phase (set before descending, so nested
    // containers return to the right state).
    phase[phase.length - 1] = "comma";
    if (c === "{") { stack.push("{"); phase.push("key"); i++; }
    else if (c === "[") { stack.push("["); phase.push("value"); i++; }
    else if (c === '"') { if (!parseString()) return false; }
    else if (c === "t") {
      if (!s.startsWith("true", i)) return false;
      i += 4;
    } else if (c === "f") {
      if (!s.startsWith("false", i)) return false;
      i += 5;
    } else if (c === "n") {
      if (!s.startsWith("null", i)) return false;
      i += 4;
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      if (!parseNumber()) return false;
    } else return false;
  }
  ws();
  return i === n;                                    // nothing may follow
}

function filterBytes(data: Buffer): Buffer {
  const out: Buffer[] = [];
  let start = 0;
  const emit = (end: number): void => {
    let line = data.subarray(start, end);
    if (line.length > 0 && line[line.length - 1] === 0x0d) {
      line = line.subarray(0, line.length - 1);      // CRLF line ending
    }
    if (line.length === 0) return;
    let text: string;
    try {
      text = decoder.decode(line);
    } catch {
      return;                                        // not strict UTF-8
    }
    if (isJsonObjectLine(text)) {
      out.push(Buffer.from(line), Buffer.from("\n"));
    }
  };
  for (let i = 0; i < data.length; i++) {
    if (data[i] === 0x0a) {
      emit(i);
      start = i + 1;
    }
  }
  if (start < data.length) emit(data.length);        // last line, no LF
  return Buffer.concat(out);
}

const arg = process.argv[2];
if (arg) {
  process.stdout.write(filterBytes(fs.readFileSync(arg)));
} else {
  const inputs = fs.readdirSync("/input").filter((f) =>
    fs.statSync(path.join("/input", f)).isFile());
  fs.mkdirSync("/output", { recursive: true });
  for (const f of inputs) {
    const base = f.replace(/\.[^.]*$/, "");
    fs.writeFileSync(path.join("/output", base + ".out"),
      filterBytes(fs.readFileSync(path.join("/input", f))));
  }
}
