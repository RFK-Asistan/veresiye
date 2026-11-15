import crypto from "node:crypto";
import dgram from "node:dgram";
import os from "node:os";
import { APP_VERSION } from "./version.js";

export const DISCOVER_PORT = 8734;
export const NOT_FOUND = "Ana bilgisayar bulunamadı. IP adresini yazabilirsiniz.";
export const CHOOSE = "Birden fazla Veresiye bulundu. Kullanılacak bilgisayarı seçin.";

export function versionWarning(terminalVersion, serverVersion) {
  const left = String(terminalVersion || "").split(".")[0];
  const right = String(serverVersion || "").split(".")[0];
  if (!left || !right || left === right) return "";
  return `Sunucu sürümü bu terminal ile uyumsuz. Terminal ${terminalVersion}, sunucu ${serverVersion}.`;
}

export function readProbe(text) {
  const match = /^VERESIYE1 ([A-Za-z0-9]{8,40})$/.exec(String(text || "").trim());
  return match ? match[1] : "";
}

export function selectionState(servers) {
  if (!servers.length) return { action: "missing", servers, message: NOT_FOUND };
  if (servers.length > 1) return { action: "choose", servers, message: CHOOSE };
  const warning = servers[0].warning || "";
  return { action: warning ? "warn" : "open", servers, message: warning };
}

function hostForUrl(address) {
  const value = String(address || "").replace(/^::ffff:/, "");
  return value.includes(":") ? `[${value}]` : value;
}

function sameServer(servers) {
  const byId = new Map();
  for (const server of servers) {
    const current = byId.get(server.id);
    const loopback = server.address === "127.0.0.1" || server.address === "::1";
    if (!current) byId.set(server.id, server);
    else if ((current.address === "127.0.0.1" || current.address === "::1") && !loopback) byId.set(server.id, server);
  }
  return [...byId.values()];
}

function accept(body, address, nonce, terminalVersion) {
  if (!body || body.name !== "Veresiye" || body.nonce !== nonce) return null;
  if (!/^[a-f0-9]{32}$/.test(body.id || "")) return null;
  const port = Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    host: String(body.host || ""),
    address: String(address).replace(/^::ffff:/, ""),
    port,
    id: body.id,
    version: String(body.version || ""),
    warning: versionWarning(terminalVersion, body.version),
  };
}

async function readIdentity(address, port, nonce) {
  const response = await fetch(`http://${hostForUrl(address)}:${port}/api/discover?n=${encodeURIComponent(nonce)}`, {
    signal: AbortSignal.timeout(800),
  });
  if (!response.ok) return null;
  return response.json();
}

export function startAnnouncer({ httpPort, discoverPort, identity, version, host }) {
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  socket.on("message", (message, remote) => {
    const nonce = readProbe(message.toString("utf8"));
    if (!nonce) return;
    let id = "";
    try {
      id = identity();
    } catch {
      return;
    }
    const payload = Buffer.from(JSON.stringify({
      name: "Veresiye",
      nonce,
      id,
      port: httpPort,
      version,
      host,
    }));
    socket.send(payload, remote.port, remote.address);
  });
  const ready = new Promise((resolve, reject) => {
    let settled = false;
    socket.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
    socket.bind(discoverPort, "0.0.0.0", () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
  });
  return {
    ready,
    close() {
      try { socket.close(); } catch { /* kapalı */ }
    },
  };
}

function ipv4Parts(value) {
  const parts = String(value || "").split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => Number(part));
  if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return numbers;
}

export function directedBroadcast(address, netmask) {
  const ip = ipv4Parts(address);
  const mask = ipv4Parts(netmask);
  if (!ip || !mask) return "";
  const parts = ip.map((part, index) => (part | (~mask[index] & 255)) >>> 0);
  const directed = parts.join(".");
  return directed === address ? "" : directed;
}

export function broadcastTargets(interfaces = os.networkInterfaces()) {
  const targets = new Set(["255.255.255.255", "127.0.0.1"]);
  for (const entries of Object.values(interfaces || {})) {
    for (const entry of entries || []) {
      const family = entry.family;
      if (family !== "IPv4" && family !== 4) continue;
      const directed = directedBroadcast(entry.address, entry.netmask);
      if (directed) targets.add(directed);
    }
  }
  return [...targets];
}

export async function findServers({ discoverPort = DISCOVER_PORT, timeoutMs = 1500, terminalVersion = APP_VERSION } = {}) {
  const nonce = crypto.randomBytes(8).toString("hex");
  const probe = Buffer.from(`VERESIYE1 ${nonce}`);
  const socket = dgram.createSocket("udp4");
  const replies = [];
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, timeoutMs);
      socket.on("message", (message, remote) => replies.push({ raw: message.toString("utf8"), address: remote.address }));
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.bind(0, () => {
        try { socket.setBroadcast(true); } catch { /* yayın kapalı */ }
        for (const target of broadcastTargets()) {
          socket.send(probe, discoverPort, target, () => {});
        }
      });
    });
  } finally {
    try { socket.close(); } catch { /* kapalı */ }
  }
  const seen = new Set();
  const servers = [];
  for (const reply of replies) {
    let announced;
    try { announced = JSON.parse(reply.raw); } catch { continue; }
    const key = `${reply.address}:${announced.port}:${announced.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (announced.name !== "Veresiye" || announced.nonce !== nonce) continue;
    const port = Number(announced.port);
    if (!Number.isInteger(port)) continue;
    let body;
    try {
      body = await readIdentity(reply.address, port, nonce);
    } catch {
      body = null;
    }
    if (!body || body.id !== announced.id || body.version !== announced.version || Number(body.port) !== port) continue;
    const server = accept(body, reply.address, nonce, terminalVersion);
    if (server) servers.push(server);
  }
  const unique = sameServer(servers);
  return { ...selectionState(unique), servers: unique };
}

export async function findManual({ address, port, terminalVersion = APP_VERSION }) {
  const nonce = crypto.randomBytes(8).toString("hex");
  let body;
  try {
    body = await readIdentity(address, Number(port), nonce);
  } catch {
    body = null;
  }
  const server = body ? accept(body, address, nonce, terminalVersion) : null;
  if (!server || server.port !== Number(port)) {
    const error = new Error(NOT_FOUND);
    error.code = "NOT_FOUND";
    throw error;
  }
  return { ...selectionState([server]), servers: [server] };
}
