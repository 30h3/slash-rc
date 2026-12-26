// Sums only: how many, how much, how long. No label ever names a room, a key, an invite or an address.
import { monitorEventLoopDelay } from "node:perf_hooks";

const SIZES = [1e4, 1e5, 1e6, 1e7, 1e8];

export class Metrics {
  constructor() {
    this.counts = new Map(); // name{labels} -> number
    this.gauges = new Map(); // name -> () => number
    this.sizes = { buckets: SIZES.map(() => 0), sum: 0, count: 0 };
    this.lag = monitorEventLoopDelay({ resolution: 20 });
    this.lag.enable();
  }
  add(name, n = 1, label = "") {
    const key = `slash_rc_relay_${name}${label ? `{${label}}` : ""}`;
    this.counts.set(key, (this.counts.get(key) || 0) + n);
  }
  gauge(name, read) {
    this.gauges.set(`slash_rc_relay_${name}`, read);
  }
  // How much one phone's connection carried in all, for sizing.
  pipeEnded(bytes) {
    SIZES.forEach((max, i) => { if (bytes <= max) this.sizes.buckets[i]++; });
    this.sizes.sum += bytes;
    this.sizes.count++;
  }
  get(name) {
    return this.counts.get(`slash_rc_relay_${name}`) || 0;
  }
  text() {
    const m = process.memoryUsage(), cpu = process.cpuUsage();
    const lines = [...this.counts].map(([k, v]) => `${k} ${v}`);
    for (const [k, read] of this.gauges) lines.push(`${k} ${read()}`);
    SIZES.forEach((max, i) => lines.push(`slash_rc_relay_pipe_bytes_bucket{le="${max}"} ${this.sizes.buckets[i]}`));
    lines.push(
      `slash_rc_relay_pipe_bytes_bucket{le="+Inf"} ${this.sizes.count}`, `slash_rc_relay_pipe_bytes_sum ${this.sizes.sum}`, `slash_rc_relay_pipe_bytes_count ${this.sizes.count}`,
      `slash_rc_relay_memory_bytes{kind="rss"} ${m.rss}`, `slash_rc_relay_memory_bytes{kind="heap"} ${m.heapUsed}`, `slash_rc_relay_memory_bytes{kind="external"} ${m.external}`,
      `slash_rc_relay_cpu_seconds_total ${((cpu.user + cpu.system) / 1e6).toFixed(3)}`, `slash_rc_relay_loop_delay_p99_ms ${(this.lag.percentile(99) / 1e6).toFixed(1)}`,
    );
    return `${lines.join("\n")}\n`;
  }
  close() {
    this.lag.disable();
  }
}
