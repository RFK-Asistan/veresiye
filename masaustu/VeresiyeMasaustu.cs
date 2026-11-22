using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class PencereOnu
{
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetForegroundWindow(System.IntPtr hWnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern System.IntPtr GetForegroundWindow();
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, System.IntPtr processId);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();

    public static void Getir(Form form)
    {
        if (form.WindowState == FormWindowState.Minimized) form.WindowState = FormWindowState.Normal;
        form.Show();
        form.TopMost = true;
        System.IntPtr onde = GetForegroundWindow();
        uint ondeIslem = GetWindowThreadProcessId(onde, System.IntPtr.Zero);
        uint bu = GetCurrentThreadId();
        bool baglandi = ondeIslem != 0 && ondeIslem != bu && AttachThreadInput(ondeIslem, bu, true);
        form.BringToFront();
        form.Activate();
        SetForegroundWindow(form.Handle);
        if (baglandi) AttachThreadInput(ondeIslem, bu, false);
    }
}

class LaunchOptions
{
    public string Root = "";
    public string Node = "";
    public string Data = "";
    public string Backup = "";
    public int Port = 8733;
    public int Discover = 8734;
    public string Session = "";

    public static LaunchOptions Parse(string[] args)
    {
        LaunchOptions options = new LaunchOptions();
        string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
        options.Root = exeDir;
        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            if (arg == "--kok" && i + 1 < args.Length) options.Root = args[++i];
            else if (arg == "--node" && i + 1 < args.Length) options.Node = args[++i];
            else if (arg == "--veri" && i + 1 < args.Length) options.Data = args[++i];
            else if (arg == "--yedek" && i + 1 < args.Length) options.Backup = args[++i];
            else if (arg == "--port" && i + 1 < args.Length) options.Port = int.Parse(args[++i]);
            else if (arg == "--kesif" && i + 1 < args.Length) options.Discover = int.Parse(args[++i]);
            else if (arg == "--oturum" && i + 1 < args.Length) options.Session = args[++i];
        }
        if (options.Port != 8733 && options.Discover == 8734) options.Discover = options.Port + 1;
        return options;
    }

    public string NodePath()
    {
        if (Node != "") return Node;
        string bundled = Path.Combine(Root, "runtime", "node.exe");
        if (File.Exists(bundled)) return bundled;
        return "";
    }
}

class OwnedServer
{
    readonly Process process;
    public readonly bool Started;
    public readonly bool Attached;

    OwnedServer(Process process, bool attached)
    {
        this.process = process;
        Started = process != null;
        Attached = attached;
    }

    public bool Ready
    {
        get { return Started || Attached; }
    }

    public static bool StatusReady(int port)
    {
        try
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/status");
            request.Proxy = new WebProxy();
            request.Timeout = 800;
            request.Method = "GET";
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                return (int)response.StatusCode == 200;
        }
        catch
        {
            return false;
        }
    }

    public static OwnedServer Start(LaunchOptions options, out string error)
    {
        error = "";
        // Windows hizmeti veya ba\u015fka a\u00e7\u0131k sunucu varsa ikinci sunucu a\u00e7ma; pencereyi ona ba\u011fla.
        if (StatusReady(options.Port)) return new OwnedServer(null, true);
        string node = options.NodePath();
        string server = Path.Combine(options.Root, "src", "server.js");
        if (node == "" || !File.Exists(node) || !File.Exists(server))
        {
            error = "Sunucu dosyas\u0131 bulunamad\u0131. Veresiye ekran\u0131 a\u00e7\u0131lmad\u0131.";
            return new OwnedServer(null, false);
        }
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = node;
        psi.Arguments = "--disable-warning=ExperimentalWarning \"" + server + "\"";
        psi.WorkingDirectory = options.Root;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardInput = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = new UTF8Encoding(false);
        psi.StandardErrorEncoding = new UTF8Encoding(false);
        if (options.Data != "") psi.EnvironmentVariables["VERESIYE_DATA"] = options.Data;
        if (options.Backup != "") psi.EnvironmentVariables["VERESIYE_BACKUP"] = options.Backup;
        psi.EnvironmentVariables["VERESIYE_PORT"] = options.Port.ToString();
        psi.EnvironmentVariables["VERESIYE_DISCOVER_PORT"] = options.Discover.ToString();
        Process started;
        try { started = Process.Start(psi); }
        catch (Exception ex)
        {
            error = "Sunucu a\u00e7\u0131lamad\u0131. " + ex.Message;
            return new OwnedServer(null, false);
        }
        started.OutputDataReceived += delegate { };
        started.ErrorDataReceived += delegate { };
        started.BeginOutputReadLine();
        started.BeginErrorReadLine();
        DateTime until = DateTime.UtcNow.AddSeconds(30);
        while (DateTime.UtcNow < until)
        {
            if (started.HasExited)
            {
                error = "Sunucu a\u00e7\u0131lamadan kapand\u0131. Veresiye ekran\u0131 a\u00e7\u0131lmad\u0131.";
                return new OwnedServer(null, false);
            }
            if (StatusReady(options.Port)) return new OwnedServer(started, false);
            Thread.Sleep(200);
        }
        try { started.Kill(); } catch { }
        error = "Sunucu haz\u0131r olmad\u0131. Veresiye ekran\u0131 a\u00e7\u0131lmad\u0131.";
        return new OwnedServer(null, false);
    }

    public void Stop()
    {
        // Hizmete ba\u011fl\u0131 a\u00e7\u0131ld\u0131ysa pencere kapan\u0131nca sunucuyu kapatma.
        if (Attached || process == null) return;
        try
        {
            if (!process.HasExited)
            {
                process.StandardInput.WriteLine("kapat");
                process.StandardInput.Flush();
                if (!process.WaitForExit(25000)) process.Kill();
            }
        }
        catch
        {
            try { if (!process.HasExited) process.Kill(); } catch { }
        }
    }
}

