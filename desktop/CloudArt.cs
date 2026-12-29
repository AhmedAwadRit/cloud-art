// A window of its own for the sky. The picture is still drawn by WebGPU, through Direct3D 12 on the
// graphics card; this program supplies the window, picks the fast card and keeps browser keys away.
// Written for the C# compiler that ships with Windows, so it builds without installing anything.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("Cloud Art")]
[assembly: AssemblyProduct("Cloud Art")]
[assembly: AssemblyVersion("0.2.0.0")]

static class Program {
    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SkyWindow(string.Join(" ", args)));
    }
}

class SkyWindow : Form {
    const string Local = "cloud-art.example", Start = "https://" + Local + "/index.html";
    const string Web = "https://ahmedawadrit.github.io/cloud-art/";
    readonly string extra;
    CoreWebView2Controller view;
    bool full; FormWindowState before;

    public SkyWindow(string extraArguments) {
        extra = extraArguments;
        Text = "Cloud Art";
        BackColor = Color.FromArgb(0x26, 0x52, 0x7c);
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(480, 420);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    }

    protected override async void OnShown(EventArgs e) {
        base.OnShown(e);
        try { await Open(); }
        catch (WebView2RuntimeNotFoundException) {
            Explain("Cloud Art needs the Microsoft Edge WebView2 Runtime, which this PC does not have.\n\nOpen Microsoft's download page?", "https://developer.microsoft.com/microsoft-edge/webview2/");
        }
        catch (Exception problem) {
            Explain("Cloud Art could not start.\n\n" + problem.Message + "\n\nOpen the web version instead?", Web + "sky/");
        }
    }

    async Task Open() {
        string home = AppDomain.CurrentDomain.BaseDirectory, sky = Path.Combine(home, "sky");
        if (!File.Exists(Path.Combine(sky, "index.html"))) throw new Exception("The sky folder is missing. Keep it next to Cloud Art.exe.");
        // Laptops with two graphics chips default to the slow one, so ask for the fast one.
        var options = new CoreWebView2EnvironmentOptions("--force_high_performance_gpu --force-high-performance-gpu --enable-unsafe-webgpu --disable-features=msWebOOUI " + extra);
        string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cloud Art");
        var environment = await CoreWebView2Environment.CreateAsync(null, data, options);
        view = await environment.CreateCoreWebView2ControllerAsync(Handle);
        if (IsDisposed) { view.Close(); view = null; return; }   // closed while it was still starting
        view.DefaultBackgroundColor = BackColor;
        Fit();

        var page = view.CoreWebView2;
        page.Settings.AreDefaultContextMenusEnabled = false;     // the right mouse button looks around
        page.Settings.AreBrowserAcceleratorKeysEnabled = false;  // F5 or Ctrl+W must not lose a drawing
        page.Settings.IsStatusBarEnabled = false;
        page.Settings.IsZoomControlEnabled = false;
        page.Settings.IsPinchZoomEnabled = false;
        page.SetVirtualHostNameToFolderMapping(Local, sky, CoreWebView2HostResourceAccessKind.DenyCors);

        // Links that leave the sky open in the normal browser.
        page.NavigationStarting += (s, e) => {
            if (e.Uri.StartsWith(Start) || e.Uri.StartsWith("blob:")) return;
            e.Cancel = true; Browse(e.Uri.Contains(Local) ? Web : e.Uri);
        };
        page.NewWindowRequested += (s, e) => { e.Handled = true; Browse(e.Uri); };
        page.ContainsFullScreenElementChanged += (s, e) => FullScreen(page.ContainsFullScreenElement);
        page.ProcessFailed += (s, e) => { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) page.Reload(); };
        page.WebMessageReceived += (s, e) => { if (e.TryGetWebMessageAsString() == "full") FullScreen(!full); };   // F11 pressed in the page
        // Give the sky the keyboard once it is there, so W A S D work before the first click.
        page.NavigationCompleted += (s, e) => { if (Focused) Pass(); };
        page.Navigate(Start);
    }

    // Keys only come here while the window itself has the focus, before the sky has been clicked.
    protected override bool ProcessCmdKey(ref Message m, Keys keys) {
        if (keys == Keys.F11 || keys == (Keys.Alt | Keys.Enter)) { FullScreen(!full); return true; }
        return base.ProcessCmdKey(ref m, keys);
    }

    void FullScreen(bool on) {
        if (on == full) return;
        full = on; SuspendLayout();
        if (on) {
            before = WindowState; WindowState = FormWindowState.Normal;   // or the taskbar would stay on top
            FormBorderStyle = FormBorderStyle.None; WindowState = FormWindowState.Maximized;
        } else { FormBorderStyle = FormBorderStyle.Sizable; WindowState = before; }
        ResumeLayout(); Fit();
    }

    void Fit() {
        if (view == null) return;
        view.IsVisible = WindowState != FormWindowState.Minimized;
        view.Bounds = new Rectangle(Point.Empty, ClientSize);
    }
    protected override void OnClientSizeChanged(EventArgs e) { base.OnClientSizeChanged(e); Fit(); }
    protected override void OnMove(EventArgs e) { base.OnMove(e); if (view != null) view.NotifyParentWindowPositionChanged(); }
    void Pass() { if (view != null) view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Pass(); }     // whenever the window gets the keyboard, the sky does
    // Windows still sends focus and size messages while closing, so let go of the sky before shutting it.
    protected override void OnFormClosed(FormClosedEventArgs e) { var sky = view; view = null; if (sky != null) sky.Close(); base.OnFormClosed(e); }

    void Explain(string text, string link) {
        if (IsDisposed) return;   // the window was closed while the sky was starting
        if (MessageBox.Show(this, text, "Cloud Art", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) Browse(link);
        Close();
    }
    static void Browse(string link) {
        if (link.StartsWith("https://") || link.StartsWith("http://")) Process.Start(new ProcessStartInfo(link) { UseShellExecute = true });
    }
}
