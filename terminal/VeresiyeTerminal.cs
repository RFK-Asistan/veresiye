using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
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

class Found
{
    public string Host = "";
    public string Address = "";
    public string Id = "";
    public int Port;
    public string Version = "";
    public string Warning = "";
}

class Options
{
    public bool Bul;
    public string Adres = "";
    public int Port = 8733;
    public int KesifPort = 8734;
    public string Surum = "";
    public string Cikti = "";

    public static Options Parse(string[] args)
    {
        Options options = new Options();
        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            if (arg == "--bul") options.Bul = true;
            else if (arg == "--adres" && i + 1 < args.Length) options.Adres = args[++i];
            else if (arg == "--port" && i + 1 < args.Length) options.Port = int.Parse(args[++i]);
            else if (arg == "--kesif-port" && i + 1 < args.Length) options.KesifPort = int.Parse(args[++i]);
            else if (arg == "--surum" && i + 1 < args.Length) options.Surum = args[++i];
            else if (arg == "--cikti" && i + 1 < args.Length) options.Cikti = args[++i];
        }
        return options;
    }

    public static string MakineParmagi()
    {
        try
        {
            object ham = Microsoft.Win32.Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography", "MachineGuid", "");
            string guid = ham == null ? "" : ham.ToString().Trim().ToLowerInvariant();
            if (guid.Length < 8) return "";
            using (SHA256 sha = SHA256.Create())
            {
                byte[] ozet = sha.ComputeHash(Encoding.UTF8.GetBytes(guid));
                StringBuilder yaz = new StringBuilder(64);
                foreach (byte bayt in ozet) yaz.Append(bayt.ToString("x2"));
                return yaz.ToString();
            }
        }
        catch
        {
            return "";
        }
    }
}

class Result
{
    public int Code;
    public string Json = "";
    public string Action = "";
    public string Message = "";
    public List<Found> Servers = new List<Found>();
}

class Finder
{
    const string NotFound = "Ana bilgisayar bulunamad\u0131. IP adresini yazabilirsiniz.";
    const string Choose = "Birden fazla Veresiye bulundu. Kullan\u0131lacak bilgisayar\u0131 se\u00e7in.";

    public static Result Run(Options options)
    {
        string version = TerminalVersion(options);
        string nonce = Guid.NewGuid().ToString("N").Substring(0, 16);
        List<Found> servers = options.Adres != "" ? Manual(options, nonce, version) : Scan(options, nonce, version);
        Result result = new Result();
        result.Servers = servers;
        if (servers.Count == 0)
        {
            result.Action = "missing";
            result.Message = NotFound;
            result.Code = 2;
        }
        else if (servers.Count > 1)
        {
            result.Action = "choose";
            result.Message = Choose;
            result.Code = 0;
        }
        else if (servers[0].Warning != "")
        {
            result.Action = "warn";
            result.Message = servers[0].Warning;
            result.Code = 3;
        }
        else
        {
            result.Action = "open";
            result.Message = "";
            result.Code = 0;
        }
        result.Json = ToJson(result);
        if (options.Cikti != "") File.WriteAllText(options.Cikti, result.Json);
        return result;
    }

    public static string TerminalVersion(Options options)
    {
        if (options.Surum != "") return options.Surum;
        string dir = Path.GetDirectoryName(Application.ExecutablePath);
        DirectoryInfo parent = Directory.GetParent(dir);
        string file = parent == null ? "" : Path.Combine(parent.FullName, "surum.txt");
        if (file != "" && File.Exists(file)) return File.ReadAllText(file).Trim();
        return "1.1.8";
    }

    static List<Found> Manual(Options options, string nonce, string version)
    {
        List<Found> servers = new List<Found>();
        string body;
        try { body = HttpGet("http://" + options.Adres + ":" + options.Port + "/api/discover?n=" + Uri.EscapeDataString(nonce)); }
        catch { return servers; }
        Found found = Confirm(options.Adres, body, nonce, version);
        if (found != null && found.Port == options.Port) servers.Add(found);
        return servers;
    }

