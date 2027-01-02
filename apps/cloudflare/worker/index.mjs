// Cloudflare Workers fetch bridge for the blood-rpc wasm adapter (../main.blood).
//
// The Worker reads the HTTP request, packs it into a flat frame in wasm linear memory, calls the
// synchronous `cf_call` export, and turns the returned frame into a `Response`.
import wasmModule from "./blood_rpc.wasm";

const MAX_REQUEST_BODY = 1 << 20; // 1 MiB
const INITIAL_OUTPUT = 64 << 10; // 64 KiB
const MAX_OUTPUT = 8 << 20; // 8 MiB

// Must match `match_method` in main.blood.
const METHOD_CODES = { GET: 0, POST: 1, OPTIONS: 2, HEAD: 3, PUT: 4, PATCH: 5, DELETE: 6 };

// Framing headers the Workers runtime sets itself, plus the testkit's fixed Date line.
const DROP_RESPONSE_HEADERS = new Set([
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "date",
]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let runtime = null;

function getRuntime() {
  if (runtime === null) {
    const instance = new WebAssembly.Instance(wasmModule, {});
    const exports = instance.exports;
    exports.__wasm_call_ctors?.();
    const handle = exports.cf_init();
    if (handle === 0n) {
      throw new Error("blood-rpc wasm initialization failed");
    }
    runtime = { instance, exports, handle };
  }
  return runtime;
}

// Request frame:
// u8 method | u16 path_len | path | u16 header_count | (u16 name_len | name | u16 value_len | value)*
// | u32 body_len | body
function frameRequest(request, bodyBytes) {
  const code = METHOD_CODES[request.method];
  if (code === undefined) return null;
  const url = new URL(request.url);
  const pathBytes = encoder.encode(url.pathname + url.search);
  const headers = [...request.headers.entries()];
  if (!headers.some(([name]) => name.toLowerCase() === "host")) {
    headers.push(["host", url.host]);
  }
  const encodedHeaders = headers.map(([name, value]) => [encoder.encode(name), encoder.encode(value)]);

  let size = 1 + 2 + pathBytes.length + 2 + 4 + bodyBytes.length;
  for (const [name, value] of encodedHeaders) {
    size += 2 + name.length + 2 + value.length;
  }

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  out[at++] = code;
  view.setUint16(at, pathBytes.length, true);
  at += 2;
  out.set(pathBytes, at);
  at += pathBytes.length;
  view.setUint16(at, encodedHeaders.length, true);
  at += 2;
  for (const [name, value] of encodedHeaders) {
    view.setUint16(at, name.length, true);
    at += 2;
    out.set(name, at);
    at += name.length;
    view.setUint16(at, value.length, true);
    at += 2;
    out.set(value, at);
    at += value.length;
  }
  view.setUint32(at, bodyBytes.length, true);
  at += 4;
  out.set(bodyBytes, at);
  return out;
}

function callWasm(rt, requestBytes) {
  const e = rt.exports;
  const requestPtr = e.blood_alloc(requestBytes.length, 1) >>> 0;
  if (requestPtr === 0) throw new Error("blood_alloc failed for request");
  let outputPtr = 0;
  let outputCap = 0;
  try {
    let result = -1;
    for (let cap = INITIAL_OUTPUT; cap <= MAX_OUTPUT; cap *= 2) {
      outputCap = cap;
      outputPtr = e.blood_alloc(cap, 1) >>> 0;
      if (outputPtr === 0) throw new Error("blood_alloc failed for response");
      // Allocations may grow memory, so take the view after allocating both buffers.
      new Uint8Array(e.memory.buffer).set(requestBytes, requestPtr);
      result = e.cf_call(rt.handle, requestPtr, requestBytes.length, outputPtr, cap);
      if (result !== -1) break;
      e.blood_free(outputPtr, outputCap);
      outputPtr = 0;
      outputCap = 0;
    }
    if (result === -1) throw new Error("blood-rpc response exceeds MAX_OUTPUT");
    if (result < 0) throw new Error(`cf_call failed: ${result}`);

    const bytes = new Uint8Array(e.memory.buffer).slice(outputPtr, outputPtr + result);
    return parseResponse(bytes);
  } finally {
    try {
      if (outputPtr !== 0) e.blood_free(outputPtr, outputCap);
      e.blood_free(requestPtr, requestBytes.length);
    } catch {
      // The instance is discarded on a trap anyway.
    }
  }
}

// Response frame:
// u16 status | u16 header_count | (u16 name_len | name | u16 value_len | value)* | u32 body_len | body
function parseResponse(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const need = (count) => {
    if (at + count > bytes.length) throw new Error("truncated response frame");
  };
  need(2);
  const status = view.getUint16(at, true);
  at += 2;
  need(2);
  const headerCount = view.getUint16(at, true);
  at += 2;
  const headers = new Headers();
  for (let i = 0; i < headerCount; i++) {
    need(2);
    const nameLen = view.getUint16(at, true);
    at += 2;
    need(nameLen);
    const name = decoder.decode(bytes.subarray(at, at + nameLen));
    at += nameLen;
    need(2);
    const valueLen = view.getUint16(at, true);
    at += 2;
    need(valueLen);
    const value = decoder.decode(bytes.subarray(at, at + valueLen));
    at += valueLen;
    if (!DROP_RESPONSE_HEADERS.has(name.toLowerCase())) {
      headers.append(name, value);
    }
  }
  need(4);
  const bodyLen = view.getUint32(at, true);
  at += 4;
  need(bodyLen);
  const body = bytes.slice(at, at + bodyLen);
  return { status, headers, body };
}

export default {
  async fetch(request) {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_REQUEST_BODY) {
      return new Response("payload too large", { status: 413 });
    }
    let bodyBytes;
    try {
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > MAX_REQUEST_BODY) {
        return new Response("payload too large", { status: 413 });
      }
      bodyBytes = new Uint8Array(buffer);
    } catch {
      return new Response("bad request body", { status: 400 });
    }

    const requestBytes = frameRequest(request, bodyBytes);
    if (requestBytes === null) {
      return new Response("method not supported by the wasm bridge", { status: 400 });
    }

    try {
      const result = callWasm(getRuntime(), requestBytes);
      const noBody =
        request.method === "HEAD" ||
        result.status === 204 ||
        result.status === 205 ||
        result.status === 304;
      return new Response(noBody ? null : result.body, {
        status: result.status,
        headers: result.headers,
      });
    } catch (error) {
      // A Blood trap retires the wasm instance (and invalidates its boxed server handle), so
      // discard the runtime and let the next request create a fresh instance.
      runtime = null;
      console.error("blood-rpc wasm error", error);
      return new Response(JSON.stringify({ error: "internal error" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
  },
};
