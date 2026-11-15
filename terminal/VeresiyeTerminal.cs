using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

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
    public bool CihazDurum;
    public bool CihazBilet;
    public bool CihazImzaVar;
    public string CihazImza = "";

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
            else if (arg == "--cihaz-durum") options.CihazDurum = true;
            else if (arg == "--cihaz-bilet") options.CihazBilet = true;
            else if (arg == "--cihaz-imza" && i + 1 < args.Length)
            {
                options.CihazImzaVar = true;
                options.CihazImza = args[++i];
            }
        }
        return options;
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

    static string TerminalVersion(Options options)
    {
        if (options.Surum != "") return options.Surum;
        string dir = Path.GetDirectoryName(Application.ExecutablePath);
        DirectoryInfo parent = Directory.GetParent(dir);
        string file = parent == null ? "" : Path.Combine(parent.FullName, "surum.txt");
        if (file != "" && File.Exists(file)) return File.ReadAllText(file).Trim();
        return "1.1.3";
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
        string url = "http://" + found.Address + ":" + found.Port + "/?acilis=1";
        string ticket = DeviceKey.TryTicket(found.Address, found.Port);
        if (ticket != "") url += "#bilet=" + ticket;
        Process.Start(url);
    }
}

class MainForm : Form
{
    readonly Label label = new Label();
    readonly ListBox list = new ListBox();
    readonly TextBox adres = new TextBox();
    readonly TextBox port = new TextBox();
    List<Found> current = new List<Found>();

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
        Width = 460;
        Height = 340;
        StartPosition = FormStartPosition.CenterScreen;
        label.SetBounds(16, 16, 410, 48);
        list.SetBounds(16, 72, 410, 110);
        adres.SetBounds(16, 196, 220, 24);
        port.SetBounds(246, 196, 70, 24);
        port.Text = "8733";
        Button ara = new Button();
        ara.SetBounds(16, 232, 120, 28);
        ara.Text = "Yeniden ara";
        Button ac = new Button();
        ac.SetBounds(146, 232, 80, 28);
        ac.Text = "A\u00e7";
        Button baglan = new Button();
        baglan.SetBounds(236, 232, 100, 28);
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
        Controls.Add(label);
        Controls.Add(list);
        Controls.Add(adres);
        Controls.Add(port);
        Controls.Add(ara);
        Controls.Add(ac);
        Controls.Add(baglan);
        Load += delegate { ShowResult(Finder.Run(new Options())); };
    }

    void ShowResult(Result result)
    {
        current = result.Servers;
        label.Text = result.Message;
        list.Items.Clear();
        foreach (Found item in current) list.Items.Add(item.Host + " (" + item.Address + ":" + item.Port + ")");
        if (result.Action == "open" && current.Count == 1)
        {
            Finder.Open(current[0]);
            Close();
        }
        else if (result.Action == "warn" && current.Count == 1)
        {
            DialogResult answer = MessageBox.Show(result.Message + "\n\nYine de a\u00e7\u0131ls\u0131n m\u0131?", "Veresiye", MessageBoxButtons.YesNo);
            if (answer == DialogResult.Yes)
            {
                Finder.Open(current[0]);
                Close();
            }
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
        Finder.Open(current[index]);
        Close();
    }
}

class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Options options = Options.Parse(args);
        if (options.CihazDurum || options.CihazImzaVar || options.CihazBilet)
        {
            try
            {
                if (options.CihazDurum) Console.Out.WriteLine(DeviceKey.StatusJson());
                else if (options.CihazImzaVar) Console.Out.WriteLine(DeviceKey.SignJson(options.CihazImza));
                else Console.Out.WriteLine(DeviceKey.TicketJson(options.Adres, options.Port));
                Environment.Exit(0);
            }
            catch (Exception ex)
            {
                try { Console.Out.WriteLine("{\"hata\":\"" + ex.Message + "\"}"); } catch { }
                Environment.Exit(4);
            }
        }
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

class DeviceKey
{
    const uint UiForbidden = 0x1;

