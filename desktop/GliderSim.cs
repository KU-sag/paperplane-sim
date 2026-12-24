// デスクトップ版の本体。画面一式を内蔵し、WebView2（Windows 標準の表示部品）で独立した窓に表示する
//   GliderSim.exe                 画面を開く
//   GliderSim.exe --mcp           MCP サーバー（標準入出力、窓なし）
//   --data <ファイル>             設計ファイルの場所を変える（既定は ドキュメント\GliderSim\design.json）
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("小型滑空機 飛行解析")]
[assembly: AssemblyProduct("GliderSim")]
[assembly: AssemblyVersion("2.0.0.0")]

static class Program
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    public static byte[] Resource(string name)
    {
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if (s == null) return null;
            byte[] b = new byte[s.Length]; int n = 0, k;
            while (n < b.Length && (k = s.Read(b, n, b.Length - n)) > 0) n += k;
            return b;
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object o, ResolveEventArgs e)
        {
            return new AssemblyName(e.Name).Name == "Microsoft.Web.WebView2.Core" ? Assembly.Load(Resource("WebView2.Core.dll")) : null;
        };
        bool mcp = false; string data = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--mcp") mcp = true;
            else if (args[i] == "--data" && i + 1 < args.Length) data = args[++i];
        }
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        return App.Run(mcp, data);
    }
}

// 設計ファイル。画面と MCP サーバーが同時に使うため、版（内容のハッシュ）を照合してから書き込む
class Store
{
    public readonly string FilePath;
    readonly Mutex mutex;

    public Store(string path)
    {
        FilePath = Path.GetFullPath(path ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "GliderSim", "design.json"));
        Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
        mutex = new Mutex(false, "GliderSim-" + Hash(FilePath.ToLowerInvariant()));
    }

    static string Hash(string s)
    {
        using (SHA256 h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-", "").Substring(0, 32);
    }

    T Locked<T>(Func<T> f)
    {
        bool got; try { got = mutex.WaitOne(5000); } catch (AbandonedMutexException) { got = true; }
        if (!got) throw new IOException("設計ファイルがほかの処理で使用中です");
        try { return f(); } finally { mutex.ReleaseMutex(); }
    }

    string ReadRaw() { return File.Exists(FilePath) ? File.ReadAllText(FilePath, Encoding.UTF8) : ""; }

    public string[] Read() { return Locked(delegate { string t = ReadRaw(); return new[] { "ok", Hash(t), t }; }); }

    // 版の保存先。設計ファイルの隣の「版」フォルダー。上書きも削除もしない
    public string Folder { get { return Path.Combine(Path.GetDirectoryName(FilePath), "版"); } }

    public string SaveVersion(string name, string text)
    {
        return Locked(delegate
        {
            foreach (char c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
            string b = Path.GetFileNameWithoutExtension(name); if (b.Length > 100) b = b.Substring(0, 100);
            Directory.CreateDirectory(Folder); string p = Path.Combine(Folder, b + ".json");
            for (int i = 2; File.Exists(p); i++) p = Path.Combine(Folder, b + "_" + i + ".json");
            using (FileStream f = new FileStream(p, FileMode.CreateNew)) { byte[] t = new UTF8Encoding(false).GetBytes(text); f.Write(t, 0, t.Length); }
            return p;
        });
    }

    public string Versions() // ファイル名 \u0003 内容 を \u0002 でつなぐ。新しい順に 500 件まで
    {
        if (!Directory.Exists(Folder)) return "";
        FileInfo[] f = new DirectoryInfo(Folder).GetFiles("*.json"); Array.Sort(f, delegate(FileInfo a, FileInfo b) { return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc); });
        StringBuilder s = new StringBuilder(); int n = 0;
        foreach (FileInfo i in f)
        {
            if (n == 500) break; if (i.Length > 1000000) continue;
            string t; try { t = File.ReadAllText(i.FullName, Encoding.UTF8); } catch (IOException) { continue; }
            if (t.IndexOfAny(new[] { '\u0001', '\u0002', '\u0003' }) >= 0) continue;
            if (n++ > 0) s.Append('\u0002'); s.Append(i.Name).Append('\u0003').Append(t);
        }
        return s.ToString();
    }

    public string[] Write(string ver, string text)
    {
        return Locked(delegate
        {
            string now = ReadRaw();
            if (Hash(now) != ver) return new[] { "conflict", Hash(now), now };
            string old = Path.ChangeExtension(FilePath, null) + "_旧形式.json"; // 形式が変わる最初の上書きの前に、元のファイルを残す
            if (now.Contains("glider-sim-v2") && !text.Contains("\"app\": \"glider-sim-v2\"") && !File.Exists(old)) File.Copy(FilePath, old);
            string tmp = FilePath + ".tmp";
            File.WriteAllText(tmp, text, new UTF8Encoding(false));
            if (File.Exists(FilePath)) File.Replace(tmp, FilePath, null); else File.Move(tmp, FilePath);
            return new[] { "ok", Hash(text), "" };
        });
    }
}