    static List<Found> Scan(Options options, string nonce, string version)
    {
        List<Found> servers = new List<Found>();
        List<string> seen = new List<string>();
        using (UdpClient client = new UdpClient())
        {
            client.EnableBroadcast = true;
            client.Client.Bind(new IPEndPoint(IPAddress.Any, 0));
            client.Client.ReceiveTimeout = 250;
            byte[] probe = Encoding.UTF8.GetBytes("VERESIYE1 " + nonce);
            foreach (string target in BroadcastTargets())
            {
                try { client.Send(probe, probe.Length, new IPEndPoint(IPAddress.Parse(target), options.KesifPort)); }
                catch (SocketException) { }
            }
            DateTime until = DateTime.UtcNow.AddMilliseconds(1500);
            while (DateTime.UtcNow < until)
            {
                try
                {
                    IPEndPoint remote = new IPEndPoint(IPAddress.Any, 0);
                    byte[] data = client.Receive(ref remote);
                    string address = remote.Address.ToString();
                    if (address.StartsWith("::ffff:")) address = address.Substring(7);
                    Found found = Confirm(address, Encoding.UTF8.GetString(data), nonce, version);
                    if (found == null) continue;
                    if (seen.Contains(found.Id))
                    {
                        Found current = servers.Find(delegate(Found item) { return item.Id == found.Id; });
                        if (current != null && current.Address == "127.0.0.1" && found.Address != "127.0.0.1")
                        {
                            servers.Remove(current);
                            servers.Add(found);
                        }
                        continue;
                    }
                    seen.Add(found.Id);
                    servers.Add(found);
                }
                catch (SocketException error)
                {
                    if (error.SocketErrorCode == SocketError.TimedOut || error.SocketErrorCode == SocketError.ConnectionReset) continue;
                    break;
                }
            }
        }
        return servers;
    }

    static Found Confirm(string address, string announced, string nonce, string version)
    {
        if (TextField(announced, "name") != "Veresiye") return null;
        if (TextField(announced, "nonce") != nonce) return null;
        string id = TextField(announced, "id");
        if (!Regex.IsMatch(id, "^[a-f0-9]{32}$")) return null;
        int port;
        if (!int.TryParse(NumberField(announced, "port"), out port)) return null;
        string serverVersion = TextField(announced, "version");
        string body;
        try { body = HttpGet("http://" + address + ":" + port + "/api/discover?n=" + Uri.EscapeDataString(nonce)); }
        catch { return null; }
        if (TextField(body, "name") != "Veresiye") return null;
        if (TextField(body, "nonce") != nonce) return null;
        if (TextField(body, "id") != id) return null;
        if (NumberField(body, "port") != port.ToString()) return null;
        if (TextField(body, "version") != serverVersion) return null;
        Found found = new Found();
        found.Host = TextField(body, "host");
        found.Address = address;
        found.Id = id;
        found.Port = port;
        found.Version = serverVersion;
        found.Warning = Major(version) != "" && Major(version) != Major(serverVersion)
            ? "Sunucu s\u00fcr\u00fcm\u00fc bu terminal ile uyumsuz. Terminal " + version + ", sunucu " + serverVersion + "."
            : "";
        return found;
    }

