// Time for tests that goes by itself: once everything that runs waits for a time to come, it is that time. So ten minutes take a moment, and things
// happen in the same order on a slow computer as on a fast one.
//
// Hand `clock` and `sleep` to what is tested. WebCrypto works beside everything else, so what it hasn't finished is counted here, for the whole process.
let busy = 0;
for (const name of ["decrypt", "deriveBits", "digest", "encrypt", "importKey", "sign", "verify"]) {
  const does = crypto.subtle[name];
  crypto.subtle[name] = async (...said) => {
    busy++;
    try { return await does.apply(crypto.subtle, said); } finally { busy--; }
  };
}

async function quiet() {
  for (let n = 0; n < 6; n = busy ? 0 : n + 1) await new Promise((done) => { setImmediate(done); });
}

export class Time {
  constructor(now = Date.UTC(2026, 11, 29, 12)) {
    Object.assign(this, { now, waits: new Set(), going: null });
    this.clock = () => this.now;
    this.sleep = (ms, signal) => new Promise((done) => {
      if (signal?.aborted) return done();
      const wait = { at: this.now + Math.max(0, ms), over: () => { this.waits.delete(wait); signal?.removeEventListener("abort", wait.over); done(); } };
      this.waits.add(wait);
      signal?.addEventListener("abort", wait.over, { once: true });
      this.going ??= this.goes();
    });
  }

  async goes() {
    for (;;) {
      await quiet();
      if (!this.waits.size) break;
      const next = [...this.waits].reduce((one, other) => (other.at < one.at ? other : one));
      this.now = Math.max(this.now, next.at);
      next.over();
    }
    this.going = null;
  }
}
