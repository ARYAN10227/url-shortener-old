// Load test for the Redis version of Shortly (repo: url-shortener-old).
// Fixed-rate redirects over 1,000 links. Latency is measured from the time a
// request was due, so queueing is counted. Usage: node bench.mjs <rate/s> <seconds>
import http from "node:http";
import { execFileSync } from "node:child_process";
const RATE = Number(process.argv[2] ?? 500), SECS = Number(process.argv[3] ?? 30);
const BASE = process.env.BASE ?? "http://127.0.0.1:3900", LINKS = 1000;
const RP = process.env.REDIS_PORT ?? "6479";
const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });
const redis = (...a) => execFileSync("redis-cli", ["-p", RP, ...a]).toString();
const stat = (k) => Number(redis("info", "stats").match(new RegExp(k + ":(\\d+)"))[1]);
async function api(path, body, token) {
  const r = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  return r.json();
}
const email = `bench${Date.now()}@example.test`, password = "bench-only-pass";
await api("/api/auth/register", { email, password });
const { token } = await api("/api/auth/login", { email, password });
const codes = [];
for (let i = 0; i < LINKS; i++) codes.push((await api("/api/urls", { originalUrl: `https://example.com/${i}` }, token)).shortCode);
redis("flushall");
const get = (code) => new Promise((ok) => {
  const q = http.get(`${BASE}/${code}`, { agent }, (r) => { r.resume(); r.on("end", () => ok(r.statusCode)); });
  q.on("error", () => ok(0));
});
const h0 = stat("keyspace_hits"), m0 = stat("keyspace_misses");
const lat = [], bad = []; const total = RATE * SECS, start = performance.now() + 100; let sent = 0; const jobs = [];
await new Promise((done) => {
  const tick = () => {
    const now = performance.now();
    while (sent < total && start + (sent * 1000) / RATE <= now) {
      const due = start + (sent * 1000) / RATE; sent++;
      // Square of a uniform draw: some links are much more popular than others.
      const code = codes[Math.floor(Math.random() ** 2 * LINKS)];
      jobs.push(get(code).then((s) => { lat.push(performance.now() - due); if (s !== 302) bad.push(s); }));
    }
    if (sent >= total) return done();
    setTimeout(tick, 1);
  };
  tick();
});
await Promise.all(jobs);
const secs = (performance.now() - start) / 1000; lat.sort((a, b) => a - b);
const p = (q) => lat[Math.min(lat.length - 1, Math.floor(q * lat.length))].toFixed(1);
const hits = stat("keyspace_hits") - h0, misses = stat("keyspace_misses") - m0;
console.log(JSON.stringify({ target_rps: RATE, seconds: SECS, requests: total, achieved_rps: Math.round(total / secs), per_minute: Math.round(total / secs * 60), errors: bad.length, p50_ms: p(.5), p95_ms: p(.95), p99_ms: p(.99), max_ms: p(1), cache_hits: hits, cache_misses: misses, hit_rate: (hits / (hits + misses)).toFixed(4) }));
