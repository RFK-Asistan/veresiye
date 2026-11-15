import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const file = path.join(os.tmpdir(), "veresiye-setup-kilit");

export async function acquireSetupLock() {
  for (;;) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeFileSync(fd, String(process.pid));
      return () => {
        fs.closeSync(fd);
        fs.rmSync(file, { force: true });
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const age = Date.now() - fs.statSync(file).mtimeMs;
        if (age > 600000) fs.rmSync(file, { force: true });
      } catch { /* kilit yeni veya silindi */ }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