    static string HttpGet(string url)
    {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = new WebProxy();
        request.Timeout = 1200;
        request.Method = "GET";
        using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream()))
            return reader.ReadToEnd();
    }

    static string TextField(string json, string key)
    {
        Match match = Regex.Match(json ?? "", "\"" + key + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"");
        return match.Success ? match.Groups[1].Value : "";
    }

    static string NumberField(string json, string key)
    {
        Match match = Regex.Match(json ?? "", "\"" + key + "\"\\s*:\\s*\"?(\\d+)\"?");
        return match.Success ? match.Groups[1].Value : "";
    }

    static List<string> BroadcastTargets()
    {
        List<string> targets = new List<string>();
        targets.Add("255.255.255.255");
        targets.Add("127.0.0.1");
        foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up) continue;
            UnicastIPAddressInformationCollection addresses;
            try { addresses = nic.GetIPProperties().UnicastAddresses; }
            catch { continue; }
            foreach (UnicastIPAddressInformation info in addresses)
            {
                if (info.Address.AddressFamily != AddressFamily.InterNetwork || info.IPv4Mask == null) continue;
                byte[] ip = info.Address.GetAddressBytes();
                byte[] mask = info.IPv4Mask.GetAddressBytes();
                if (ip.Length != 4 || mask.Length != 4) continue;
                byte[] directed = new byte[4];
                bool same = true;
                for (int i = 0; i < 4; i++)
                {
                    directed[i] = (byte)(ip[i] | (mask[i] ^ 255));
                    if (directed[i] != ip[i]) same = false;
                }
                string value = new IPAddress(directed).ToString();
                if (!same && !targets.Contains(value)) targets.Add(value);
            }
        }
        return targets;
    }

    static string Major(string version)
    {
        int dot = version.IndexOf('.');
        return dot < 0 ? version : version.Substring(0, dot);
    }

    static string JsonEscape(string value)
    {
        return (value ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    static string ToJson(Result result)
    {
        StringBuilder builder = new StringBuilder();
        builder.Append("{\"action\":\"").Append(result.Action).Append("\",\"message\":\"").Append(JsonEscape(result.Message)).Append("\",\"servers\":[");
        for (int i = 0; i < result.Servers.Count; i++)
        {
            if (i > 0) builder.Append(',');
            Found item = result.Servers[i];
            builder.Append("{\"host\":\"").Append(JsonEscape(item.Host));
            builder.Append("\",\"address\":\"").Append(JsonEscape(item.Address));
            builder.Append("\",\"port\":").Append(item.Port);
            builder.Append(",\"version\":\"").Append(JsonEscape(item.Version));
            builder.Append("\",\"warning\":\"").Append(JsonEscape(item.Warning)).Append("\"}");
        }
        builder.Append("]}");
        return builder.ToString();
    }

    public static void Open(Found found)
    {
        Process.Start("http://" + found.Address + ":" + found.Port + "/?acilis=1&tp=" + Uri.EscapeDataString(Options.MakineParmagi()));
    }

    public static int Kiyas(string left, string right)
    {
        string[] a = (left ?? "0").Split('.');
        string[] b = (right ?? "0").Split('.');
        int length = Math.Max(a.Length, b.Length);
        for (int i = 0; i < length; i++)
        {
            int first = i < a.Length ? Sayi(a[i]) : 0;
            int second = i < b.Length ? Sayi(b[i]) : 0;
            if (first != second) return first > second ? 1 : -1;
        }
        return 0;
    }

    static int Sayi(string value)
    {
        int number;
        return int.TryParse(value, out number) ? number : 0;
    }

    public static string Guncelle(Found found, string yerel)
    {
        if (found == null || Kiyas(found.Version, yerel) <= 0) return "";
        string kok = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Veresiye", "Guncelleme");
        Directory.CreateDirectory(kok);
        string bilgi;
        try { bilgi = HttpGet("http://" + found.Address + ":" + found.Port + "/api/guncelleme"); }
        catch { return ""; }
        if (TextField(bilgi, "hazir") != "true" && !bilgi.Contains("\"hazir\":true")) return "";
        string surum = TextField(bilgi, "surum");
        string ozet = TextField(bilgi, "sha256").ToLowerInvariant();
        if (Kiyas(surum, yerel) <= 0 || ozet.Length != 64) return "";
        string zip = Path.Combine(kok, "paket.zip");
        try
        {
            using (WebClient client = new WebClient())
            {
                client.Proxy = new WebProxy();
                client.DownloadFile("http://" + found.Address + ":" + found.Port + "/api/guncelleme/paket", zip);
            }
            using (FileStream stream = File.OpenRead(zip))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(stream);
                string hex = BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
                if (hex != ozet)
                {
                    File.Delete(zip);
                    return "";
                }
            }
            string stage = Path.Combine(kok, "cikan");
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            ZipFile.ExtractToDirectory(zip, stage);
            string app = Directory.GetParent(Path.GetDirectoryName(Application.ExecutablePath)).FullName;
            string cmd = Path.Combine(kok, "uygula.cmd");
            string gunluk = Path.Combine(kok, "terminal.log");
            File.WriteAllText(cmd, "@echo off\r\nping -n 3 127.0.0.1 >nul\r\ncopy /Y \"" + Path.Combine(stage, "surum.txt") + "\" \"" + Path.Combine(app, "surum.txt") + "\" >> \"" + gunluk + "\" 2>&1\r\nxcopy /E /Y /I \"" + Path.Combine(stage, "terminal") + "\" \"" + Path.Combine(app, "terminal") + "\" >> \"" + gunluk + "\" 2>&1\r\nif exist \"" + Path.Combine(stage, "assets", "veresiye.ico") + "\" copy /Y \"" + Path.Combine(stage, "assets", "veresiye.ico") + "\" \"" + Path.Combine(app, "assets", "veresiye.ico") + "\" >> \"" + gunluk + "\" 2>&1\r\nstart \"\" \"" + Path.Combine(app, "terminal", "VeresiyeTerminal.exe") + "\"\r\n");
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = "cmd.exe";
            info.Arguments = "/c \"" + cmd + "\"";
            info.CreateNoWindow = true;
            info.UseShellExecute = false;
            Process.Start(info);
            return "yeniden";
        }
        catch
        {
            return "";
        }
    }
}

