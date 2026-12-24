param(
  [string]$InstallDir = '',
  [switch]$Interactive,
  [switch]$NoLaunch,
  [switch]$NoAutoStart,
  [switch]$SkipShortcuts,
  [switch]$SkipRegistry,
  [switch]$SkipAutoStart
)

$ErrorActionPreference = 'Stop'
$srcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $srcDir
$defaultDir = Join-Path $env:LOCALAPPDATA 'Programs\DingPaiTai'

$version = '2.1.5'
try {
  $pkg = Join-Path $repoRoot 'package.json'
  if(Test-Path $pkg){ $version = [string](Get-Content $pkg -Raw -Encoding UTF8 | ConvertFrom-Json).version }
} catch {}

function Get-ExistingInstallDir {
  try {
    $v = [string](Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DingPaiTai' -Name 'InstallLocation' -ErrorAction SilentlyContinue).InstallLocation
    if($v -and (Test-Path -LiteralPath $v)){ return $v }
  } catch {}
  return ''
}

function Get-DefaultAutoStart {
  try {
    $run = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'DingPaiTaiPet' -ErrorAction SilentlyContinue).DingPaiTaiPet
    if($run){ return $true }
    $settings = Join-Path $env:LOCALAPPDATA 'DingPaiTai\settings.json'
    if(Test-Path -LiteralPath $settings){
      $sj = Get-Content $settings -Raw -Encoding UTF8 | ConvertFrom-Json
      if($null -ne $sj.autoStart){ return [bool]$sj.autoStart }
    }
  } catch {}
  return $true
}

