import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const PORT = 8913;

function compile(dir) {
  const csc = path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const root = path.resolve(".");
  const lib = path.join(root, "masaustu", "lib");
  const exe = path.join(dir, "Veresiye.exe");
  const result = spawnSync(csc, [
    "/nologo",
    "/target:winexe",
    "/optimize+",
    `/win32icon:${path.join(root, "assets", "veresiye.ico")}`,
    `/win32manifest:${path.join(root, "hizmet", "asInvoker.manifest")}`,
    "/r:System.Windows.Forms.dll",
    "/r:System.Drawing.dll",
    `/r:${path.join(lib, "Microsoft.Web.WebView2.Core.dll")}`,
    `/r:${path.join(lib, "Microsoft.Web.WebView2.WinForms.dll")}`,
    `/out:${exe}`,
    path.join(root, "masaustu", "VeresiyeMasaustu.cs"),
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  for (const name of ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll"]) {
    fs.copyFileSync(path.join(lib, name), path.join(dir, name));
  }
  return exe;
}

function launch(exe, root, dataFile, backupDir) {
  return spawn(exe, [
    "--kok", root,
    "--node", process.execPath,
    "--veri", dataFile,
    "--yedek", backupDir,
    "--port", String(PORT),
    "--kesif", String(PORT + 1),
    "--oturum", "deneme",
  ], { cwd: root, stdio: "ignore" });
}

async function waitStatus() {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/api/status`);
      if (response.status === 200) return response.json();
    } catch { /* aciliyor */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("masaüstü sunucusu açılmadı");
}

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: PORT, timeout: 400 });
    const finish = (open) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function closeWindow(pid) {
  spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).CloseMainWindow() | Out-Null`,
  ], { encoding: "utf8" });
}

function windowTitle(pid) {
  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowTitle`,
  ], { encoding: "utf8" });
  return String(result.stdout || "").trim();
}

test("masaüstü programı sunucuyu açar, ikinci kopyayı reddeder ve kapanınca portu bırakır", async () => {
  assert.equal(await portOpen(), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-masaustu-"));
  const dataFile = path.join(dir, "veresiye.db");
  const backupDir = path.join(dir, "Yedekler");
  const exe = compile(dir);
  const child = launch(exe, path.resolve("."), dataFile, backupDir);
  let second = null;
  try {
    const status = await waitStatus();
    assert.equal(status.appVersion.length > 0, true);
    const title = windowTitle(child.pid);
    assert.equal(title, "Veresiye");
    second = launch(exe, path.resolve("."), dataFile, backupDir);
    const secondExit = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("bekliyor"), 8000);
      second.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    assert.equal(secondExit, 0);
    assert.equal(await portOpen(), true);
    closeWindow(child.pid);
    const exit = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("bekliyor"), 30000);
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    assert.equal(exit, 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await portOpen(), false);
  } finally {
    if (second && second.exitCode === null) second.kill();
    if (child.exitCode === null) child.kill();
  }
});
