import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { iconRefreshCommand, planDesktopShortcut, readShortcut, uniqueDesktops } from "../src/kisayol.js";

function placeOldShortcut(dir, target) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Veresiye.url"), "URL=http://127.0.0.1:8733/?acilis=1\r\n", "utf8");
  const script = `
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut('${path.join(dir, "Veresiye.lnk").replaceAll("'", "''")}')
$link.TargetPath = '${target.replaceAll("'", "''")}'
$link.IconLocation = '${path.join(dir, "eski.ico").replaceAll("'", "''")},0'
$link.Save()
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function names(dir) {
  return fs.readdirSync(dir).filter((name) => /^veresiye\.(lnk|url)$/i.test(name)).sort();
}

test("kurulum masaüstü kısayolunu yeniler, eskiyi siler ve ikinci kez çoğaltmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kisayol-"));
  const app = path.join(root, "Veresiye");
  const user = path.join(root, "Kullanici");
  const common = path.join(root, "Ortak");
  fs.mkdirSync(path.join(app, "assets"), { recursive: true });
  fs.writeFileSync(path.join(app, "Veresiye.exe"), "");
  fs.writeFileSync(path.join(app, "assets", "veresiye.ico"), "");
  placeOldShortcut(user, path.join(root, "eski-hedef.exe"));
  placeOldShortcut(common, path.join(root, "baska.exe"));

  const desktops = uniqueDesktops({ user, common, installer: common });
  assert.equal(desktops.length, 2);
  const plan = planDesktopShortcut({ appDir: app, desktops });
  assert.equal(plan.create.path, path.join(common, "Veresiye.lnk"));
  assert.equal(plan.create.target, path.join(app, "Veresiye.exe"));
  assert.equal(plan.create.icon, path.join(app, "assets", "veresiye.ico"));

  const run = () => spawnSync(process.execPath, [
    "--disable-warning=ExperimentalWarning",
    path.resolve("src", "kisayol.js"),
    "--uygula", app,
    "--kullanici", user,
    "--ortak", common,
    "--kurulum", common,
    "--onbellek", "yok",
  ], { encoding: "utf8" });
  const first = run();
  assert.equal(first.status, 0, first.stderr || first.stdout);
  assert.deepEqual(names(user), []);
  assert.deepEqual(names(common), ["Veresiye.lnk"]);
  const shortcut = readShortcut(plan.create.path);
  assert.equal(path.basename(shortcut.target).toLowerCase(), "veresiye.exe");
  assert.equal(fs.existsSync(shortcut.target), true);
  assert.equal(fs.existsSync(plan.create.target), true);
  assert.equal(fs.statSync(shortcut.target).ino, fs.statSync(plan.create.target).ino);
  assert.match(shortcut.icon.toLowerCase(), /veresiye\.ico,0$/);
  assert.equal(fs.existsSync(path.join(user, "Veresiye.url")), false);
  assert.equal(fs.existsSync(path.join(common, "Veresiye.url")), false);

  const second = run();
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.deepEqual(names(user), []);
  assert.deepEqual(names(common), ["Veresiye.lnk"]);
  const again = readShortcut(plan.create.path);
  assert.equal(path.basename(again.target).toLowerCase(), "veresiye.exe");
  assert.equal(fs.statSync(again.target).ino, fs.statSync(plan.create.target).ino);
  assert.match(again.icon.toLowerCase(), /veresiye\.ico,0$/);

  const refresh = iconRefreshCommand([plan.create.target, plan.create.icon, plan.create.path]);
  assert.match(refresh, /ie4uinit\.exe/);
  assert.match(refresh, /SystemParametersInfo/);
  assert.equal(/taskkill|Stop-Process/i.test(refresh), false);

  const script = fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8");
  assert.match(script, /src\\kisayol\.js --uygula/);
  assert.match(script, /\{userdesktop\}/);
  assert.match(script, /\{commondesktop\}/);
  assert.match(script, /\{autodesktop\}/);
  assert.match(script, /IconFilename: "\{app\}\\assets\\veresiye\.ico"/);
  assert.match(fs.readFileSync(path.resolve("kurulum", "paketle.ps1"), "utf8"), /win32icon/);
  assert.match(fs.readFileSync(path.resolve("masaustu", "VeresiyeMasaustu.cs"), "utf8"), /ExtractAssociatedIcon/);
  assert.equal(fs.readFileSync(path.resolve("src", "version.js"), "utf8").includes('APP_VERSION = "1.1.7"'), true);
});
