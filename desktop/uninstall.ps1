param(
  [switch]$Silent,
  [switch]$RemoveData,
  [switch]$KeepData
)

$ErrorActionPreference = 'SilentlyContinue'
$dir = [IO.Path]::GetFullPath($PSScriptRoot)
$removeData = [bool]$RemoveData
try { Add-Type -AssemblyName System.Windows.Forms } catch {}

if(-not $Silent){
  $r = [System.Windows.Forms.MessageBox]::Show('卸载盯盘桌宠？', '盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question)
  if($r -ne [System.Windows.Forms.DialogResult]::Yes){ exit 0 }
  if(-not $KeepData){
    $r2 = [System.Windows.Forms.MessageBox]::Show('同时删除本机自选、持仓与设置数据？', '盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question)
    if($r2 -eq [System.Windows.Forms.DialogResult]::Yes){ $removeData = $true }
  }
}

try {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and ($_.Name -eq 'DingPaiTaiPet.exe' -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match '-File\s+(?:"[^"]*\\pet\.ps1"|\S*\\pet\.ps1)(?:\s|$)'))
  } | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
} catch {}

foreach($lnkDir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))){
  if(-not $lnkDir){ continue }
  $lnk = Join-Path $lnkDir '盯盘桌宠.lnk'
  if(Test-Path -LiteralPath $lnk){ Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue }
}
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'DingPaiTaiPet' -ErrorAction SilentlyContinue
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DingPaiTai' -Recurse -Force -ErrorAction SilentlyContinue

if($removeData){
  $dataDir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'DingPaiTai'))
  $appData = [IO.Path]::GetFullPath($env:LOCALAPPDATA)
  if($dataDir.StartsWith($appData + '\') -and $dataDir -ne $appData){
    Remove-Item -LiteralPath $dataDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$target = $dir
$root = [IO.Path]::GetPathRoot($target)
if($target -and $target -ne $root){
  Set-Location $env:TEMP
  $safe = $target.Replace("'", "''")
  $argStr = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 800; Remove-Item -LiteralPath ''' + $safe + ''' -Recurse -Force -ErrorAction SilentlyContinue"'
  Start-Process -FilePath 'powershell.exe' -ArgumentList $argStr -WindowStyle Hidden
}

if(-not $Silent){
  [System.Windows.Forms.MessageBox]::Show('已卸载盯盘桌宠。', '盯盘桌宠', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
}