class MainForm : Form
{
    readonly Label label = new Label();
    readonly ListBox list = new ListBox();
    readonly TextBox adres = new TextBox();
    readonly TextBox port = new TextBox();
    readonly Panel finder = new Panel();
    readonly System.Windows.Forms.Timer retry = new System.Windows.Forms.Timer();
    WebView2 web;
    List<Found> current = new List<Found>();
    bool opening;

    public MainForm()
    {
        Text = "Veresiye";
        try
        {
            string dir = Path.GetDirectoryName(Application.ExecutablePath);
            DirectoryInfo parent = Directory.GetParent(dir);
            string iconFile = parent == null ? "" : Path.Combine(parent.FullName, "assets", "veresiye.ico");
            if (iconFile != "" && File.Exists(iconFile)) Icon = new System.Drawing.Icon(iconFile);
        }
        catch { }
        Width = 1100;
        Height = 720;
        MinimumSize = new System.Drawing.Size(720, 480);
        StartPosition = FormStartPosition.CenterScreen;
        finder.Dock = DockStyle.Fill;
        label.SetBounds(16, 16, 640, 72);
        label.Font = new System.Drawing.Font("Segoe UI", 14f, System.Drawing.FontStyle.Bold);
        list.SetBounds(16, 100, 640, 160);
        adres.SetBounds(16, 276, 280, 24);
        port.SetBounds(306, 276, 70, 24);
        port.Text = "8733";
        Button ara = new Button();
        ara.SetBounds(16, 316, 120, 28);
        ara.Text = "Yeniden ara";
        Button ac = new Button();
        ac.SetBounds(146, 316, 80, 28);
        ac.Text = "A\u00e7";
        Button baglan = new Button();
        baglan.SetBounds(236, 316, 100, 28);
        baglan.Text = "Ba\u011flan";
        ara.Click += delegate { ShowResult(Finder.Run(new Options())); };
        ac.Click += delegate { OpenSelected(); };
        baglan.Click += delegate
        {
            Options options = new Options();
            options.Adres = adres.Text.Trim();
            int value;
            options.Port = int.TryParse(port.Text.Trim(), out value) ? value : 8733;
            ShowResult(Finder.Run(options));
        };
        finder.Controls.Add(label);
        finder.Controls.Add(list);
        finder.Controls.Add(adres);
        finder.Controls.Add(port);
        finder.Controls.Add(ara);
        finder.Controls.Add(ac);
        finder.Controls.Add(baglan);
        Controls.Add(finder);
        retry.Interval = 3000;
        retry.Tick += delegate
        {
            if (opening || (web != null && web.Visible)) return;
            ShowResult(Finder.Run(new Options()));
        };
        Load += delegate { ShowResult(Finder.Run(new Options())); };
    }

