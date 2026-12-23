using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        string dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string ps = Path.Combine(dir, "pet.ps1");
        if (!File.Exists(ps))
        {
            MessageBox.Show("找不到 pet.ps1，请重新安装。", "盯盘桌宠", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        string argLine = "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + ps + "\"";
        if (args != null)
        {
            foreach (string a in args)
            {
                if (string.IsNullOrEmpty(a)) continue;
                if (a.IndexOf(' ') >= 0) argLine += " \"" + a.Replace("\"", "\\\"") + "\"";
                else argLine += " " + a;
            }
        }
        ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", argLine);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        psi.WorkingDirectory = dir;
        try
        {
            Process.Start(psi);
        }
        catch (Exception ex)
        {
            MessageBox.Show("启动失败：" + ex.Message, "盯盘桌宠", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
