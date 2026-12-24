// Runs engine.wasm. `module` is the compiled WebAssembly.Module, `weights` an ArrayBuffer from export.py.
export function load(module, weights) {
  let x;
  const quiet = () => 0;
  const imports = {};
  for (const { module: m, name, kind } of WebAssembly.Module.imports(module)) if (kind === 'function') (imports[m] ||= {})[name] = quiet;
  // Nothing prints or reads files; say every byte was written so that nobody retries, and stop on exit.
  if (imports.wasi_snapshot_preview1) {
    imports.wasi_snapshot_preview1.fd_write = (fd, iov, n, done) => {
      const v = new DataView(x.memory.buffer); let t = 0, s = '';
      for (let i = 0; i < n; i++) { const p = v.getUint32(iov + 8 * i, true), l = v.getUint32(iov + 8 * i + 4, true); s += new TextDecoder().decode(new Uint8Array(x.memory.buffer, p, l)); t += l; }
      v.setUint32(done, t, true); if (s.trim()) console.log('coach engine:', s.trim()); return 0;
    };
    imports.wasi_snapshot_preview1.proc_exit = (c) => { throw new Error('coach engine stopped: ' + c); };
  }
  x = new WebAssembly.Instance(module, imports).exports;
  x._initialize();
  const p = x.mem(weights.byteLength);
  new Uint8Array(x.memory.buffer).set(new Uint8Array(weights), p);
  const ok = x.loadNet(p); x.release(p);
  if (!ok) throw new Error('coach engine: bad network file');
  return x;
}
export const read = (x, n) => new Float32Array(x.memory.buffer, x.out(), n);
