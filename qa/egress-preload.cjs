// qa/egress-preload.cjs: log every outbound network attempt of a Node process.
//
// Usage: EGRESS_LOG=/tmp/egress.log node -r ./qa/egress-preload.cjs <script> ...
//
// Patches net/tls connects and dns.lookup so any attempt to reach a non-loopback
// host is appended to EGRESS_LOG as one JSON line. It records attempts only and
// does not block them. Used to verify D-1/D-2: a default install of CodeAtlas
// makes no outbound connection at all.
'use strict';
const fs = require('fs');
const net = require('net');
const tls = require('tls');
const dns = require('dns');

const LOG = process.env.EGRESS_LOG;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '']);
function record(kind, host, port) {
    if (!LOG || host == null || LOOPBACK.has(String(host))) return;
    try { fs.appendFileSync(LOG, JSON.stringify({ kind, host: String(host), port, t: Date.now() }) + '\n'); } catch { /* ignore */ }
}
function hostOf(args) {
    // net.connect() passes ONE normalized array ([options, cb]) to Socket#connect.
    const a = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (a && typeof a === 'object') return [a.host ?? a.hostname, a.port];
    if (typeof a === 'number') return [args[1], a];
    return [undefined, undefined];
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
    const [h, p] = hostOf(args);
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (!(first && typeof first === 'object' && first.path)) record('net', h, p);
    return origConnect.apply(this, args);
};
const origTls = tls.connect;
tls.connect = function (...args) {
    const [h, p] = hostOf(args);
    record('tls', h, p);
    return origTls.apply(this, args);
};
const origLookup = dns.lookup;
dns.lookup = function (hostname, ...rest) {
    record('dns', hostname, undefined);
    return origLookup.call(this, hostname, ...rest);
};
