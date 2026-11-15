export async function shutdownDatabase({
  isBackupRunning,
  backupDone,
  timeoutMs = 20000,
  log = () => {},
  checkpoint,
  closeDb,
  releaseLock,
}) {
  if (isBackupRunning()) {
    log("Yedek bitene kadar kapanış bekliyor.");
    await Promise.race([
      backupDone,
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
    if (isBackupRunning()) log("Yedek kapanışta bitmedi. Önceki yedek yerinde kaldı.");
  }
  checkpoint();
  closeDb();
  releaseLock();
}
