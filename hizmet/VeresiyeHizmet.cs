using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

class Config {
    public string ServiceName = "Veresiye";
    public string Node;
    public string Root;
    public string Data;
    public string Backup;
    public string Log;
    public int Port = 8733;
    public int RestartMs = 5000;

    public static Config Load(string path) {
        Config cfg = new Config();
        string[] lines = File.ReadAllLines(path, Encoding.UTF8);
        foreach (string raw in lines) {
            string line = raw.Trim();
            if (line.Length == 0 || line.StartsWith("#")) continue;
            int cut = line.IndexOf('=');
            if (cut <= 0) continue;
            string key = line.Substring(0, cut).Trim();
            string value = line.Substring(cut + 1).Trim();
            if (key == "serviceName") cfg.ServiceName = value;
            else if (key == "node") cfg.Node = value;
            else if (key == "root") cfg.Root = value;
            else if (key == "data") cfg.Data = value;
            else if (key == "backup") cfg.Backup = value;
            else if (key == "log") cfg.Log = value;
            else if (key == "port") cfg.Port = int.Parse(value);
            else if (key == "restartMs") cfg.RestartMs = int.Parse(value);
        }
        if (string.IsNullOrEmpty(cfg.Node) || string.IsNullOrEmpty(cfg.Root) || string.IsNullOrEmpty(cfg.Data)) {
            throw new InvalidOperationException("Hizmet ayarı eksik.");
        }
        return cfg;
    }
}

class Host {
    readonly Config cfg;
    readonly object gate = new object();
    readonly object logGate = new object();
    Process proc;
    volatile bool stopping;
    int failures;
    DateTime startedAt;

    public Host(Config cfg) {
        this.cfg = cfg;
    }

    public void Start() {
        stopping = false;
        Launch();
    }

    static void CopyEnv(ProcessStartInfo psi, string name) {
        string value = Environment.GetEnvironmentVariable(name);
        if (!string.IsNullOrEmpty(value)) psi.EnvironmentVariables[name] = value;
    }

    void Launch() {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = cfg.Node;
        psi.Arguments = "--disable-warning=ExperimentalWarning \"" + Path.Combine(cfg.Root, "src\\server.js") + "\"";
        psi.WorkingDirectory = cfg.Root;
        psi.UseShellExecute = false;
        psi.RedirectStandardInput = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.CreateNoWindow = true;
        psi.StandardOutputEncoding = new UTF8Encoding(false);
        psi.StandardErrorEncoding = new UTF8Encoding(false);
        psi.EnvironmentVariables["VERESIYE_DATA"] = cfg.Data;
        psi.EnvironmentVariables["VERESIYE_BACKUP"] = cfg.Backup;
        psi.EnvironmentVariables["VERESIYE_LOG"] = cfg.Log;
        psi.EnvironmentVariables["VERESIYE_PORT"] = cfg.Port.ToString();
        CopyEnv(psi, "ProgramFiles");
        CopyEnv(psi, "ProgramFiles(x86)");
        CopyEnv(psi, "ProgramData");
        CopyEnv(psi, "VERESIYE_LISANS_DIR");
        CopyEnv(psi, "VERESIYE_LISANS_ZORUNLU");
        Process started;
        try {
            started = Process.Start(psi);
        } catch (Exception ex) {
            WriteLog("Node baslamadi: " + ex.Message);
            return;
        }
        started.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { WriteLog(e.Data); };
        started.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { WriteLog(e.Data); };
        started.BeginOutputReadLine();
        started.BeginErrorReadLine();
        started.EnableRaisingEvents = true;
        started.Exited += delegate { ThreadPool.QueueUserWorkItem(delegate { OnExited(started); }); };
        lock (gate) {
            if (stopping) {
                try { started.Kill(); } catch { }
                return;
            }
            proc = started;
            startedAt = DateTime.UtcNow;
        }
    }

    void OnExited(Process exited) {
        int code = -1;
        try { code = exited.ExitCode; } catch { }
        WriteLog("node cikis " + code);
        if (stopping) return;
        if ((DateTime.UtcNow - startedAt).TotalSeconds > 10) failures = 0;
        failures += 1;
        if (failures > 5) {
            WriteLog("Sunucu ust uste kapandi.");
            return;
        }
        WriteLog("Sunucu yeniden baslatilacak.");
        Thread.Sleep(cfg.RestartMs);
        Launch();
    }

    public void Stop() {
        Process current;
        lock (gate) {
            stopping = true;
            current = proc;
        }
        if (current == null) return;
        try {
            if (!current.HasExited) {
                current.StandardInput.WriteLine("kapat");
                current.StandardInput.Flush();
                if (!current.WaitForExit(20000)) current.Kill();
            }
        } catch (Exception ex) {
            WriteLog("Kapanis: " + ex.Message);
        }
    }

    void WriteLog(string line) {
        if (string.IsNullOrEmpty(line)) return;
        try {
            Directory.CreateDirectory(cfg.Log);
            lock (logGate) {
                File.AppendAllText(
                    Path.Combine(cfg.Log, "veresiye-hizmet.log"),
                    DateTime.UtcNow.ToString("o") + " " + line + Environment.NewLine,
                    new UTF8Encoding(false)
                );
            }
        } catch { }
    }
}

class VeresiyeService : ServiceBase {
    readonly Host host;

    public VeresiyeService(Config cfg) {
        ServiceName = cfg.ServiceName;
        CanStop = true;
        AutoLog = true;
        host = new Host(cfg);
    }

    protected override void OnStart(string[] args) {
        host.Start();
    }

    protected override void OnStop() {
        host.Stop();
    }
}

class Program {
    static void Main(string[] args) {
        bool console = args.Length >= 2 && args[0] == "--konsol";
        string configPath = console ? args[1] : (args.Length >= 1 ? args[0] : null);
        if (string.IsNullOrEmpty(configPath)) {
            Console.Error.WriteLine("Ayar dosyasi gerekli.");
            Environment.Exit(2);
        }
        Config cfg = Config.Load(configPath);
        if (console) {
            Host host = new Host(cfg);
            host.Start();
            Console.Out.WriteLine("HAZIR");
            Console.Out.Flush();
            string line;
            while ((line = Console.ReadLine()) != null) {
                if (line.Trim() == "kapat") break;
            }
            host.Stop();
            return;
        }
        ServiceBase.Run(new VeresiyeService(cfg));
    }
}