    void ShowOffline(string detail)
    {
        label.Text = "ANA MAK\u0130NEYE BA\u011eLANTI YOK\nVeresiye i\u015flemleri \u015fu anda yap\u0131lam\u0131yor. Ana makinenin a\u00e7\u0131lmas\u0131n\u0131 bekleyin.";
        retry.Start();
    }

    void ShowResult(Result result)
    {
        current = result.Servers;
        list.Items.Clear();
        foreach (Found item in current) list.Items.Add(item.Host + " (" + item.Address + ":" + item.Port + ")");
        if (result.Action == "open" && current.Count == 1)
        {
            OpenPage(current[0]);
            return;
        }
        if (result.Action == "warn" && current.Count == 1)
        {
            retry.Stop();
            DialogResult answer = MessageBox.Show(result.Message + "\n\nYine de a\u00e7\u0131ls\u0131n m\u0131?", "Veresiye", MessageBoxButtons.YesNo);
            if (answer == DialogResult.Yes) OpenPage(current[0]);
            else ShowOffline(result.Message);
            return;
        }
        if (result.Action == "choose")
        {
            retry.Stop();
            label.Text = result.Message;
            return;
        }
        ShowOffline(result.Message);
    }

    async void OpenPage(Found found)
    {
        if (opening) return;
        opening = true;
        retry.Stop();
        try
        {
            string guncelleme = Finder.Guncelle(found, Finder.TerminalVersion(new Options()));
            if (guncelleme == "yeniden")
            {
                Application.Exit();
                return;
            }
            if (web == null)
            {
                web = new WebView2();
                web.Dock = DockStyle.Fill;
                web.Visible = false;
                Controls.Add(web);
                string folder = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Veresiye",
                    "WebView2Terminal"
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
                    else if (mesaj == "parmak-iste")
                    {
                        try { web.CoreWebView2.PostWebMessageAsString("parmak\n" + Options.MakineParmagi()); } catch { }
                    }
                };
            }
            web.Source = new Uri("http://" + found.Address + ":" + found.Port + "/?acilis=1&tp=" + Uri.EscapeDataString(Options.MakineParmagi()));
            web.Visible = true;
            web.BringToFront();
            finder.Visible = false;
            Text = "Veresiye";
        }
        catch (Exception ex)
        {
            finder.Visible = true;
            ShowOffline(ex.Message);
        }
        finally
        {
            opening = false;
        }
    }

    void OpenSelected()
    {
        int index = list.SelectedIndex;
        if (index < 0 || index >= current.Count) return;
        if (current[index].Warning != "")
        {
            DialogResult answer = MessageBox.Show(current[index].Warning + "\n\nYine de a\u00e7\u0131ls\u0131n m\u0131?", "Veresiye", MessageBoxButtons.YesNo);
            if (answer != DialogResult.Yes) return;
        }
        OpenPage(current[index]);
    }
}

class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Options options = Options.Parse(args);
        if (options.Bul || options.Adres != "")
        {
            Result result = Finder.Run(options);
            try { Console.Out.WriteLine(result.Json); } catch { }
            Environment.Exit(result.Code);
        }
        Application.EnableVisualStyles();
        Application.Run(new MainForm());
    }
}