function Resolve-InstallPath([string]$raw){
  $p = ([string]$raw).Trim()
  if($p.Length -ge 2 -and $p.StartsWith('"') -and $p.EndsWith('"')){ $p = $p.Substring(1, $p.Length - 2).Trim() }
  if(-not $p){ return @{ ok = $false; error = '请填写安装位置' } }
  try { $p = [Environment]::ExpandEnvironmentVariables($p) } catch {}
  try { $p = [IO.Path]::GetFullPath($p) } catch { return @{ ok = $false; error = '安装位置格式不正确' } }
  $root = [IO.Path]::GetPathRoot($p)
  if(-not $root -or $p.TrimEnd('\') -eq $root.TrimEnd('\')){ return @{ ok = $false; error = '不能安装到磁盘根目录' } }
  if(Test-Path -LiteralPath $p -PathType Leaf){ return @{ ok = $false; error = '该位置是文件，请选择文件夹' } }
  return @{ ok = $true; path = $p }
}

$script:dlgForm = $null
$script:dlgTxt = $null
$script:dlgChk = $null
$script:dialogResult = @{ ok = $false; dir = ''; autoStart = $true }

function Invoke-DialogBrowse {
  try {
    $fb = New-Object System.Windows.Forms.FolderBrowserDialog
    $fb.Description = '选择安装位置'
    $fb.ShowNewFolderButton = $true
    $r = Resolve-InstallPath $script:dlgTxt.Text
    if($r.ok -and (Test-Path -LiteralPath $r.path)){ $fb.SelectedPath = $r.path }
    if($fb.ShowDialog($script:dlgForm) -eq [System.Windows.Forms.DialogResult]::OK){ $script:dlgTxt.Text = $fb.SelectedPath }
    $fb.Dispose()
  } catch {}
}

function Invoke-DialogInstall {
  try {
    $r = Resolve-InstallPath $script:dlgTxt.Text
    if(-not $r.ok){
      [void][System.Windows.Forms.MessageBox]::Show($r.error, '安装盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Warning)
      return
    }
    $script:dialogResult = @{ ok = $true; dir = $r.path; autoStart = [bool]$script:dlgChk.Checked }
    $script:dlgForm.Close()
  } catch {}
}

function Show-InstallerDialog([string]$initialDir, [bool]$initialAutoStart){
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  try {
    if(-not ('InstallerWin' -as [type])){
      Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class InstallerWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
    }
  } catch {}
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $form = New-Object System.Windows.Forms.Form
  $form.Add_Shown({
    param($s, $e)
    try {
      [void][InstallerWin]::ShowWindow($s.Handle, 5)
      [void][InstallerWin]::SetForegroundWindow($s.Handle)
    } catch {}
  })
  $form.Text = '安装盯盘桌宠'
  $form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
  $form.ClientSize = New-Object System.Drawing.Size(468, 200)
  $form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $form.TopMost = $true
  $form.BackColor = [System.Drawing.Color]::FromArgb(247, 249, 252)

  $lblTitle = New-Object System.Windows.Forms.Label
  $lblTitle.Text = '安装桌宠 v' + $version
  $lblTitle.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 12, [System.Drawing.FontStyle]::Bold)
  $lblTitle.ForeColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
  $lblTitle.Location = New-Object System.Drawing.Point(20, 14)
  $lblTitle.AutoSize = $true
  $form.Controls.Add($lblTitle)

  $lblPath = New-Object System.Windows.Forms.Label
  $lblPath.Text = '安装位置'
  $lblPath.ForeColor = [System.Drawing.Color]::FromArgb(71, 85, 105)
  $lblPath.Location = New-Object System.Drawing.Point(20, 52)
  $lblPath.AutoSize = $true
  $form.Controls.Add($lblPath)

  $txtPath = New-Object System.Windows.Forms.TextBox
  $txtPath.Location = New-Object System.Drawing.Point(22, 74)
  $txtPath.Size = New-Object System.Drawing.Size(336, 26)
  $txtPath.Text = $initialDir
  $form.Controls.Add($txtPath)

  $btnBrowse = New-Object System.Windows.Forms.Button
  $btnBrowse.Text = '浏览…'
  $btnBrowse.Location = New-Object System.Drawing.Point(366, 73)
  $btnBrowse.Size = New-Object System.Drawing.Size(80, 27)
  $btnBrowse.FlatStyle = [System.Windows.Forms.FlatStyle]::System
  $form.Controls.Add($btnBrowse)

  $chkAuto = New-Object System.Windows.Forms.CheckBox
  $chkAuto.Text = '开机自动启动桌宠'
  $chkAuto.Checked = $initialAutoStart
  $chkAuto.AutoSize = $true
  $chkAuto.Location = New-Object System.Drawing.Point(22, 108)
  $chkAuto.ForeColor = [System.Drawing.Color]::FromArgb(30, 41, 59)
  $form.Controls.Add($chkAuto)

  $lblHint = New-Object System.Windows.Forms.Label
  $lblHint.Text = '创建开始菜单与桌面快捷方式，之后可在桌宠设置中修改开机自启'
  $lblHint.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8)
  $lblHint.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
  $lblHint.Location = New-Object System.Drawing.Point(22, 138)
  $lblHint.AutoSize = $true
  $form.Controls.Add($lblHint)

  $btnCancel = New-Object System.Windows.Forms.Button
  $btnCancel.Text = '取消'
  $btnCancel.Location = New-Object System.Drawing.Point(270, 160)
  $btnCancel.Size = New-Object System.Drawing.Size(76, 28)
  $btnCancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  $form.Controls.Add($btnCancel)

  $btnInstall = New-Object System.Windows.Forms.Button
  $btnInstall.Text = '安装'
  $btnInstall.Location = New-Object System.Drawing.Point(356, 160)
  $btnInstall.Size = New-Object System.Drawing.Size(88, 28)
  $btnInstall.BackColor = [System.Drawing.Color]::FromArgb(37, 99, 235)
  $btnInstall.ForeColor = [System.Drawing.Color]::White
  $btnInstall.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
  $btnInstall.FlatAppearance.BorderSize = 0
  $form.Controls.Add($btnInstall)
  $form.AcceptButton = $btnInstall
  $form.CancelButton = $btnCancel

  $script:dlgForm = $form
  $script:dlgTxt = $txtPath
  $script:dlgChk = $chkAuto
  $script:dialogResult = @{ ok = $false; dir = ''; autoStart = $initialAutoStart }
  $btnBrowse.Add_Click({ Invoke-DialogBrowse })
  $btnInstall.Add_Click({ Invoke-DialogInstall })
  [void]$form.ShowDialog()
  $form.Dispose()
  return $script:dialogResult
}

try {
  foreach($f in @('pet.ps1', 'launcher.cs', 'uninstall.ps1')){
    if(-not (Test-Path (Join-Path $srcDir $f))){ throw ('缺少文件：' + $f) }
  }
  $indexSrc = Join-Path $repoRoot 'index.html'
  if(-not (Test-Path $indexSrc)){ throw '缺少 index.html，请先在项目根目录执行构建' }

  $initialDir = $defaultDir
  if($InstallDir){ $initialDir = $InstallDir } else {
    $prev = Get-ExistingInstallDir
    if($prev){ $initialDir = $prev }
  }
  $autoStart = -not $NoAutoStart
  if($Interactive){
    $initialAuto = Get-DefaultAutoStart
    if($NoAutoStart){ $initialAuto = $false }
    $dlg = Show-InstallerDialog $initialDir $initialAuto
    if(-not $dlg.ok){ exit 0 }
    $InstallDir = $dlg.dir
    $autoStart = [bool]$dlg.autoStart
  } elseif(-not $InstallDir){
    $InstallDir = $initialDir
  }
  $InstallDir = [IO.Path]::GetFullPath($InstallDir)

  Write-Host '安装盯盘桌宠…'

  # 结束正在运行的旧实例
  try {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.ProcessId -ne $PID -and ($_.Name -eq 'DingPaiTaiPet.exe' -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match '-File\s+(?:"[^"]*\\pet\.ps1"|\S*\\pet\.ps1)(?:\s|$)'))
    } | ForEach-Object {
      try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
    }
  } catch {}

  if(-not (Test-Path -LiteralPath $InstallDir)){ [void](New-Item -ItemType Directory -Path $InstallDir -Force) }

  # 图标
  $icoPath = Join-Path $InstallDir 'icon.ico'
  $hasIcon = $false
  try {
    Add-Type -AssemblyName System.Drawing
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $orange = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 188, 99))
    $dark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 58, 42, 31))
    $pink = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(230, 255, 154, 162))
    $g.FillPolygon($orange, [System.Drawing.Point[]]@((New-Object System.Drawing.Point(5, 15)), (New-Object System.Drawing.Point(7, 3)), (New-Object System.Drawing.Point(15, 9))))
    $g.FillPolygon($orange, [System.Drawing.Point[]]@((New-Object System.Drawing.Point(27, 15)), (New-Object System.Drawing.Point(25, 3)), (New-Object System.Drawing.Point(17, 9))))
    $g.FillEllipse($orange, 3, 8, 26, 22)
    $g.FillEllipse($pink, 7, 20, 6, 4)
    $g.FillEllipse($pink, 19, 20, 6, 4)
    $g.FillEllipse($dark, 10, 14, 4, 5)
    $g.FillEllipse($dark, 18, 14, 4, 5)
    $orange.Dispose(); $dark.Dispose(); $pink.Dispose(); $g.Dispose()
    $hicon = $bmp.GetHicon()
    $ico = [System.Drawing.Icon]::FromHandle($hicon)
    $fs = [IO.File]::Open($icoPath, [IO.FileMode]::Create)
    try { $ico.Save($fs) } finally { $fs.Close() }
    $hasIcon = (Test-Path $icoPath)
    $ico.Dispose(); $bmp.Dispose()
  } catch { $hasIcon = $false }

  # 编译启动器
  $csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if(-not (Test-Path $csc)){ $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe' }
  if(-not (Test-Path $csc)){ throw '未找到 .NET 编译器 csc.exe' }
  $exePath = Join-Path $InstallDir 'DingPaiTaiPet.exe'
  Remove-Item -LiteralPath $exePath -Force -ErrorAction SilentlyContinue
  Copy-Item -LiteralPath (Join-Path $srcDir 'launcher.cs') -Destination (Join-Path $InstallDir 'launcher.cs') -Force
  Push-Location $InstallDir
  try {
    $cscArgs = @('/nologo', '/target:winexe', '/optimize+', '/r:System.Windows.Forms.dll')
    if($hasIcon){ $cscArgs += '/win32icon:icon.ico' }
    $cscArgs += @('/out:DingPaiTaiPet.exe', 'launcher.cs')
    & $csc @cscArgs | Out-Null
    if($LASTEXITCODE -ne 0 -or -not (Test-Path $exePath)){ throw '启动器编译失败' }
  } finally {
    Pop-Location
    Remove-Item -LiteralPath (Join-Path $InstallDir 'launcher.cs') -Force -ErrorAction SilentlyContinue
  }

  Copy-Item -LiteralPath (Join-Path $srcDir 'pet.ps1') -Destination (Join-Path $InstallDir 'pet.ps1') -Force
  Copy-Item -LiteralPath (Join-Path $srcDir 'uninstall.ps1') -Destination (Join-Path $InstallDir 'uninstall.ps1') -Force
  Copy-Item -LiteralPath $indexSrc -Destination (Join-Path $InstallDir 'index.html') -Force

  # 快捷方式
  if(-not $SkipShortcuts){
    $ws = New-Object -ComObject WScript.Shell
    $iconLoc = $exePath + ',0'
    foreach($lnkDir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))){
      if(-not $lnkDir -or -not (Test-Path $lnkDir)){ continue }
      $lnk = Join-Path $lnkDir '盯盘桌宠.lnk'
      $sc = $ws.CreateShortcut($lnk)
      $sc.TargetPath = $exePath
      $sc.WorkingDirectory = $InstallDir
      $sc.IconLocation = $iconLoc
      $sc.Description = '盯盘桌宠'
      $sc.Save()
    }
  }

  # 开机自启
  if(-not $SkipAutoStart){
    if($autoStart){
      Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'DingPaiTaiPet' -Value ('"' + $exePath + '"')
    } else {
      Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'DingPaiTaiPet' -ErrorAction SilentlyContinue
    }
    $dataDir = Join-Path $env:LOCALAPPDATA 'DingPaiTai'
    if(-not (Test-Path $dataDir)){ [void](New-Item -ItemType Directory -Path $dataDir -Force) }
    $settingsPath = Join-Path $dataDir 'settings.json'
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $sj = $null
    if(Test-Path $settingsPath){
      try { $sj = Get-Content $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $sj = $null }
    }
    if($sj){
      $sj | Add-Member -NotePropertyName autoStart -NotePropertyValue $autoStart -Force
      [IO.File]::WriteAllText($settingsPath, ($sj | ConvertTo-Json -Depth 8), $utf8)
    } elseif($autoStart){
      [IO.File]::WriteAllText($settingsPath, '{"autoStart":true}', $utf8)
    }
  }

  # 卸载信息（Windows 设置 → 应用）
  if(-not $SkipRegistry){
    $unKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DingPaiTai'
    if(-not (Test-Path $unKey)){ [void](New-Item -Path $unKey -Force) }
    Set-ItemProperty -Path $unKey -Name 'DisplayName' -Value '盯盘桌宠'
    Set-ItemProperty -Path $unKey -Name 'DisplayVersion' -Value $version
    Set-ItemProperty -Path $unKey -Name 'InstallLocation' -Value $InstallDir
    Set-ItemProperty -Path $unKey -Name 'DisplayIcon' -Value ($exePath + ',0')
    Set-ItemProperty -Path $unKey -Name 'UninstallString' -Value ('powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $InstallDir 'uninstall.ps1') + '"')
    Set-ItemProperty -Path $unKey -Name 'NoModify' -Value 1 -Type DWord
    Set-ItemProperty -Path $unKey -Name 'NoRepair' -Value 1 -Type DWord
  }

  $autoText = '未修改'
  if(-not $SkipAutoStart){
    if($autoStart){ $autoText = '已开启' } else { $autoText = '已关闭' }
  }
  Write-Host ('安装位置：' + $InstallDir)
  if(-not $SkipShortcuts){ Write-Host '已创建开始菜单和桌面快捷方式' }
  if(-not $SkipAutoStart){ Write-Host ('开机自启：' + $autoText) }
  if(-not $SkipRegistry){ Write-Host '已注册卸载入口' }
  Write-Host '安装完成'

  if($Interactive){
    $msg = '安装完成' + "`n`n" + '安装位置：' + $InstallDir + "`n" + '开机自启：' + $autoText
    [void][System.Windows.Forms.MessageBox]::Show($msg, '安装盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
  }

  if(-not $NoLaunch){
    Start-Process -FilePath $exePath
  }
} catch {
  $msg = '安装失败：' + $_.Exception.Message
  if($Interactive){
    try {
      Add-Type -AssemblyName System.Windows.Forms
      [void][System.Windows.Forms.MessageBox]::Show($msg, '安装盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    } catch {}
  } else {
    Write-Host $msg -ForegroundColor Red
  }
  exit 1
}