class MasaustuForm : Form
{
    readonly LaunchOptions options;
    readonly OwnedServer server;
    readonly Label splash = new Label();
    WebView2 web;
    bool closing;

    public MasaustuForm(LaunchOptions options, OwnedServer server)
    {
        this.options = options;
        this.server = server;
        Text = "Veresiye";
        Icon = IconFromExe();
        StartPosition = FormStartPosition.CenterScreen;
        Width = 1280;
        Height = 800;
        MinimumSize = new System.Drawing.Size(960, 640);
        splash.Dock = DockStyle.Fill;
        splash.TextAlign = System.Drawing.ContentAlignment.MiddleCenter;
        splash.Font = new System.Drawing.Font("Segoe UI", 18f);
        splash.Text = "Veresiye haz\u0131rlan\u0131yor";
        Controls.Add(splash);
        Load += delegate { BeginInvoke(new Action(OpenPage)); };
    }

    static System.Drawing.Icon IconFromExe()
    {
        try { return System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
        catch { return null; }
    }

    async void OpenPage()
    {
        try
        {
            web = new WebView2();
            web.Dock = DockStyle.Fill;
            Controls.Add(web);
            string folder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Veresiye",
                "WebView2"
            );
            Directory.CreateDirectory(folder);
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, folder);
            await web.EnsureCoreWebView2Async(env);
            web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            web.CoreWebView2.DocumentTitleChanged += delegate { Text = "Veresiye"; };
            web.CoreWebView2.WebMessageReceived += delegate(object sender, CoreWebView2WebMessageReceivedEventArgs args)
            {
                string mesaj = "";
                try { mesaj = args.TryGetWebMessageAsString(); } catch { return; }
                if (mesaj == "alarm-ac") PencereOnu.Getir(this);
                else if (mesaj == "alarm-kapat") TopMost = false;
            };
            web.Source = new Uri("http://127.0.0.1:" + options.Port + "/?acilis=1");
            splash.Visible = false;
        }
        catch (Exception ex)
        {
            splash.Text = "Veresiye penceresi a\u00e7\u0131lamad\u0131.\n" + ex.Message;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (closing)
        {
            base.OnFormClosing(e);
            return;
        }
        e.Cancel = true;
        closing = true;
        Text = "Veresiye kapan\u0131yor";
        ThreadPool.QueueUserWorkItem(delegate
        {
            server.Stop();
            try { BeginInvoke(new Action(Close)); } catch { }
        });
    }
}

class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        LaunchOptions options = LaunchOptions.Parse(args);
        string suffix = "";
        foreach (char ch in options.Session)
        {
            if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) suffix += ch;
        }
        if (suffix != "") suffix = "-" + suffix;
        bool created;
        using (Mutex mutex = new Mutex(true, @"Local\VeresiyeAnaMakine" + suffix, out created))
        using (EventWaitHandle show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\VeresiyeAnaMakineGoster" + suffix))
        {
            if (!created)
            {
                show.Set();
                return;
            }
            string error;
            OwnedServer server = OwnedServer.Start(options, out error);
            if (!server.Ready)
            {
                MessageBox.Show(error, "Veresiye", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            MasaustuForm form = new MasaustuForm(options, server);
            Thread waiter = new Thread(new ThreadStart(delegate
            {
                while (show.WaitOne())
                {
                    try
                    {
                        form.BeginInvoke(new Action(delegate
                        {
                            if (form.WindowState == FormWindowState.Minimized) form.WindowState = FormWindowState.Normal;
                            form.Show();
                            form.Activate();
                        }));
                    }
                    catch { return; }
                }
            }));
            waiter.IsBackground = true;
            waiter.Start();
            Application.Run(form);
        }
    }
}
