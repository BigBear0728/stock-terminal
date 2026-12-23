param(
  [string]$InstallDir = '',
  [switch]$NoLaunch,
  [switch]$SkipShortcuts,
  [switch]$SkipRegistry,
  [switch]$SkipAutoStart
)

$ErrorActionPreference = 'Stop'
$srcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $srcDir
if(-not $InstallDir){ $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\DingPaiTai' }
$InstallDir = [IO.Path]::GetFullPath($InstallDir)

$version = '2.0.1'
try {
  $pkg = Join-Path $repoRoot 'package.json'
  if(Test-Path $pkg){ $version = [string](Get-Content $pkg -Raw -Encoding UTF8 | ConvertFrom-Json).version }
} catch {}

foreach($f in @('pet.ps1', 'launcher.cs', 'uninstall.ps1')){
  if(-not (Test-Path (Join-Path $srcDir $f))){ throw ('缺少文件：' + $f) }
}
$indexSrc = Join-Path $repoRoot 'index.html'
if(-not (Test-Path $indexSrc)){ throw '缺少 index.html，请先在项目根目录执行构建' }

Write-Host '安装盯盘桌宠…'

# 结束正在运行的旧实例
try {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -eq 'DingPaiTaiPet.exe' -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match 'pet\.ps1')
  } | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
} catch {}

if(-not (Test-Path $InstallDir)){ [void](New-Item -ItemType Directory -Path $InstallDir -Force) }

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
  Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'DingPaiTaiPet' -Value ('"' + $exePath + '"')
  $dataDir = Join-Path $env:LOCALAPPDATA 'DingPaiTai'
  if(-not (Test-Path $dataDir)){ [void](New-Item -ItemType Directory -Path $dataDir -Force) }
  $settingsPath = Join-Path $dataDir 'settings.json'
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $sj = $null
  if(Test-Path $settingsPath){
    try { $sj = Get-Content $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $sj = $null }
  }
  if($sj){
    $sj | Add-Member -NotePropertyName autoStart -NotePropertyValue $true -Force
    [IO.File]::WriteAllText($settingsPath, ($sj | ConvertTo-Json -Depth 8), $utf8)
  } else {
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

Write-Host ('安装位置：' + $InstallDir)
if(-not $SkipShortcuts){ Write-Host '已创建开始菜单和桌面快捷方式' }
if(-not $SkipAutoStart){ Write-Host '已开启开机自启' }
if(-not $SkipRegistry){ Write-Host '已注册卸载入口' }
Write-Host '安装完成'

if(-not $NoLaunch){
  Start-Process -FilePath $exePath
}
