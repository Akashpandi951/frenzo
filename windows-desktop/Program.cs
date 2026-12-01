using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace FrenzoDesktop;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        ApplicationConfiguration.Initialize();
        var serverUrl = args.Length > 0 && args[0].StartsWith("http", StringComparison.OrdinalIgnoreCase)
            ? args[0]
            : Environment.GetEnvironmentVariable("FRENZO_SERVER_URL") ?? "http://localhost:4000";
        Application.Run(new MainForm(serverUrl));
    }
}

sealed class MainForm : Form
{
    private readonly WebView2 _webView;
    private readonly string _serverUrl;
    private bool _isFullscreen;
    private FormWindowState _prevWindowState = FormWindowState.Normal;
    private FormBorderStyle _prevBorderStyle = FormBorderStyle.Sizable;
    private Rectangle _prevBounds;

    public MainForm(string serverUrl)
    {
        _serverUrl = serverUrl.TrimEnd('/');
        Text = "FRENZO — Play • Connect • Win";
        Width = 1360;
        Height = 860;
        MinimumSize = new Size(420, 640);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(7, 9, 15);
        KeyPreview = true;

        _webView = new WebView2 { Dock = DockStyle.Fill };
        Controls.Add(_webView);

        Load += async (_, _) => await InitWebViewAsync();
        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.F11)
            {
                SetNativeFullscreen(!_isFullscreen);
                e.Handled = true;
            }
            else if (e.KeyCode == Keys.Escape && _isFullscreen)
            {
                SetNativeFullscreen(false);
                e.Handled = true;
            }
        };
    }

    private void SetNativeFullscreen(bool enable)
    {
        if (_isFullscreen == enable) return;
        _isFullscreen = enable;

        if (enable)
        {
            _prevWindowState = WindowState;
            _prevBorderStyle = FormBorderStyle;
            _prevBounds = Bounds;

            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Maximized;
        }
        else
        {
            FormBorderStyle = _prevBorderStyle;
            WindowState = _prevWindowState;
            if (_prevWindowState == FormWindowState.Normal && _prevBounds.Width > 0 && _prevBounds.Height > 0)
            {
                Bounds = _prevBounds;
            }
        }
    }

    private async System.Threading.Tasks.Task InitWebViewAsync()
    {
        try
        {
            string? browserVersion = null;
            try
            {
                browserVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
            }
            catch
            {
                browserVersion = null;
            }

            if (string.IsNullOrEmpty(browserVersion))
            {
                var choice = MessageBox.Show(
                    "Microsoft Edge WebView2 Runtime is required to run FRENZO Desktop on this PC.\n\nWould you like to open the official Microsoft WebView2 Runtime download page?",
                    "FRENZO Desktop — Runtime Requirement",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information);
                if (choice == DialogResult.Yes)
                {
                    Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true });
                }
                Close();
                return;
            }

            var userData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "FRENZO",
                "WebView2Data");
            Directory.CreateDirectory(userData);
            var env = await CoreWebView2Environment.CreateAsync(null, userData);
            await _webView.EnsureCoreWebView2Async(env);

            var settings = _webView.CoreWebView2.Settings;
            settings.UserAgent = $"{settings.UserAgent} FrenzoWindows/1.0";
            settings.AreDefaultContextMenusEnabled = true;
            settings.IsStatusBarEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = true;

            _webView.CoreWebView2.ContainsFullScreenElementChanged += (_, _) =>
            {
                BeginInvoke(() => SetNativeFullscreen(_webView.CoreWebView2.ContainsFullScreenElement));
            };

            _webView.CoreWebView2.WebMessageReceived += (_, e) =>
            {
                try
                {
                    using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                    if (doc.RootElement.TryGetProperty("type", out var typeProp))
                    {
                        var msgType = typeProp.GetString();
                        if (msgType == "frenzo:fullscreen" &&
                            doc.RootElement.TryGetProperty("active", out var activeProp))
                        {
                            var next = activeProp.GetBoolean();
                            BeginInvoke(() => SetNativeFullscreen(next));
                        }
                        else if (msgType == "frenzo:toggle_fullscreen")
                        {
                            BeginInvoke(() => SetNativeFullscreen(!_isFullscreen));
                        }
                    }
                }
                catch
                {
                    // ignore non-JSON messages
                }
            };

            _webView.CoreWebView2.PermissionRequested += (_, e) =>
            {
                if (e.PermissionKind is CoreWebView2PermissionKind.Camera
                    or CoreWebView2PermissionKind.Microphone
                    or CoreWebView2PermissionKind.Notifications
                    or CoreWebView2PermissionKind.ClipboardRead)
                {
                    e.State = CoreWebView2PermissionState.Allow;
                }
            };

            // Serve bundled self-contained web UI from extracted www/ folder over https://frenzo.app
            var wwwPath = Path.Combine(AppContext.BaseDirectory, "www");
            if (Directory.Exists(wwwPath) && File.Exists(Path.Combine(wwwPath, "index.html")))
            {
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "frenzo.app",
                    wwwPath,
                    CoreWebView2HostResourceAccessKind.Allow);

                await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                    $"if (!localStorage.getItem('frenzo_server_url')) {{ window.FRENZO_API_BASE = {JsonSerializer.Serialize(_serverUrl)}; }}" +
                    "window.addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); window.chrome?.webview?.postMessage({ type: 'frenzo:toggle_fullscreen' }); } });");

                _webView.Source = new Uri("https://frenzo.app/index.html");
            }
            else
            {
                _webView.Source = new Uri(_serverUrl);
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show($"FRENZO startup error: {ex.Message}", "FRENZO Desktop", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