    [StructLayout(LayoutKind.Sequential)]
    struct DataBlob
    {
        public int cbData;
        public IntPtr pbData;
    }

    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CryptProtectData(ref DataBlob input, string description, IntPtr entropy, IntPtr reserved, IntPtr prompt, uint flags, ref DataBlob output);

    [DllImport("crypt32.dll", SetLastError = true)]
    static extern bool CryptUnprotectData(ref DataBlob input, IntPtr description, IntPtr entropy, IntPtr reserved, IntPtr prompt, uint flags, ref DataBlob output);

    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr handle);

    public static string TryTicket(string address, int port)
    {
        try { return ReadField(TicketJson(address, port), "bilet"); }
        catch { return ""; }
    }

    public static string StatusJson()
    {
        byte[] seed = LoadOrCreate();
        try
        {
            string publicKey = Convert.ToBase64String(Ed25519.PublicFromSeed(seed));
            return "{\"acikAnahtar\":\"" + publicKey + "\",\"dosya\":\"" + Escape(KeyPath()) + "\"}";
        }
        finally { Array.Clear(seed, 0, seed.Length); }
    }

    public static string SignJson(string message)
    {
        byte[] seed = LoadOrCreate();
        try
        {
            byte[] signature = Ed25519.Sign(seed, Encoding.UTF8.GetBytes(message ?? ""));
            string publicKey = Convert.ToBase64String(Ed25519.PublicFromSeed(seed));
            return "{\"acikAnahtar\":\"" + publicKey + "\",\"imza\":\"" + Convert.ToBase64String(signature) + "\"}";
        }
        finally { Array.Clear(seed, 0, seed.Length); }
    }

    public static string TicketJson(string address, int port)
    {
        byte[] seed = LoadOrCreate();
        try
        {
            string publicKey = Convert.ToBase64String(Ed25519.PublicFromSeed(seed));
            string challenge = HttpPost("http://" + address + ":" + port + "/api/terminal/soru", "{}");
            string soruId = ReadField(challenge, "soruId");
            string soru = ReadField(challenge, "soru");
            if (soruId == "" || soru == "") throw new InvalidOperationException("soru");
            string signature = Convert.ToBase64String(Ed25519.Sign(seed, Encoding.UTF8.GetBytes(soru)));
            string body = "{\"soruId\":\"" + Escape(soruId) + "\",\"acikAnahtar\":\"" + publicKey + "\",\"imza\":\"" + signature + "\"}";
            string answer = HttpPost("http://" + address + ":" + port + "/api/terminal/imza", body);
            string ticket = ReadField(answer, "bilet");
            if (ticket == "") throw new InvalidOperationException("bilet");
            return "{\"bilet\":\"" + Escape(ticket) + "\",\"acikAnahtar\":\"" + publicKey + "\",\"lisans\":\"" + Escape(ReadField(answer, "lisans")) + "\"}";
        }
        finally { Array.Clear(seed, 0, seed.Length); }
    }

    static byte[] LoadOrCreate()
    {
        string path = KeyPath();
        if (File.Exists(path)) return UnprotectFile(path);
        byte[] seed = new byte[32];
        using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider()) rng.GetBytes(seed);
        string directory = Path.GetDirectoryName(path);
        Directory.CreateDirectory(directory);
        Limit(directory, true);
        byte[] hidden = Protect(seed);
        byte[] file = new byte[4 + hidden.Length];
        file[0] = (byte)'V';
        file[1] = (byte)'Y';
        file[2] = (byte)'C';
        file[3] = (byte)'1';
        Buffer.BlockCopy(hidden, 0, file, 4, hidden.Length);
        File.WriteAllBytes(path, file);
        Limit(path, false);
        return seed;
    }

    static byte[] UnprotectFile(string path)
    {
        byte[] file = File.ReadAllBytes(path);
        if (file.Length < 5 || file[0] != (byte)'V' || file[1] != (byte)'Y' || file[2] != (byte)'C' || file[3] != (byte)'1')
            throw new InvalidOperationException("cozulemedi");
        byte[] hidden = new byte[file.Length - 4];
        Buffer.BlockCopy(file, 4, hidden, 0, hidden.Length);
        byte[] seed = Unprotect(hidden);
        if (seed == null || seed.Length != 32) throw new InvalidOperationException("cozulemedi");
        return seed;
    }

    static byte[] Protect(byte[] plain)
    {
        DataBlob input = Blob(plain);
        DataBlob output = new DataBlob();
        try
        {
            if (!CryptProtectData(ref input, "Veresiye", IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, UiForbidden, ref output))
                throw new InvalidOperationException("korunamadi");
            byte[] hidden = new byte[output.cbData];
            Marshal.Copy(output.pbData, hidden, 0, output.cbData);
            return hidden;
        }
        finally
        {
            if (input.pbData != IntPtr.Zero) Marshal.FreeHGlobal(input.pbData);
            if (output.pbData != IntPtr.Zero) LocalFree(output.pbData);
        }
    }

    static byte[] Unprotect(byte[] hidden)
    {
        DataBlob input = Blob(hidden);
        DataBlob output = new DataBlob();
        try
        {
            if (!CryptUnprotectData(ref input, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, UiForbidden, ref output))
                return null;
            byte[] plain = new byte[output.cbData];
            Marshal.Copy(output.pbData, plain, 0, output.cbData);
            return plain;
        }
        finally
        {
            if (input.pbData != IntPtr.Zero) Marshal.FreeHGlobal(input.pbData);
            if (output.pbData != IntPtr.Zero) LocalFree(output.pbData);
        }
    }

    static DataBlob Blob(byte[] bytes)
    {
        DataBlob blob = new DataBlob();
        blob.cbData = bytes.Length;
        blob.pbData = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, blob.pbData, bytes.Length);
        return blob;
    }

    static void Limit(string path, bool directory)
    {
        SecurityIdentifier user = WindowsIdentity.GetCurrent().User;
        SecurityIdentifier system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        if (directory)
        {
            DirectoryInfo info = new DirectoryInfo(path);
            DirectorySecurity security = info.GetAccessControl();
            security.SetAccessRuleProtection(true, false);
            AuthorizationRuleCollection current = security.GetAccessRules(true, false, typeof(SecurityIdentifier));
            for (int i = current.Count - 1; i >= 0; i--) security.RemoveAccessRuleSpecific((FileSystemAccessRule)current[i]);
            security.AddAccessRule(new FileSystemAccessRule(user, FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            security.AddAccessRule(new FileSystemAccessRule(system, FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            info.SetAccessControl(security);
            return;
        }
        FileInfo file = new FileInfo(path);
        FileSecurity fileSecurity = file.GetAccessControl();
        fileSecurity.SetAccessRuleProtection(true, false);
        AuthorizationRuleCollection fileRules = fileSecurity.GetAccessRules(true, false, typeof(SecurityIdentifier));
        for (int n = fileRules.Count - 1; n >= 0; n--) fileSecurity.RemoveAccessRuleSpecific((FileSystemAccessRule)fileRules[n]);
        fileSecurity.AddAccessRule(new FileSystemAccessRule(user, FileSystemRights.FullControl, AccessControlType.Allow));
        fileSecurity.AddAccessRule(new FileSystemAccessRule(system, FileSystemRights.FullControl, AccessControlType.Allow));
        file.SetAccessControl(fileSecurity);
    }

    static string KeyPath()
    {
        string over = Environment.GetEnvironmentVariable("VERESIYE_CIHAZ_DIR");
        string directory = string.IsNullOrEmpty(over)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Veresiye")
            : over;
        return Path.Combine(directory, "cihaz.anahtar");
    }

    static string HttpPost(string url, string body)
    {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = new WebProxy();
        request.Timeout = 15000;
        request.Method = "POST";
        request.ContentType = "application/json";
        byte[] bytes = Encoding.UTF8.GetBytes(body ?? "{}");
        request.ContentLength = bytes.Length;
        using (Stream stream = request.GetRequestStream()) stream.Write(bytes, 0, bytes.Length);
        using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream()))
            return reader.ReadToEnd();
    }

    static string ReadField(string json, string key)
    {
        Match match = Regex.Match(json ?? "", "\"" + key + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"");
        return match.Success ? match.Groups[1].Value : "";
    }

    static string Escape(string value)
    {
        return (value ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
    }
}
