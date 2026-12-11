// Preloaded into every OpenClaw process (NODE_OPTIONS=--import) by `st`.
//
// Some routers / DNS filters (OpenWrt, OpenClash, AdGuard Home "null IP", IPv6-disabled setups) answer AAAA
// queries with the *unspecified* address `::` (or A with `0.0.0.0`) instead of an empty answer. Node then
// returns e.g. [{74.125.x.x, 4}, {'::', 6}] and OpenClaw's SSRF guard rejects the whole host as
// "resolves to private/internal/special-use IP address" — breaking Google sign-in and API calls.
//
// This shim only drops unspecified addresses when at least one real address remains, so a host that
// genuinely resolves to nothing but `::`/`0.0.0.0` still fails closed exactly as before.
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

const UNSPECIFIED = new Set(['::', '0.0.0.0', '0:0:0:0:0:0:0:0', '::0']);
const isUnspecified = a => UNSPECIFIED.has(String(a?.address ?? a).toLowerCase());

function filterAll(list) {
  if (!Array.isArray(list)) return list;
  const kept = list.filter(e => !isUnspecified(e));
  return kept.length > 0 ? kept : list;
}

const origLookup = dns.lookup;
function lookup(hostname, options, callback) {
  const cb = typeof options === 'function' ? options : callback;
  const opts = typeof options === 'function' || options === undefined ? {} : options;
  if (typeof cb !== 'function') return origLookup.call(dns, hostname, options, callback);
  const norm = typeof opts === 'number' ? { family: opts } : opts;
  if (norm.all) {
    return origLookup.call(dns, hostname, norm, (err, addrs) => cb(err, err ? addrs : filterAll(addrs)));
  }
  // Single-address mode: resolve all, then pick the first usable one (same order rules as Node).
  return origLookup.call(dns, hostname, { ...norm, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = filterAll(addrs);
    const first = list[0];
    if (!first) return cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname }));
    cb(null, first.address, first.family);
  });
}
dns.lookup = lookup;

const origPromiseLookup = dns.promises.lookup;
dns.promises.lookup = async function (hostname, options) {
  const norm = typeof options === 'number' ? { family: options } : options || {};
  if (norm.all) return filterAll(await origPromiseLookup.call(dns.promises, hostname, norm));
  const list = filterAll(await origPromiseLookup.call(dns.promises, hostname, { ...norm, all: true }));
  if (!list[0]) {
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname });
  }
  return list[0];
};

// Propagate to `import { lookup } from 'node:dns'` bindings.
syncBuiltinESMExports();