class App : Form
{
    const char SEP = '\u0001';
    const string ORIGIN = "https://glidersim.example/";
    readonly bool mcp; readonly Store store;
    CoreWebView2Controller ctl; CoreWebView2 web;
    string lastVer; DateTime lastStamp; int exit;
    StreamWriter stdout;

    public static int Run(bool mcp, string data)
    {
        App a;
        try { a = new App(mcp, new Store(data)); }
        catch (Exception e) { Fail(mcp, e); return 1; }
        IntPtr h = a.Handle; // 窓を表示しなくてもハンドルを作る
        a.BeginInvoke(new Action(a.Start));
        if (mcp) Application.Run(); else Application.Run(a);
        return a.exit;
    }

    static void Fail(bool mcp, Exception e)
    {
        string m = e is WebView2RuntimeNotFoundException ? "Microsoft Edge WebView2 ランタイムが見つかりません。Microsoft のサイトから入手してください。" : e.Message;
        if (mcp) { StreamWriter w = new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)); w.WriteLine(m); w.Flush(); }
        else MessageBox.Show(m, "小型滑空機 飛行解析", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    App(bool mcp, Store store)
    {
        this.mcp = mcp; this.store = store;
        Text = "小型滑空機 飛行解析"; StartPosition = FormStartPosition.CenterScreen; MinimumSize = new Size(480, 400);
        Rectangle r = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(r.Width, Math.Max(1280, r.Width * 8 / 10)), Math.Min(r.Height, Math.Max(800, r.Height * 85 / 100)));
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    }

    void Quit(int code) { exit = code; if (ctl != null) { ctl.Close(); ctl = null; } Application.Exit(); }

    async void Start()
    {
        try
        {
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GliderSim"), bin = Path.Combine(root, "bin"), dll = Path.Combine(bin, "WebView2Loader.dll");
            byte[] loader = Program.Resource("WebView2Loader.dll");
            Directory.CreateDirectory(bin);
            if (!File.Exists(dll) || new FileInfo(dll).Length != loader.Length) File.WriteAllBytes(dll, loader);
            CoreWebView2Environment.SetLoaderDllFolderPath(bin);
            CoreWebView2EnvironmentOptions opt = new CoreWebView2EnvironmentOptions(mcp ? "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows" : "");
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, mcp ? "mcp" : "view"), opt);
            ctl = await env.CreateCoreWebView2ControllerAsync(Handle);
            web = ctl.CoreWebView2;
            web.Settings.IsStatusBarEnabled = false; web.Settings.AreDevToolsEnabled = false; web.Settings.IsGeneralAutofillEnabled = false;
            web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            web.WebResourceRequested += delegate(object o, CoreWebView2WebResourceRequestedEventArgs e) { Serve(env, e); };
            web.NavigationStarting += delegate(object o, CoreWebView2NavigationStartingEventArgs e) { if (!e.Uri.StartsWith(ORIGIN)) e.Cancel = true; };
            web.NewWindowRequested += delegate(object o, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
            web.DownloadStarting += Download;
            web.WebMessageReceived += delegate(object o, CoreWebView2WebMessageReceivedEventArgs e) { if (e.Source.StartsWith(ORIGIN)) Message(e.TryGetWebMessageAsString()); };
            web.ProcessFailed += delegate(object o, CoreWebView2ProcessFailedEventArgs e) { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) { Fail(mcp, new Exception("表示部品が停止しました。起動し直してください。設計は保存されています。")); Quit(1); } };
            if (mcp) ctl.IsVisible = false;
            else
            {
                ctl.Bounds = ClientRectangle;
                Resize += delegate { if (ctl != null && WindowState != FormWindowState.Minimized) ctl.Bounds = ClientRectangle; };
                Activated += delegate { if (ctl != null) ctl.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); };
                System.Windows.Forms.Timer t = new System.Windows.Forms.Timer(); t.Interval = 400; t.Tick += delegate { Poll(); }; t.Start();
            }
            web.Navigate(ORIGIN + (mcp ? "mcp.html" : "index.html"));
        }
        catch (Exception e) { Fail(mcp, e); Quit(1); }
    }

    void Serve(CoreWebView2Environment env, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (e.Request.Uri.StartsWith("blob:") || e.Request.Uri.StartsWith("data:")) return;
        string p = e.Request.Uri.StartsWith(ORIGIN) ? new Uri(e.Request.Uri).AbsolutePath.TrimStart('/') : "";
        byte[] b = p == "" ? null : Program.Resource("www/" + p); // 内蔵ファイル以外（外部の通信を含む）は返さない
        string type = p.EndsWith(".html") ? "text/html" : p.EndsWith(".css") ? "text/css" : "text/javascript";
        e.Response = b == null ? env.CreateWebResourceResponse(null, 404, "Not Found", "") : env.CreateWebResourceResponse(new MemoryStream(b), 200, "OK", "Content-Type: " + type + "; charset=utf-8\r\nCache-Control: no-store");
    }

    void Download(object o, CoreWebView2DownloadStartingEventArgs e)
    {
        CoreWebView2Deferral d = e.GetDeferral(); e.Handled = true;
        BeginInvoke(new Action(delegate
        {
            using (d) using (SaveFileDialog s = new SaveFileDialog())
            {
                string ext = Path.GetExtension(e.ResultFilePath);
                s.FileName = Path.GetFileName(e.ResultFilePath); s.Filter = ext.TrimStart('.').ToUpperInvariant() + " ファイル|*" + ext + "|すべて|*.*";
                if (s.ShowDialog(this) == DialogResult.OK) e.ResultFilePath = s.FileName; else e.Cancel = true;
            }
        }));
    }

    void Post(params string[] p) { if (web != null && ctl != null) web.PostWebMessageAsString(string.Join(SEP.ToString(), p)); }

    void Message(string m)
    {
        string[] p = m.Split(new[] { SEP }, 4);
        if (p[0] == "read" || p[0] == "write")
        {
            try
            {
                string[] r = p[0] == "read" ? store.Read() : store.Write(p[2], p[3]);
                lastVer = r[1]; Post("reply", p[1], r[0], r[1], r[2]);
            }
            catch (Exception e) { Post("reply", p[1], "error", "", e.Message); }
        }
        else if (p[0] == "versions" || p[0] == "version" || p[0] == "folder")
        {
            try
            {
                string r = "";
                if (p[0] == "versions") r = store.Versions();
                else if (p[0] == "version") r = store.SaveVersion(p[2], p[3]);
                else if (!mcp) { Directory.CreateDirectory(store.Folder); System.Diagnostics.Process.Start("explorer.exe", "\"" + store.Folder + "\""); }
                Post("reply", p[1], "ok", "", r);
            }
            catch (Exception e) { Post("reply", p[1], "error", "", e.Message); }
        }
        else if (mcp && p[0] == "out") { stdout.Write(m.Substring(4) + "\n"); stdout.Flush(); }
        else if (mcp && p[0] == "exit") Quit(0);
        else if (mcp && p[0] == "ready")
        {
            stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            Thread t = new Thread(ReadInput); t.IsBackground = true; t.Start();
        }
    }

    void ReadInput()
    {
        try
        {
            StreamReader r = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)); string s;
            while ((s = r.ReadLine()) != null) { string line = s; BeginInvoke(new Action(delegate { Post("in", line); })); }
        }
        catch (IOException) { }
        BeginInvoke(new Action(delegate { Post("eof"); })); // 計算中の要求に答えてから終了する
    }

    // MCP サーバーなどによる変更を画面へ知らせる
    void Poll()
    {
        try
        {
            if (lastVer == null) return;
            DateTime t = File.GetLastWriteTimeUtc(store.FilePath); if (t == lastStamp) return;
            string[] r = store.Read(); lastStamp = t;
            if (r[1] != lastVer) { lastVer = r[1]; Post("changed", r[1], r[2]); }
        }
        catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}
