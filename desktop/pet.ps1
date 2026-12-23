param(
  [switch]$FetchLoop,
  [switch]$FetchOnce,
  [switch]$BridgeLoop,
  [string]$DataFile = '',
  [string]$ConfigFile = '',
  [string]$AccountFile = '',
  [int]$Port = 17321,
  [double]$AutoClose = 0,
  [string]$Shot = ''
)

# ==================== 盯盘桌宠（Windows 独立桌面小工具） ====================
# 运行环境：Windows PowerShell 5.1（系统自带，无需安装任何依赖）
# 玩法：双击「启动桌宠.bat」；拖动移动，点击说话，右键菜单可编辑配置 / 打开盯盘台 / 退出
# 架构：本脚本承担三个角色
#   1) -FetchLoop 拉数据模式：隐藏子进程循环拉取腾讯行情 + 东财涨跌分布 / 涨跌停，写入临时 JSON
#   2) -BridgeLoop 账户桥接模式：监听本机 127.0.0.1:17321，接收盯盘台页面推送的当前账户自选 / 持仓，写入 pet-account.json
#   3) 默认 UI 模式：WPF 透明置顶窗口，读临时 JSON 渲染桌宠、自选/持仓、大盘情绪与提醒气泡
# ====================

$script:RootDir = $PSScriptRoot
if(-not $script:RootDir){ $script:RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
if(-not $DataFile){ $DataFile = Join-Path $env:TEMP 'dingpantai-pet-data.json' }
if(-not $ConfigFile){ $ConfigFile = Join-Path $script:RootDir 'pet-config.json' }
if(-not $AccountFile){ $AccountFile = Join-Path $script:RootDir 'pet-account.json' }
$script:dataFile = $DataFile
$script:configPath = $ConfigFile
$script:accountPath = $AccountFile
$script:statePath = Join-Path $script:RootDir 'pet-state.json'

# 让 TLS 1.2 可用（老系统默认可能没有）
try {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {}

# ==================== 配置 ====================
function Get-DefaultConfig {
  return @{
    interval = 3
    sentimentEvery = 15
    alertPercent = 2.0
    watchlist = @(
      @{ code = '600519'; name = '贵州茅台'; cost = 0.0; qty = 0.0; alertHigh = 0.0; alertLow = 0.0 },
      @{ code = '300750'; name = '宁德时代'; cost = 0.0; qty = 0.0; alertHigh = 0.0; alertLow = 0.0 },
      @{ code = '510300'; name = '沪深300ETF'; cost = 0.0; qty = 0.0; alertHigh = 0.0; alertLow = 0.0 }
    )
    indexes = @(
      @{ code = 'sh000001'; name = '上证' },
      @{ code = 'sz399001'; name = '深证' },
      @{ code = 'sz399006'; name = '创业板' }
    )
  }
}

function ConvertTo-PlainCode([string]$code){
  $c = ($code + '').Trim().ToLower()
  $c = $c -replace '^(sh|sz|bj)', ''
  return $c
}

function Read-PetConfig([string]$path){
  $def = Get-DefaultConfig
  if(-not (Test-Path $path)){ return $def }
  try {
    $raw = [IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    $j = ConvertFrom-Json $raw
    if($j.interval){ $v = [int]$j.interval; if($v -ge 1){ $def.interval = $v } }
    if($j.sentimentEvery){ $v = [int]$j.sentimentEvery; if($v -ge 5){ $def.sentimentEvery = $v } }
    if($j.alertPercent){ $v = [double]$j.alertPercent; if($v -gt 0){ $def.alertPercent = $v } }
    if($j.watchlist){
      $list = @()
      foreach($w in @($j.watchlist)){
        if(-not $w.code){ continue }
        $list += @{
          code = ConvertTo-PlainCode ([string]$w.code)
          name = [string]($w.name)
          cost = [double]($w.cost)
          qty = [double]($w.qty)
          alertHigh = [double]($w.alertHigh)
          alertLow = [double]($w.alertLow)
        }
      }
      if($list.Count -gt 0){ $def.watchlist = $list }
    }
    if($j.indexes){
      $list = @()
      foreach($w in @($j.indexes)){
        if(-not $w.code){ continue }
        $list += @{ code = (ConvertTo-IndexCode ([string]$w.code)); name = [string]($w.name) }
      }
      if($list.Count -gt 0){ $def.indexes = $list }
    }
  } catch {}
  return $def
}

function Write-DefaultConfig([string]$path){
  try {
    $def = Get-DefaultConfig
    $text = ConvertTo-Json -InputObject $def -Depth 6
    [IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

function ConvertTo-IndexCode([string]$code){
  $c = ($code + '').Trim().ToLower()
  if($c -match '^(sh|sz|bj)\d{6}$'){ return $c }
  if($c -match '^\d{6}$'){
    if($c -match '^399'){ return 'sz' + $c }
    if($c -match '^(8|4)'){ return 'bj' + $c }
    return 'sh' + $c
  }
  return $c
}

function ConvertTo-TxCode([string]$code){
  $c = ($code + '').Trim().ToLower()
  if($c -match '^(sh|sz|bj)\d{6}$'){ return $c }
  if($c -notmatch '^\d{6}$'){ return $c }
  if($c -match '^(5|6|9|68)'){ return 'sh' + $c }
  if($c -match '^(4|8|92)'){ return 'bj' + $c }
  return 'sz' + $c
}

# ==================== 网络与解析（供 -FetchLoop 使用） ====================
function Invoke-WebText([string]$url, [string]$encName, [int]$timeoutMs){
  $req = [System.Net.HttpWebRequest]::Create($url)
  $req.UserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36'
  $req.Accept = '*/*'
  $req.Timeout = $timeoutMs
  $req.ReadWriteTimeout = $timeoutMs
  $req.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
  if($url -match 'qt\.gtimg\.cn'){ $req.Referer = 'https://gu.qq.com/' }
  elseif($url -match 'eastmoney'){ $req.Referer = 'https://quote.eastmoney.com/' }
  $resp = $req.GetResponse()
  try {
    $stream = $resp.GetResponseStream()
    $ms = New-Object IO.MemoryStream
    try { $stream.CopyTo($ms); $bytes = $ms.ToArray() } finally { $ms.Dispose() }
  } finally { $resp.Close() }
  if($encName -eq 'gbk'){ return [System.Text.Encoding]::GetEncoding('GBK').GetString($bytes) }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Get-JsonText([string]$s){
  if(-not $s){ return '' }
  $i = $s.IndexOf('{')
  $j = $s.LastIndexOf('}')
  if($i -lt 0 -or $j -le $i){ return $s }
  return $s.Substring($i, $j - $i + 1)
}

function To-Num($v){
  if($null -eq $v){ return 0.0 }
  $d = 0.0
  if([double]::TryParse([string]$v, [ref]$d)){ return $d }
  return 0.0
}

function Parse-TxQuotes([string]$text){
  $map = @{}
  if(-not $text){ return $map }
  foreach($line in ($text -split '[\r\n;]+')){
    $s = $line.Trim()
    if(-not $s){ continue }
    $m = [regex]::Match($s, 'v_([a-z]{2}\d{6})="([^"]*)"')
    if(-not $m.Success){ continue }
    $tx = $m.Groups[1].Value
    $a = $m.Groups[2].Value.Split('~')
    if($a.Length -lt 38){ continue }
    $map[$tx] = @{
      tx = $tx
      code = [string]$a[2]
      name = [string]$a[1]
      price = To-Num $a[3]
      pre = To-Num $a[4]
      open = To-Num $a[5]
      chg = To-Num $a[31]
      pct = To-Num $a[32]
      high = To-Num $a[33]
      low = To-Num $a[34]
      amt = To-Num $a[37]
      time = [string]$a[30]
    }
  }
  return $map
}

function Fetch-Breadth {
  try {
    $t = Invoke-WebText 'https://push2ex.eastmoney.com/getTopicZDFenBu?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt' 'utf8' 4500
    $j = ConvertFrom-Json (Get-JsonText $t)
    if(-not $j.data){ return $null }
    $up = 0; $flat = 0; $down = 0
    foreach($o in @($j.data.fenbu)){
      if(-not $o){ continue }
      foreach($p in $o.PSObject.Properties){
        $n = 0
        if([int]::TryParse($p.Name, [ref]$n)){
          $c = 0
          if([int]::TryParse([string]$p.Value, [ref]$c)){
            if($n -gt 0){ $up += $c } elseif($n -lt 0){ $down += $c } else { $flat += $c }
          }
        }
      }
    }
    return @{ up = $up; flat = $flat; down = $down }
  } catch { return $null }
}

function Fetch-LimitCount([string]$kind){
  try {
    $d = (Get-Date).ToString('yyyyMMdd')
    if($kind -eq 'zt'){
      $u = "https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1&date=$d&sort=fbt:asc"
    } else {
      $u = "https://push2ex.eastmoney.com/getTopicDTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1&date=$d&sort=fund:asc"
    }
    $t = Invoke-WebText $u 'utf8' 4500
    $j = ConvertFrom-Json (Get-JsonText $t)
    if($j.data){ return [int]$j.data.tc }
    return $null
  } catch { return $null }
}

function Write-DataJson([string]$path, $obj){
  try {
    $json = ConvertTo-Json -InputObject $obj -Depth 6 -Compress
    $tmp = $path + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $path){ [IO.File]::Delete($path) }
    [IO.File]::Move($tmp, $path)
  } catch {}
}

# ==================== 本机账户桥接（接收盯盘台页面推送的当前账户数据） ====================
function Find-Bytes([byte[]]$bytes, [int]$start, [byte[]]$pattern){
  $last = $bytes.Length - $pattern.Length
  for($i = $start; $i -le $last; $i++){
    $ok = $true
    for($j = 0; $j -lt $pattern.Length; $j++){
      if($bytes[$i + $j] -ne $pattern[$j]){ $ok = $false; break }
    }
    if($ok){ return $i }
  }
  return -1
}

function Send-BridgeResponse($stream, [int]$code, [string]$status, [string]$json){
  try {
    $body = [System.Text.Encoding]::UTF8.GetBytes($json)
    $head = "HTTP/1.1 $code $status`r`n" +
      "Content-Type: application/json; charset=utf-8`r`n" +
      "Access-Control-Allow-Origin: *`r`n" +
      "Access-Control-Allow-Methods: POST, GET, OPTIONS`r`n" +
      "Access-Control-Allow-Headers: Content-Type`r`n" +
      "Access-Control-Allow-Private-Network: true`r`n" +
      "Cache-Control: no-store`r`n" +
      "Content-Length: " + $body.Length + "`r`n" +
      "Connection: close`r`n`r`n"
    $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream.Write($hb, 0, $hb.Length)
    if($body.Length -gt 0){ $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
  } catch {}
}

function Read-BridgeRequest($stream){
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $sep = [byte[]]@(13, 10, 13, 10)
  $headEnd = -1
  $checked = 0
  while($true){
    $n = $stream.Read($buf, 0, $buf.Length)
    if($n -le 0){ break }
    $ms.Write($buf, 0, $n)
    if($ms.Length -gt 300000){ break }
    $arr = $ms.ToArray()
    $s = [Math]::Max(0, $checked - 3)
    $pos = Find-Bytes $arr $s $sep
    if($pos -ge 0){ $headEnd = $pos; break }
    $checked = $arr.Length
  }
  if($headEnd -lt 0){ return $null }
  $all = $ms.ToArray()
  $headText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headEnd)
  $lines = $headText -split '[\r\n]+'
  if($lines.Length -lt 1){ return $null }
  $parts = $lines[0].Trim() -split ' '
  if($parts.Length -lt 2){ return $null }
  $method = $parts[0].ToUpper()
  $path = ($parts[1] -split '\?')[0]
  $contentLength = 0
  for($i = 1; $i -lt $lines.Length; $i++){
    $ln = $lines[$i]
    $idx = $ln.IndexOf(':')
    if($idx -gt 0){
      $k = $ln.Substring(0, $idx).Trim().ToLower()
      if($k -eq 'content-length'){
        $v = 0
        if([int]::TryParse($ln.Substring($idx + 1).Trim(), [ref]$v)){ $contentLength = $v }
      }
    }
  }
  if($contentLength -lt 0 -or $contentLength -gt 262144){
    return @{ method = $method; path = $path; body = ''; tooBig = $true }
  }
  $bodyStart = $headEnd + 4
  $ms.Position = $ms.Length
  while(($ms.Length - $bodyStart) -lt $contentLength){
    $n = $stream.Read($buf, 0, $buf.Length)
    if($n -le 0){ break }
    $ms.Write($buf, 0, $n)
  }
  $all = $ms.ToArray()
  $avail = [Math]::Min($contentLength, [Math]::Max(0, $all.Length - $bodyStart))
  $body = ''
  if($avail -gt 0){ $body = [System.Text.Encoding]::UTF8.GetString($all, $bodyStart, $avail) }
  return @{ method = $method; path = $path; body = $body; tooBig = $false }
}

function Save-AccountPayload([string]$path, [string]$body){
  try {
    if(-not $body){ return $false }
    $j = ConvertFrom-Json $body
    if(-not $j){ return $false }
    $wl = @()
    foreach($w in @($j.watchlist)){
      if(-not $w){ continue }
      $c = ([string]$w.code).Trim()
      if($c -notmatch '^\d{6}$'){ continue }
      $nm = ([string]$w.name).Trim()
      if($nm.Length -gt 24){ $nm = $nm.Substring(0, 24) }
      $wl += @{ code = $c; name = $nm }
      if($wl.Count -ge 60){ break }
    }
    if($wl.Count -le 0){ return $false }
    $hold = @{}
    if($j.holdings){
      foreach($p in $j.holdings.PSObject.Properties){
        if($p.Name -notmatch '^\d{6}$'){ continue }
        $qty = To-Num $p.Value.qty
        $cost = To-Num $p.Value.cost
        if($qty -gt 0){ $hold[$p.Name] = @{ qty = $qty; cost = $cost } }
      }
    }
    $user = ([string]$j.user).Trim()
    if($user.Length -gt 20){ $user = $user.Substring(0, 20) }
    $acct = @{
      at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      user = $user
      watchlist = $wl
      holdings = $hold
      cash = (To-Num $j.cash)
    }
    $json = ConvertTo-Json -InputObject $acct -Depth 6 -Compress
    $tmp = $path + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $path){ [IO.File]::Delete($path) }
    [IO.File]::Move($tmp, $path)
    return $true
  } catch { return $false }
}

function Run-BridgeLoop([string]$AccountFile, [int]$Port){
  $listener = $null
  $tries = 0
  while(-not $listener -and $tries -lt 5){
    try {
      $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
      $listener.Start()
    } catch {
      $listener = $null
      $tries++
      Start-Sleep -Milliseconds 800
    }
  }
  if(-not $listener){ exit 0 }
  while($true){
    $client = $null
    try {
      $client = $listener.AcceptTcpClient()
      $stream = $client.GetStream()
      $stream.ReadTimeout = 3000
      $stream.WriteTimeout = 3000
      $req = Read-BridgeRequest $stream
      if($req){
        if($req.tooBig){
          Send-BridgeResponse $stream 413 'Payload Too Large' '{"ok":false,"error":"too_large"}'
        } elseif($req.method -eq 'OPTIONS'){
          Send-BridgeResponse $stream 204 'No Content' ''
        } elseif($req.method -eq 'POST' -and ($req.path -eq '/sync' -or $req.path -eq '/')){
          if(Save-AccountPayload $AccountFile $req.body){
            Send-BridgeResponse $stream 200 'OK' '{"ok":true}'
          } else {
            Send-BridgeResponse $stream 400 'Bad Request' '{"ok":false,"error":"bad_payload"}'
          }
        } elseif($req.method -eq 'GET' -and $req.path -eq '/ping'){
          Send-BridgeResponse $stream 200 'OK' '{"ok":true,"app":"dingpantai-pet"}'
        } else {
          Send-BridgeResponse $stream 404 'Not Found' '{"ok":false,"error":"not_found"}'
        }
      }
    } catch {
    } finally {
      try { if($client){ $client.Close() } } catch {}
    }
  }
}

function Run-FetchLoop {
  param([string]$DataFile, [string]$ConfigFile, [string]$AccountFile = '', [switch]$Once)
  $lastSentAt = [DateTime]::MinValue
  $breadth = $null
  $limits = $null
  while($true){
    $started = Get-Date
    $cfg = Read-PetConfig $ConfigFile
    $interval = 3
    if($cfg.interval -and [int]$cfg.interval -ge 1){ $interval = [int]$cfg.interval }
    $sentEvery = 15
    if($cfg.sentimentEvery -and [int]$cfg.sentimentEvery -ge 5){ $sentEvery = [int]$cfg.sentimentEvery }

    $watch = @($cfg.watchlist)
    $idx = @($cfg.indexes)
    # 有账户同步文件时，按账户的自选 / 持仓拉取行情（与界面展示保持一致）
    if($AccountFile -and (Test-Path $AccountFile)){
      try {
        $aj = ConvertFrom-Json ([IO.File]::ReadAllText($AccountFile, [System.Text.Encoding]::UTF8))
        if($aj -and $aj.watchlist){
          $aw = @()
          $aseen = @{}
          foreach($w in @($aj.watchlist)){
            if(-not $w){ continue }
            $c = ConvertTo-PlainCode ([string]$w.code)
            if($c -notmatch '^\d{6}$' -or $aseen.ContainsKey($c)){ continue }
            $aseen[$c] = $true
            $nm = [string]$w.name
            if(-not $nm -or $nm -eq $c){ $nm = $c }
            $aw += @{ code = $c; name = $nm }
            if($aw.Count -ge 60){ break }
          }
          if($aj.holdings -and $aw.Count -lt 60){
            foreach($p in $aj.holdings.PSObject.Properties){
              $c = [string]$p.Name
              if($c -notmatch '^\d{6}$' -or $aseen.ContainsKey($c)){ continue }
              if((To-Num $p.Value.qty) -le 0){ continue }
              $aseen[$c] = $true
              $aw += @{ code = $c; name = $c }
              if($aw.Count -ge 60){ break }
            }
          }
          if($aw.Count -gt 0){ $watch = $aw }
        }
      } catch {}
    }
    $txList = @()
    foreach($w in $idx){ if($w.code){ $txList += (ConvertTo-IndexCode ([string]$w.code)) } }
    foreach($w in $watch){ if($w.code){ $txList += (ConvertTo-TxCode (ConvertTo-PlainCode ([string]$w.code))) } }

    $out = @{
      at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      ok = $false
      quotes = @()
      indexes = @()
      breadth = $breadth
      limits = $limits
    }

    if($txList.Count -gt 0){
      try {
        $uniq = @($txList | Select-Object -Unique)
        $raw = Invoke-WebText ('https://qt.gtimg.cn/q=' + ($uniq -join ',')) 'gbk' 4500
        $map = Parse-TxQuotes $raw
        $qlist = @()
        foreach($w in $watch){
          $tx = ConvertTo-TxCode (ConvertTo-PlainCode ([string]$w.code))
          if($map.ContainsKey($tx)){
            $it = $map[$tx]
            $nm = [string]$w.name
            if(-not $nm -or $nm -eq [string]$it.code){ $nm = $it.name }
            $qlist += @{
              code = $it.code; tx = $tx; name = $nm; price = $it.price; pre = $it.pre
              pct = $it.pct; chg = $it.chg; high = $it.high; low = $it.low; amt = $it.amt; time = $it.time
            }
          }
        }
        $ilist = @()
        foreach($w in $idx){
          $key = ConvertTo-IndexCode ([string]$w.code)
          $tx = ConvertTo-TxCode $key
          if($map.ContainsKey($tx)){
            $it = $map[$tx]
            $nm = [string]$w.name
            if(-not $nm){ $nm = $it.name }
            $ilist += @{ code = $key; name = $nm; price = $it.price; pct = $it.pct; chg = $it.chg }
          }
        }
        $out.quotes = $qlist
        $out.indexes = $ilist
        $out.ok = $true
      } catch {
        $out.error = $_.Exception.Message
      }
    }

    # 先写行情（界面尽快出数），情绪数据随后补写
    Write-DataJson $DataFile $out

    $now = Get-Date
    if(($now - $lastSentAt).TotalSeconds -ge $sentEvery){
      $lastSentAt = $now
      $b = Fetch-Breadth
      if($b){ $breadth = $b }
      $zt = Fetch-LimitCount 'zt'
      $dt = Fetch-LimitCount 'dt'
      if($null -ne $zt -or $null -ne $dt){ $limits = @{ zt = $zt; dt = $dt } }
      $out.breadth = $breadth
      $out.limits = $limits
      Write-DataJson $DataFile $out
    }

    if($Once){ break }
    $elapsed = ((Get-Date) - $started).TotalSeconds
    $sleep = [Math]::Max(1, $interval - $elapsed)
    Start-Sleep -Milliseconds ([int]($sleep * 1000))
  }
}

if($FetchLoop){
  Run-FetchLoop -DataFile $DataFile -ConfigFile $ConfigFile -AccountFile $AccountFile -Once:$FetchOnce
  exit 0
}
if($FetchOnce){
  Run-FetchLoop -DataFile $DataFile -ConfigFile $ConfigFile -AccountFile $AccountFile -Once:$true
  try { [IO.File]::ReadAllText($DataFile, [System.Text.Encoding]::UTF8) | Write-Output } catch {}
  exit 0
}
if($BridgeLoop){
  Run-BridgeLoop -AccountFile $AccountFile -Port $Port
  exit 0
}

# ==================== UI 模式 ====================
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# 单实例
$script:mutex = New-Object System.Threading.Mutex($false, 'Global\DingPaiTaiPetWidget')
$gotMutex = $false
try { $gotMutex = $script:mutex.WaitOne(0, $false) } catch { $gotMutex = $false }
if(-not $gotMutex){ exit 0 }

if(-not (Test-Path $script:configPath)){ Write-DefaultConfig $script:configPath }

$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="盯盘桌宠" Width="300" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize"
        FontFamily="Microsoft YaHei UI" TextOptions.TextFormattingMode="Display">
  <Window.ContextMenu>
    <ContextMenu>
      <MenuItem x:Name="MenuItemToggle" Header="收起 / 展开行情"/>
      <MenuItem x:Name="MenuItemRefresh" Header="立即刷新"/>
      <MenuItem x:Name="MenuItemReload" Header="重新载入配置"/>
      <Separator/>
      <MenuItem x:Name="MenuItemConfig" Header="编辑配置…"/>
      <MenuItem x:Name="MenuItemOpenApp" Header="打开盯盘台"/>
      <Separator/>
      <MenuItem x:Name="MenuItemExit" Header="退出桌宠"/>
    </ContextMenu>
  </Window.ContextMenu>
  <Grid Margin="12,10,12,12">
    <StackPanel>
      <Border x:Name="Bubble" Visibility="Collapsed" Background="#FFFFFF" CornerRadius="14"
              Padding="11,8" Margin="2,0,2,5" HorizontalAlignment="Center" MaxWidth="276">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.16" Color="#0F172A"/>
        </Border.Effect>
        <TextBlock x:Name="BubbleText" Foreground="#233044" FontSize="12" TextWrapping="Wrap" LineHeight="18"/>
      </Border>

      <Grid x:Name="PetRoot" Width="176" Height="142" HorizontalAlignment="Center" Background="Transparent" Cursor="Hand"
            ToolTip="拖动移动 · 点击说话 · 右键菜单">
        <Grid.RenderTransform>
          <TransformGroup>
            <ScaleTransform x:Name="PetScale" ScaleX="1" ScaleY="1" CenterX="88" CenterY="134"/>
            <TranslateTransform x:Name="PetShift" X="0" Y="0"/>
          </TransformGroup>
        </Grid.RenderTransform>
        <Canvas Width="176" Height="142">
          <Ellipse Canvas.Left="48" Canvas.Top="128" Width="80" Height="10" Fill="#140F172A"/>
          <Path Data="M 122,104 C 152,104 156,74 140,66" Stroke="#F2A94E" StrokeThickness="9" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Ellipse Canvas.Left="46" Canvas.Top="72" Width="84" Height="62" Fill="#F8BC63"/>
          <Ellipse Canvas.Left="62" Canvas.Top="88" Width="52" Height="42" Fill="#FFE8C4"/>
          <Ellipse Canvas.Left="58" Canvas.Top="120" Width="24" Height="12" Fill="#FFE8C4"/>
          <Ellipse Canvas.Left="94" Canvas.Top="120" Width="24" Height="12" Fill="#FFE8C4"/>
          <Path Data="M 40,48 L 44,10 L 76,30 Z" Fill="#F8BC63"/>
          <Path Data="M 136,48 L 132,10 L 100,30 Z" Fill="#F8BC63"/>
          <Path Data="M 48,42 L 50,20 L 68,31 Z" Fill="#FFB7B7"/>
          <Path Data="M 128,42 L 126,20 L 108,31 Z" Fill="#FFB7B7"/>
          <Ellipse Canvas.Left="32" Canvas.Top="20" Width="112" Height="90" Fill="#FBCB78"/>
          <Ellipse Canvas.Left="56" Canvas.Top="62" Width="64" Height="42" Fill="#FFF4DF" Opacity="0.95"/>
          <Ellipse Canvas.Left="40" Canvas.Top="70" Width="18" Height="10" Fill="#FF9AA2" Opacity="0.55"/>
          <Ellipse Canvas.Left="118" Canvas.Top="70" Width="18" Height="10" Fill="#FF9AA2" Opacity="0.55"/>

          <Ellipse x:Name="EyeL" Canvas.Left="58" Canvas.Top="52" Width="11" Height="14" Fill="#3A2A1F"/>
          <Ellipse x:Name="EyeR" Canvas.Left="107" Canvas.Top="52" Width="11" Height="14" Fill="#3A2A1F"/>
          <Ellipse x:Name="EyeHL" Canvas.Left="61" Canvas.Top="54" Width="4" Height="4" Fill="#FFFFFF"/>
          <Ellipse x:Name="EyeHR" Canvas.Left="110" Canvas.Top="54" Width="4" Height="4" Fill="#FFFFFF"/>

          <Path x:Name="ClosedL" Visibility="Collapsed" Data="M 56,60 Q 63,66 70,60" Stroke="#3A2A1F" StrokeThickness="3" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Path x:Name="ClosedR" Visibility="Collapsed" Data="M 106,60 Q 113,66 120,60" Stroke="#3A2A1F" StrokeThickness="3" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>

          <Path x:Name="HappyL" Visibility="Collapsed" Data="M 56,61 Q 63,52 70,61" Stroke="#3A2A1F" StrokeThickness="3.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Path x:Name="HappyR" Visibility="Collapsed" Data="M 106,61 Q 113,52 120,61" Stroke="#3A2A1F" StrokeThickness="3.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>

          <Line x:Name="BrowL" Visibility="Collapsed" X1="54" Y1="43" X2="69" Y2="48" Stroke="#3A2A1F" StrokeThickness="2.4" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Line x:Name="BrowR" Visibility="Collapsed" X1="122" Y1="43" X2="107" Y2="48" Stroke="#3A2A1F" StrokeThickness="2.4" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>

          <Ellipse x:Name="BigEyeL" Visibility="Collapsed" Canvas.Left="55" Canvas.Top="47" Width="16" Height="19" Fill="#3A2A1F"/>
          <Ellipse x:Name="BigEyeR" Visibility="Collapsed" Canvas.Left="105" Canvas.Top="47" Width="16" Height="19" Fill="#3A2A1F"/>
          <Ellipse x:Name="BigHL" Visibility="Collapsed" Canvas.Left="59" Canvas.Top="50" Width="6" Height="6" Fill="#FFFFFF"/>
          <Ellipse x:Name="BigHR" Visibility="Collapsed" Canvas.Left="109" Canvas.Top="50" Width="6" Height="6" Fill="#FFFFFF"/>

          <Path x:Name="MouthN" Data="M 78,76 Q 84,82 88,76 Q 92,82 98,76" Stroke="#7A4A22" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Path x:Name="MouthHappy" Visibility="Collapsed" Data="M 76,74 Q 88,87 100,74" Stroke="#7A4A22" StrokeThickness="2.4" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Path x:Name="MouthSad" Visibility="Collapsed" Data="M 78,82 Q 88,74 98,82" Stroke="#7A4A22" StrokeThickness="2.4" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
          <Ellipse x:Name="MouthO" Visibility="Collapsed" Canvas.Left="83" Canvas.Top="76" Width="10" Height="10" Stroke="#7A4A22" StrokeThickness="2.2" Fill="#FFE8C4"/>

          <Path x:Name="Sweat" Visibility="Collapsed" Data="M 142,34 C 147,42 147,47 142,48 C 137,47 137,42 142,34 Z" Fill="#7CC7F5" Opacity="0.9"/>
          <TextBlock x:Name="Zzz" Visibility="Collapsed" Canvas.Left="132" Canvas.Top="6" Text="z z" FontSize="13" FontWeight="Bold" Foreground="#B08968" Opacity="0.85"/>
        </Canvas>
      </Grid>

      <Border x:Name="WatchCard" Background="#F7FFFFFF" CornerRadius="14" Padding="10,8,10,7" Margin="0,2,0,0" BorderBrush="#1A94A3B8" BorderThickness="1">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.14" Color="#0F172A"/>
        </Border.Effect>
        <StackPanel>
          <Grid Margin="0,0,0,6">
            <TextBlock x:Name="WatchTitle" Text="自选 / 持仓" FontSize="10" FontWeight="Bold" Foreground="#64748B" HorizontalAlignment="Left" TextTrimming="CharacterEllipsis" Margin="0,0,64,0"/>
            <TextBlock x:Name="DataTime" Text="连接中…" FontSize="9" Foreground="#94A3B8" HorizontalAlignment="Right"/>
          </Grid>
          <ScrollViewer x:Name="WatchScroll" MaxHeight="238" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
            <StackPanel x:Name="WatchRows"/>
          </ScrollViewer>
        </StackPanel>
      </Border>

      <Border x:Name="SentCard" Background="#F7FFFFFF" CornerRadius="14" Padding="10,8,9,8" Margin="0,6,0,0" BorderBrush="#1A94A3B8" BorderThickness="1">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.14" Color="#0F172A"/>
        </Border.Effect>
        <StackPanel>
          <Grid x:Name="IdxGrid" Margin="0,0,0,6"/>
          <Border Height="1" Background="#E8EDF4" Margin="0,0,0,6"/>
          <Grid>
            <TextBlock x:Name="SentLine" Text="涨跌 --" FontSize="10" Foreground="#64748B" VerticalAlignment="Center"/>
            <Border x:Name="MoodPill" HorizontalAlignment="Right" CornerRadius="6" Padding="6,2,6,1" Background="#F1F5F9">
              <TextBlock x:Name="MoodText" Text="--" FontSize="10" FontWeight="Bold" Foreground="#64748B"/>
            </Border>
          </Grid>
        </StackPanel>
      </Border>
    </StackPanel>
  </Grid>
</Window>
'@

try {
  $xamlObj = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader ([xml]$xaml)))
} catch {
  $errFile = Join-Path $env:TEMP 'dingpantai-pet-error.log'
  try { [IO.File]::WriteAllText($errFile, "XAML load error: $($_.Exception.Message)") } catch {}
  exit 1
}
$script:win = $xamlObj
$script:win.Topmost = $true

# 颜色画刷
function New-Brush([string]$hex){
  return New-Object System.Windows.Media.SolidColorBrush(([System.Windows.Media.ColorConverter]::ConvertFromString($hex)))
}
$script:upBrush = New-Brush '#E23B2E'
$script:downBrush = New-Brush '#0A9D63'
$script:flatBrush = New-Brush '#64748B'
$script:mutedBrush = New-Brush '#94A3B8'
$script:warnBrush = New-Brush '#D97706'
$script:inkBrush = New-Brush '#0F172A'
$script:upBg = New-Brush '#FDEAE8'
$script:downBg = New-Brush '#E4F6EE'
$script:flatBg = New-Brush '#EEF2F6'
$script:rowBg = New-Brush '#F4F7FB'

# 命名元素索引
$script:namedList = @('Bubble','BubbleText','PetRoot','WatchCard','SentCard','DataTime','WatchTitle','WatchRows','IdxGrid','SentLine','MoodPill','MoodText','PetScale','PetShift','EyeL','EyeR','EyeHL','EyeHR','ClosedL','ClosedR','HappyL','HappyR','BrowL','BrowR','BigEyeL','BigEyeR','BigHL','BigHR','MouthN','MouthHappy','MouthSad','MouthO','Sweat','Zzz')
$script:els = @{}
foreach($n in $script:namedList){
  try { $script:els[$n] = $script:win.FindName($n) } catch { $script:els[$n] = $null }
}
$script:petRoot = $script:els['PetRoot']
$script:petScale = $script:els['PetScale']
$script:petShift = $script:els['PetShift']
if(-not $script:petScale -or -not $script:petShift){
  try {
    $script:petScale = $script:petRoot.RenderTransform.Children[0]
    $script:petShift = $script:petRoot.RenderTransform.Children[1]
  } catch {}
}

# 运行时状态
$script:cfg = Read-PetConfig $script:configPath
$script:watchRefs = @{}
$script:idxRefs = @()
$script:anchorBottom = $false
$script:faceMode = ''
$script:baseMood = 'normal'
$script:blink = $false
$script:blinkUntil = [DateTime]::MinValue
$script:nextBlink = (Get-Date).AddSeconds(3)
$script:alertUntil = [DateTime]::MinValue
$script:bubbleVisible = $false
$script:bubbleUntil = [DateTime]::MinValue
$script:bubbleQueue = New-Object System.Collections.ArrayList
$script:cooldowns = @{}
$script:priceHist = @{}
$script:lastData = $null
$script:dataMtime = [DateTime]::MinValue
$script:collapsed = $false
$script:placed = $false
$script:fetcher = $null
$script:bridge = $null
$script:acctUser = ''
$script:usingAcct = $false
$script:effWatch = @()
$script:acctSig = ''
$script:acctMtime = [DateTime]::MinValue
$script:acctAnnounced = $false

# ==================== 工具 ====================
function Set-Text($el, [string]$text){
  if($el -and $el.Text -ne $text){ $el.Text = $text }
}
function Format-Pct([double]$v){
  if([double]::IsNaN($v)){ return '--' }
  $sign = ''
  if($v -gt 0.0001){ $sign = '+' } elseif($v -lt -0.0001){ $sign = '-' }
  return $sign + [Math]::Abs($v).ToString('0.00') + '%'
}
function Format-Price([double]$v, [string]$code){
  if([double]::IsNaN($v) -or $v -le 0){ return '--' }
  if($code -and ($code -match '^(5\d{5}|1[5-8]\d{4})$')){ return $v.ToString('0.000') }
  return $v.ToString('0.00')
}
function Set-Vis([string]$name, [string]$v){
  $el = $script:els[$name]
  if($el){ $el.Visibility = $v }
}

# ==================== 桌宠表情 ====================
function Apply-Face {
  $mode = $script:baseMood
  if((Get-Date) -lt $script:alertUntil){ $mode = 'alert' }
  elseif($script:blink -and $mode -ne 'sleep'){ $mode = 'blink' }
  if($script:faceMode -eq $mode){ return }
  $script:faceMode = $mode
  $variant = @('EyeL','EyeR','EyeHL','EyeHR','ClosedL','ClosedR','HappyL','HappyR','BrowL','BrowR','BigEyeL','BigEyeR','BigHL','BigHR','MouthN','MouthHappy','MouthSad','MouthO','Sweat','Zzz')
  foreach($n in $variant){ Set-Vis $n 'Collapsed' }
  $toShow = @()
  if($mode -eq 'normal'){ $toShow = @('EyeL','EyeR','EyeHL','EyeHR','MouthN') }
  elseif($mode -eq 'blink'){ $toShow = @('ClosedL','ClosedR','MouthN') }
  elseif($mode -eq 'happy'){ $toShow = @('HappyL','HappyR','MouthHappy') }
  elseif($mode -eq 'sad'){ $toShow = @('EyeL','EyeR','EyeHL','EyeHR','BrowL','BrowR','MouthSad','Sweat') }
  elseif($mode -eq 'alert'){ $toShow = @('BigEyeL','BigEyeR','BigHL','BigHR','MouthO') }
  elseif($mode -eq 'sleep'){ $toShow = @('ClosedL','ClosedR','MouthN','Zzz') }
  foreach($n in $toShow){ Set-Vis $n 'Visible' }
}

function Bounce-Pet {
  try {
    if(-not $script:petShift){ return }
    $anim = New-Object System.Windows.Media.Animation.DoubleAnimation
    $anim.From = 0.0
    $anim.To = -16.0
    $anim.Duration = New-Object System.Windows.Duration([TimeSpan]::FromMilliseconds(170))
    $anim.AutoReverse = $true
    $ease = New-Object System.Windows.Media.Animation.CubicEase
    $ease.EasingMode = [System.Windows.Media.Animation.EasingMode]::EaseOut
    $anim.EasingFunction = $ease
    $script:petShift.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $anim)
  } catch {}
}

function Start-Breathe {
  try {
    if(-not $script:petScale){ return }
    $anim = New-Object System.Windows.Media.Animation.DoubleAnimation
    $anim.From = 1.0
    $anim.To = 1.03
    $anim.Duration = New-Object System.Windows.Duration([TimeSpan]::FromMilliseconds(1600))
    $anim.AutoReverse = $true
    $anim.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
    $script:petScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $anim)
  } catch {}
}

# ==================== 气泡 ====================
function Show-Bubble([string]$text, [double]$sec, [switch]$Calm){
  if(-not $script:els['Bubble']){ return }
  Set-Text $script:els['BubbleText'] $text
  $script:els['Bubble'].Visibility = 'Visible'
  $script:bubbleVisible = $true
  $script:bubbleUntil = (Get-Date).AddSeconds($sec)
  if(-not $Calm){
    $script:alertUntil = (Get-Date).AddSeconds(4.5)
    Apply-Face
    Bounce-Pet
  }
}
function Push-Alert([string]$text){
  if(-not $text){ return }
  [void]$script:bubbleQueue.Add($text)
  if(-not $script:bubbleVisible){ Show-Next-Bubble }
}
function Show-Next-Bubble {
  if($script:bubbleQueue.Count -le 0){ return }
  $t = [string]$script:bubbleQueue[0]
  $script:bubbleQueue.RemoveAt(0)
  Show-Bubble $t 7
}
function Update-Bubble([DateTime]$now){
  if(-not $script:bubbleVisible){ return }
  if($now -ge $script:bubbleUntil){
    if($script:bubbleQueue.Count -gt 0){ Show-Next-Bubble }
    else {
      if($script:els['Bubble']){ $script:els['Bubble'].Visibility = 'Collapsed' }
      $script:bubbleVisible = $false
    }
  }
}

# ==================== 提醒冷却 ====================
function Test-Cooldown([string]$key, [int]$sec){
  if(-not $script:cooldowns.ContainsKey($key)){ return $false }
  return ((Get-Date) - $script:cooldowns[$key]).TotalSeconds -lt $sec
}
function Set-Cooldown([string]$key){
  $script:cooldowns[$key] = Get-Date
}

# ==================== 账户同步（来自盯盘台页面推送的 pet-account.json） ====================
function Apply-AccountData($acct){
  if(-not $acct){ return }
  $old = @{}
  foreach($w in @($script:cfg.watchlist)){
    if($w -and $w.code){ $old[(ConvertTo-PlainCode ([string]$w.code))] = $w }
  }
  $hold = @{}
  if($acct.holdings){
    foreach($p in $acct.holdings.PSObject.Properties){
      $hold[[string]$p.Name] = @{ qty = (To-Num $p.Value.qty); cost = (To-Num $p.Value.cost) }
    }
  }
  $list = @()
  $seen = @{}
  foreach($w in @($acct.watchlist)){
    if(-not $w){ continue }
    $code = ConvertTo-PlainCode ([string]$w.code)
    if($code -notmatch '^\d{6}$' -or $seen.ContainsKey($code)){ continue }
    $seen[$code] = $true
    $nm = ([string]$w.name).Trim()
    if(-not $nm){ $nm = $code }
    $qty = 0.0; $cost = 0.0
    if($hold.ContainsKey($code)){
      $qty = [double]$hold[$code].qty
      $cost = [double]$hold[$code].cost
    }
    if($qty -le 0){ $qty = 0.0; $cost = 0.0 }
    $hi = 0.0; $lo = 0.0
    if($old.ContainsKey($code)){
      $hi = [double]$old[$code].alertHigh
      $lo = [double]$old[$code].alertLow
    }
    $list += @{ code = $code; name = $nm; cost = $cost; qty = $qty; alertHigh = $hi; alertLow = $lo }
    if($list.Count -ge 60){ break }
  }
  if($list.Count -lt 60){
    foreach($code in @($hold.Keys)){
      if($seen.ContainsKey($code)){ continue }
      $qty = [double]$hold[$code].qty
      if($qty -le 0){ continue }
      $seen[$code] = $true
      $hi = 0.0; $lo = 0.0
      $nm = $code
      if($old.ContainsKey($code)){
        $hi = [double]$old[$code].alertHigh
        $lo = [double]$old[$code].alertLow
        if($old[$code].name){ $nm = [string]$old[$code].name }
      }
      $list += @{ code = $code; name = $nm; cost = [double]$hold[$code].cost; qty = $qty; alertHigh = $hi; alertLow = $lo }
      if($list.Count -ge 60){ break }
    }
  }
  if($list.Count -le 0){ return }
  $user = ([string]$acct.user).Trim()
  $sigParts = @()
  foreach($it in $list){
    $sigParts += ("{0}|{1}|{2}|{3}|{4}|{5}" -f $it.code, $it.name, $it.cost, $it.qty, $it.alertHigh, $it.alertLow)
  }
  $sig = ($sigParts -join ';') + '#' + $user
  if($sig -eq $script:acctSig){ return }
  $first = -not $script:acctAnnounced
  $userChanged = ($user -ne $script:acctUser)
  $script:acctSig = $sig
  $script:effWatch = $list
  $script:usingAcct = $true
  $script:acctUser = $user
  $title = '自选 / 持仓'
  if($user){ $title = '自选 / 持仓 · ' + $user }
  Set-Text $script:els['WatchTitle'] $title
  try {
    if($script:els['WatchTitle']){
      $tip = '同步自盯盘台账户'
      if($user){ $tip = '同步自盯盘台账户：' + $user }
      try { $atMs = [long]$acct.at; if($atMs -gt 0){ $tip += ' · ' + [DateTimeOffset]::FromUnixTimeMilliseconds($atMs).LocalDateTime.ToString('HH:mm:ss') } } catch {}
      $script:els['WatchTitle'].ToolTip = $tip
    }
  } catch {}
  Build-WatchRows
  if($script:lastData){ Apply-Data $script:lastData }
  if($userChanged -or $first){
    $script:acctAnnounced = $true
    $msg = '已同步盯盘台账户的自选 / 持仓'
    if($user){ $msg = '已同步账户「' + $user + '」的自选 / 持仓' }
    Show-Bubble $msg 3.5 -Calm
  }
}

function Load-AccountFile {
  try {
    if(-not $script:accountPath -or -not (Test-Path $script:accountPath)){ return }
    $fi = Get-Item $script:accountPath -ErrorAction Stop
    if($fi.LastWriteTimeUtc -eq $script:acctMtime){ return }
    $raw = ''
    try { $raw = [IO.File]::ReadAllText($script:accountPath, [System.Text.Encoding]::UTF8) } catch { $raw = '' }
    if(-not $raw){ return }
    $acct = ConvertFrom-Json $raw
    $script:acctMtime = $fi.LastWriteTimeUtc
    Apply-AccountData $acct
  } catch {}
}

# ==================== 渲染 ====================
function Get-WatchList {
  if($script:usingAcct -and @($script:effWatch).Count -gt 0){ return @($script:effWatch) }
  return @($script:cfg.watchlist)
}

function Build-WatchRows {
  $panel = $script:els['WatchRows']
  if(-not $panel){ return }
  $panel.Children.Clear()
  $script:watchRefs = @{}
  foreach($w in @(Get-WatchList)){
    $code = [string]$w.code
    if(-not $code){ continue }
    $rowBorder = New-Object System.Windows.Controls.Border
    $rowBorder.CornerRadius = New-Object System.Windows.CornerRadius(9)
    $rowBorder.Padding = New-Object System.Windows.Thickness(8,5,8,5)
    $rowBorder.Margin = New-Object System.Windows.Thickness(0,0,0,4)
    $rowBorder.Background = $script:rowBg

    $grid = New-Object System.Windows.Controls.Grid
    $c0 = New-Object System.Windows.Controls.ColumnDefinition
    $c0.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
    $c1 = New-Object System.Windows.Controls.ColumnDefinition
    $c1.Width = [System.Windows.GridLength]::Auto
    $c2 = New-Object System.Windows.Controls.ColumnDefinition
    $c2.Width = New-Object System.Windows.GridLength(62)
    $grid.ColumnDefinitions.Add($c0)
    $grid.ColumnDefinitions.Add($c1)
    $grid.ColumnDefinitions.Add($c2)

    $sp = New-Object System.Windows.Controls.StackPanel
    $tbName = New-Object System.Windows.Controls.TextBlock
    $nmText = [string]$w.name
    if(-not $nmText){ $nmText = $code }
    $tbName.Text = $nmText
    $tbName.FontSize = 12
    $tbName.FontWeight = [System.Windows.FontWeights]::SemiBold
    $tbName.Foreground = $script:inkBrush
    $tbName.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
    $tbPnl = New-Object System.Windows.Controls.TextBlock
    $tbPnl.Text = ''
    $tbPnl.FontSize = 9
    $tbPnl.Foreground = $script:mutedBrush
    $tbPnl.Visibility = 'Collapsed'
    [void]$sp.Children.Add($tbName)
    [void]$sp.Children.Add($tbPnl)
    [System.Windows.Controls.Grid]::SetColumn($sp, 0)
    [void]$grid.Children.Add($sp)

    $tbPrice = New-Object System.Windows.Controls.TextBlock
    $tbPrice.Text = '--'
    $tbPrice.FontSize = 12
    $tbPrice.FontWeight = [System.Windows.FontWeights]::SemiBold
    $tbPrice.Foreground = $script:inkBrush
    $tbPrice.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $tbPrice.Margin = New-Object System.Windows.Thickness(0,0,8,0)
    [System.Windows.Controls.Grid]::SetColumn($tbPrice, 1)
    [void]$grid.Children.Add($tbPrice)

    $pctBorder = New-Object System.Windows.Controls.Border
    $pctBorder.CornerRadius = New-Object System.Windows.CornerRadius(6)
    $pctBorder.Padding = New-Object System.Windows.Thickness(6,2,6,2)
    $pctBorder.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $pctBorder.Background = $script:flatBg
    $tbPct = New-Object System.Windows.Controls.TextBlock
    $tbPct.Text = '--'
    $tbPct.FontSize = 11.5
    $tbPct.FontWeight = [System.Windows.FontWeights]::Bold
    $tbPct.Foreground = $script:flatBrush
    $tbPct.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $pctBorder.Child = $tbPct
    [System.Windows.Controls.Grid]::SetColumn($pctBorder, 2)
    [void]$grid.Children.Add($pctBorder)

    $rowBorder.Child = $grid
    [void]$panel.Children.Add($rowBorder)
    $script:watchRefs[$code] = @{ Name = $tbName; Price = $tbPrice; Pct = $tbPct; PctBg = $pctBorder; Pnl = $tbPnl; Item = $w }
  }
}

function Build-IndexCells {
  $grid = $script:els['IdxGrid']
  if(-not $grid){ return }
  $grid.Children.Clear()
  $grid.ColumnDefinitions.Clear()
  $script:idxRefs = @()
  $idx = @($script:cfg.indexes)
  $cols = [Math]::Min(3, [Math]::Max(1, $idx.Count))
  for($i = 0; $i -lt $cols; $i++){
    $cd = New-Object System.Windows.Controls.ColumnDefinition
    $cd.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
    $grid.ColumnDefinitions.Add($cd)
  }
  $n = 0
  foreach($it in $idx){
    if($n -ge 3){ break }
    $sp = New-Object System.Windows.Controls.StackPanel
    $sp.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $tbName = New-Object System.Windows.Controls.TextBlock
    $nm = [string]$it.name
    if(-not $nm){ $nm = [string]$it.code }
    $tbName.Text = $nm
    $tbName.FontSize = 9.5
    $tbName.Foreground = $script:mutedBrush
    $tbName.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $tbPct = New-Object System.Windows.Controls.TextBlock
    $tbPct.Text = '--'
    $tbPct.FontSize = 13
    $tbPct.FontWeight = [System.Windows.FontWeights]::Bold
    $tbPct.Foreground = $script:flatBrush
    $tbPct.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $tbPrice = New-Object System.Windows.Controls.TextBlock
    $tbPrice.Text = ''
    $tbPrice.FontSize = 9
    $tbPrice.Foreground = $script:mutedBrush
    $tbPrice.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    [void]$sp.Children.Add($tbName)
    [void]$sp.Children.Add($tbPct)
    [void]$sp.Children.Add($tbPrice)
    [System.Windows.Controls.Grid]::SetColumn($sp, $n)
    [void]$grid.Children.Add($sp)
    $script:idxRefs += @{ key = [string]$it.code; Name = $tbName; Pct = $tbPct; Price = $tbPrice }
    $n++
  }
}

function Update-Sentiment($data){
  $lineEl = $script:els['SentLine']
  $moodText = $script:els['MoodText']
  $moodPill = $script:els['MoodPill']
  $b = $data.breadth
  $lim = $data.limits
  $parts = @()
  if($b){
    $parts += ("涨 " + $b.up + " · 平 " + $b.flat + " · 跌 " + $b.down)
    $tot = [double]$b.up + [double]$b.flat + [double]$b.down
    $score = 50
    if($tot -gt 0){ $score = [Math]::Round((([double]$b.up - [double]$b.down) / $tot) * 50 + 50) }
    if($score -lt 0){ $score = 0 }
    if($score -gt 100){ $score = 100 }
    $label = '中性'
    if($score -ge 78){ $label = '亢奋' }
    elseif($score -ge 60){ $label = '偏暖' }
    elseif($score -ge 42){ $label = '中性' }
    elseif($score -ge 25){ $label = '偏弱' }
    else { $label = '冰点' }
    if($moodText){ Set-Text $moodText $label; Set-Text $script:els['MoodText'] $label }
    if($moodPill -and $moodText){
      if($score -ge 60){ $moodText.Foreground = $script:upBrush; $moodPill.Background = $script:upBg }
      elseif($score -le 40){ $moodText.Foreground = $script:downBrush; $moodPill.Background = $script:downBg }
      else { $moodText.Foreground = $script:flatBrush; $moodPill.Background = $script:flatBg }
    }
  } else {
    $parts += '涨跌 --'
  }
  if($lim){
    $ztTxt = '--'
    if($null -ne $lim.zt){ $ztTxt = [string]$lim.zt }
    $dtTxt = '--'
    if($null -ne $lim.dt){ $dtTxt = [string]$lim.dt }
    $parts += ("涨停 " + $ztTxt + " · 跌停 " + $dtTxt)
  }
  if($lineEl){ Set-Text $lineEl ($parts -join ' · ') }
}

function Get-BaseMood($data){
  $now = Get-Date
  if($now.DayOfWeek -eq [DayOfWeek]::Saturday -or $now.DayOfWeek -eq [DayOfWeek]::Sunday){ return 'sleep' }
  $mins = $now.Hour * 60 + $now.Minute
  if($mins -lt 555 -or ($mins -gt 695 -and $mins -lt 780) -or $mins -gt 905){ return 'sleep' }
  $sum = 0.0
  $cnt = 0
  foreach($i in @($data.indexes)){
    if($i){ $sum += [double]$i.pct; $cnt++ }
  }
  $avg = 0.0
  if($cnt -gt 0){ $avg = $sum / $cnt }
  else {
    foreach($q in @($data.quotes)){
      if($q){ $sum += [double]$q.pct; $cnt++ }
    }
    if($cnt -gt 0){ $avg = $sum / $cnt }
  }
  if($avg -gt 0.3){ return 'happy' }
  if($avg -lt -0.3){ return 'sad' }
  return 'normal'
}

function Apply-Data($data){
  if(-not $data){ return }
  $script:lastData = $data
  # 自选 / 持仓行
  foreach($q in @($data.quotes)){
    if(-not $q){ continue }
    $code = [string]$q.code
    if(-not $script:watchRefs.ContainsKey($code)){ continue }
    $r = $script:watchRefs[$code]
    $price = [double]$q.price
    $pct = [double]$q.pct
    if($r.Name -and [string]$r.Item.name -eq $code -and $q.name){
      Set-Text $r.Name ([string]$q.name)
    }
    Set-Text $r.Price (Format-Price $price $code)
    Set-Text $r.Pct (Format-Pct $pct)
    if($pct -gt 0.0001){ $r.Pct.Foreground = $script:upBrush; $r.PctBg.Background = $script:upBg }
    elseif($pct -lt -0.0001){ $r.Pct.Foreground = $script:downBrush; $r.PctBg.Background = $script:downBg }
    else { $r.Pct.Foreground = $script:flatBrush; $r.PctBg.Background = $script:flatBg }
    $cost = [double]$r.Item.cost
    $qty = [double]$r.Item.qty
    if($cost -gt 0 -and $qty -gt 0 -and $price -gt 0){
      $pnl = ($price - $cost) * $qty
      $pp = ($price / $cost - 1) * 100
      $sign = ''
      if($pnl -gt 0){ $sign = '+' } elseif($pnl -lt 0){ $sign = '-' }
      $txt = "持仓 {0}{1:N0} 元 ({2})" -f $sign, [Math]::Abs($pnl), (Format-Pct $pp)
      Set-Text $r.Pnl $txt
      if($pnl -gt 0){ $r.Pnl.Foreground = $script:upBrush } elseif($pnl -lt 0){ $r.Pnl.Foreground = $script:downBrush } else { $r.Pnl.Foreground = $script:mutedBrush }
      $r.Pnl.Visibility = 'Visible'
    } else {
      $r.Pnl.Visibility = 'Collapsed'
    }
  }
  # 指数
  $idxMap = @{}
  foreach($i in @($data.indexes)){
    if($i){ $idxMap[[string]$i.code] = $i }
  }
  foreach($r in $script:idxRefs){
    $it = $idxMap[$r.key]
    if(-not $it){ continue }
    $pct = [double]$it.pct
    Set-Text $r.Pct (Format-Pct $pct)
    if($pct -gt 0.0001){ $r.Pct.Foreground = $script:upBrush }
    elseif($pct -lt -0.0001){ $r.Pct.Foreground = $script:downBrush }
    else { $r.Pct.Foreground = $script:flatBrush }
    Set-Text $r.Price (Format-Price ([double]$it.price) '')
  }
  Update-Sentiment $data
  # 桌宠基础表情
  $base = Get-BaseMood $data
  if($base -ne $script:baseMood){
    $script:baseMood = $base
    Apply-Face
  }
  # 提醒检测
  if($data.ok){ Check-Alerts $data }
}

function Check-Alerts($data){
  if(Test-IsSleeping){ return }
  $now = Get-Date
  $th = [double]$script:cfg.alertPercent
  if($th -le 0){ $th = 2.0 }
  foreach($q in @($data.quotes)){
    if(-not $q){ continue }
    $code = [string]$q.code
    $price = [double]$q.price
    $pct = [double]$q.pct
    if($price -le 0){ continue }
    $name = [string]$q.name
    $cfgItem = $null
    if($script:watchRefs.ContainsKey($code)){ $cfgItem = $script:watchRefs[$code].Item }
    if($cfgItem -and $cfgItem.name){ $name = [string]$cfgItem.name }
    # 到价提醒
    if($cfgItem){
      $hi = [double]$cfgItem.alertHigh
      $lo = [double]$cfgItem.alertLow
      if($hi -gt 0 -and $price -ge $hi -and -not (Test-Cooldown ($code + ':hi') 1800)){
        Push-Alert ("{0} 触及到价上限 {1}（现价 {2}，{3}）" -f $name, $hi.ToString('0.00'), (Format-Price $price $code), (Format-Pct $pct))
        Set-Cooldown ($code + ':hi')
      }
      if($lo -gt 0 -and $price -le $lo -and -not (Test-Cooldown ($code + ':lo') 1800)){
        Push-Alert ("{0} 触及到价下限 {1}（现价 {2}，{3}）" -f $name, $lo.ToString('0.00'), (Format-Price $price $code), (Format-Pct $pct))
        Set-Cooldown ($code + ':lo')
      }
    }
    # 涨跌停（ETF 不算）
    $isEtf = $false
    if($code -match '^(5\d{5}|1[5-8]\d{4})$'){ $isEtf = $true }
    if(-not $isEtf){
      $lim = 10.0
      if($code -match '^(30|68)'){ $lim = 20.0 }
      elseif($code -match '^(4|8|92)'){ $lim = 30.0 }
      if($pct -ge ($lim - 0.15) -and -not (Test-Cooldown ($code + ':zt') 3600)){
        Push-Alert ("{0} 涨停 {1} 封板" -f $name, (Format-Pct $pct))
        Set-Cooldown ($code + ':zt')
      } elseif($pct -le -($lim - 0.15) -and -not (Test-Cooldown ($code + ':dt') 3600)){
        Push-Alert ("{0} 跌停 {1}" -f $name, (Format-Pct $pct))
        Set-Cooldown ($code + ':dt')
      }
    }
    # 3 分钟急拉 / 急跌
    if(-not $script:priceHist.ContainsKey($code)){ $script:priceHist[$code] = New-Object System.Collections.ArrayList }
    $hist = $script:priceHist[$code]
    [void]$hist.Add(@{ t = $now; pct = $pct })
    while($hist.Count -gt 0 -and ($now - $hist[0].t).TotalSeconds -gt 190){ $hist.RemoveAt(0) }
    if($hist.Count -gt 1){
      $old = $hist[0]
      $span = ($now - $old.t).TotalSeconds
      if($span -ge 60){
        $diff = $pct - [double]$old.pct
        if($diff -ge $th -and -not (Test-Cooldown ($code + ':squ') 900)){
          Push-Alert ("{0} 3分钟内急拉 +{1}%（{2}）" -f $name, $diff.ToString('0.0'), (Format-Pct $pct))
          Set-Cooldown ($code + ':squ')
        } elseif($diff -le -$th -and -not (Test-Cooldown ($code + ':dmp') 900)){
          Push-Alert ("{0} 3分钟内急跌 {1}%（{2}）" -f $name, $diff.ToString('0.0'), (Format-Pct $pct))
          Set-Cooldown ($code + ':dmp')
        }
      }
    }
  }
  # 大盘情绪
  $b = $data.breadth
  if($b){
    $tot = [double]$b.up + [double]$b.flat + [double]$b.down
    if($tot -gt 0 -and -not (Test-Cooldown 'sent' 1800)){
      $ratio = [double]$b.up / $tot
      if($ratio -ge 0.78){
        Push-Alert ("两市普涨：上涨 {0} 家，占比 {1}%" -f $b.up, [Math]::Round($ratio * 100))
        Set-Cooldown 'sent'
      } elseif($ratio -le 0.22){
        Push-Alert ("两市普跌：下跌 {0} 家，上涨占比仅 {1}%" -f $b.down, [Math]::Round($ratio * 100))
        Set-Cooldown 'sent'
      }
    }
  }
}

function Test-IsSleeping {
  $now = Get-Date
  if($now.DayOfWeek -eq [DayOfWeek]::Saturday -or $now.DayOfWeek -eq [DayOfWeek]::Sunday){ return $true }
  $mins = $now.Hour * 60 + $now.Minute
  if($mins -lt 555 -or ($mins -gt 695 -and $mins -lt 780) -or $mins -gt 905){ return $true }
  return $false
}

function Show-Summary {
  $data = $script:lastData
  if(-not $data){ Show-Bubble '行情加载中，稍等一下…' 4 -Calm; return }
  $lines = @()
  $idx = @($data.indexes)
  if($idx.Count -gt 0){
    $parts = @()
    foreach($i in ($idx | Select-Object -First 3)){
      if($i){ $parts += ("{0} {1}" -f $i.name, (Format-Pct ([double]$i.pct))) }
    }
    if($parts.Count -gt 0){ $lines += ($parts -join ' · ') }
  }
  $qs = @($data.quotes)
  if($qs.Count -gt 0){
    $best = $null
    $worst = $null
    foreach($q in $qs){
      if(-not $q){ continue }
      if(-not $best -or [double]$q.pct -gt [double]$best.pct){ $best = $q }
      if(-not $worst -or [double]$q.pct -lt [double]$worst.pct){ $worst = $q }
    }
    if($best){ $lines += ("自选领涨 {0} {1}" -f $best.name, (Format-Pct ([double]$best.pct))) }
    if($worst -and $best -and [string]$worst.code -ne [string]$best.code){
      $lines += ("自选领跌 {0} {1}" -f $worst.name, (Format-Pct ([double]$worst.pct)))
    }
  }
  if($lines.Count -eq 0){ $lines += '暂无行情数据' }
  Show-Bubble ($lines -join "`n") 6 -Calm
}

# ==================== 主循环（UI 定时器） ====================
function Tick-All {
  $now = Get-Date
  # 0) 账户同步文件（盯盘台页面推送）
  Load-AccountFile
  # 1) 读取数据文件
  try {
    if(Test-Path $script:dataFile){
      $fi = Get-Item $script:dataFile -ErrorAction Stop
      if($fi.LastWriteTimeUtc -ne $script:dataMtime){
        $raw = ''
        try { $raw = [IO.File]::ReadAllText($script:dataFile, [System.Text.Encoding]::UTF8) } catch { $raw = '' }
        if($raw){
          $data = ConvertFrom-Json $raw
          $script:dataMtime = $fi.LastWriteTimeUtc
          Apply-Data $data
        }
      }
    }
  } catch {}
  # 2) 眨眼
  if($script:blink -and $now -ge $script:blinkUntil){
    $script:blink = $false
    Apply-Face
  } elseif((-not $script:blink) -and $now -ge $script:nextBlink -and $script:lastData -and $script:baseMood -ne 'sleep' -and $now -ge $script:alertUntil){
    $script:blink = $true
    $script:blinkUntil = $now.AddMilliseconds(120)
    $script:nextBlink = $now.AddMilliseconds((Get-Random -Minimum 2600 -Maximum 5400))
    Apply-Face
  }
  # 3) 提醒表情到期
  if($script:alertUntil -ne [DateTime]::MinValue -and $now -ge $script:alertUntil){
    $script:alertUntil = [DateTime]::MinValue
    Apply-Face
  }
  # 4) 气泡
  Update-Bubble $now
  # 5) 数据时间 / 延迟提示
  $tEl = $script:els['DataTime']
  if($tEl -and $script:lastData){
    try {
      $at = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$script:lastData.at).LocalDateTime
      $age = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - [long]$script:lastData.at
      if($age -gt 20000){
        Set-Text $tEl ("数据延迟 " + [Math]::Floor($age / 1000) + "s")
        $tEl.Foreground = $script:warnBrush
      } else {
        Set-Text $tEl ("更新 " + $at.ToString('HH:mm:ss'))
        $tEl.Foreground = $script:mutedBrush
      }
    } catch {}
  }
}

# ==================== 窗口状态 ====================
function Set-Collapsed([bool]$v){
  $script:collapsed = $v
  $vis = 'Visible'
  if($v){ $vis = 'Collapsed' }
  if($script:els['WatchCard']){ $script:els['WatchCard'].Visibility = $vis }
  if($script:els['SentCard']){ $script:els['SentCard'].Visibility = $vis }
}
function Load-State {
  try {
    if(Test-Path $script:statePath){
      $st = ConvertFrom-Json ([IO.File]::ReadAllText($script:statePath, [System.Text.Encoding]::UTF8))
      if($null -ne $st.left -and $null -ne $st.top){
        $script:win.Left = [double]$st.left
        $script:win.Top = [double]$st.top
        $script:placed = $true
      }
      if($st.collapsed -eq $true){ Set-Collapsed $true }
    }
  } catch {}
}
function Save-State {
  try {
    if(-not $script:win){ return }
    $st = @{
      left = [Math]::Round($script:win.Left)
      top = [Math]::Round($script:win.Top)
      collapsed = [bool]$script:collapsed
    }
    $json = ConvertTo-Json -InputObject $st -Compress
    [IO.File]::WriteAllText($script:statePath, $json, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

function Save-Shot([string]$path){
  try {
    $w = [int][Math]::Ceiling($script:win.ActualWidth)
    $h = [int][Math]::Ceiling($script:win.ActualHeight)
    if($w -lt 1 -or $h -lt 1){ return }
    $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap -ArgumentList $w, $h, 96.0, 96.0, ([System.Windows.Media.PixelFormats]::Pbgra32)
    $rtb.Render($script:win)
    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $fs = [IO.File]::Open($path, [IO.FileMode]::Create)
    try { $enc.Save($fs) } finally { $fs.Close() }
  } catch {
    $errFile = Join-Path $env:TEMP 'dingpantai-pet-shot-error.log'
    try { [IO.File]::WriteAllText($errFile, $_.Exception.Message) } catch {}
  }
}

# ==================== 交互与启动 ====================
Build-WatchRows
Build-IndexCells
Apply-Face

# 左键：拖动或点击（未移动则说话）
$script:win.Add_MouseLeftButtonDown({
  param($s, $e)
  $sx = [System.Windows.Forms.Cursor]::Position.X
  $sy = [System.Windows.Forms.Cursor]::Position.Y
  try { $script:win.DragMove() } catch {}
  $ex = [System.Windows.Forms.Cursor]::Position.X
  $ey = [System.Windows.Forms.Cursor]::Position.Y
  if(([Math]::Abs($ex - $sx) + [Math]::Abs($ey - $sy)) -le 4){
    Show-Summary
  } else {
    Save-State
  }
})

$script:win.Add_Loaded({
  try {
    Load-State
    if(-not $script:placed){
      $wa = [System.Windows.SystemParameters]::WorkArea
      $script:win.Left = $wa.Right - $script:win.ActualWidth - 16
      $script:win.Top = $wa.Bottom - $script:win.ActualHeight - 16
    }
    $script:anchorBottom = $true
    Start-Breathe
  } catch {}
})

# 气泡出现 / 收起时窗口高度变化：底边保持不动（向上生长），避免掉出屏幕
$script:win.Add_SizeChanged({
  param($s, $e)
  try {
    if($script:anchorBottom -and $e.PreviousSize.Height -gt 0){
      $dh = $e.NewSize.Height - $e.PreviousSize.Height
      if([Math]::Abs($dh) -gt 0.5){
        $top = $script:win.Top - $dh
        $wa = [System.Windows.SystemParameters]::WorkArea
        if($top -lt $wa.Top){ $top = $wa.Top }
        $script:win.Top = $top
      }
    }
  } catch {}
})

$script:win.Add_Closing({
  try { Save-State } catch {}
  try {
    if($script:fetcher -and -not $script:fetcher.HasExited){ Stop-Process -Id $script:fetcher.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try {
    if($script:bridge -and -not $script:bridge.HasExited){ Stop-Process -Id $script:bridge.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try { if($script:timer){ $script:timer.Stop() } } catch {}
  try { $script:mutex.ReleaseMutex() } catch {}
})

# 右键菜单
try {
  $mi = $script:win.FindName('MenuItemToggle')
  if($mi){ $mi.Add_Click({ Set-Collapsed (-not $script:collapsed); Save-State }) }
  $mi = $script:win.FindName('MenuItemRefresh')
  if($mi){ $mi.Add_Click({ $script:dataMtime = [DateTime]::MinValue; Tick-All }) }
  $mi = $script:win.FindName('MenuItemReload')
  if($mi){
    $mi.Add_Click({
      $script:cfg = Read-PetConfig $script:configPath
      $script:acctMtime = [DateTime]::MinValue
      $script:acctSig = ''
      if(Test-Path $script:accountPath){
        Load-AccountFile
      } else {
        $script:usingAcct = $false
        $script:effWatch = @()
        $script:acctUser = ''
        Set-Text $script:els['WatchTitle'] '自选 / 持仓'
        Build-WatchRows
      }
      Build-IndexCells
      $script:dataMtime = [DateTime]::MinValue
      Show-Bubble '配置已重新载入' 2.5 -Calm
    })
  }
  $mi = $script:win.FindName('MenuItemConfig')
  if($mi){
    $mi.Add_Click({
      try { Start-Process -FilePath 'notepad.exe' -ArgumentList ('"' + $script:configPath + '"') } catch {}
    })
  }
  $mi = $script:win.FindName('MenuItemOpenApp')
  if($mi){
    $mi.Add_Click({
      try {
        $p = Join-Path (Split-Path -Parent $script:RootDir) 'index.html'
        if(Test-Path $p){ Start-Process $p }
      } catch {}
    })
  }
  $mi = $script:win.FindName('MenuItemExit')
  if($mi){ $mi.Add_Click({ try { $script:win.Close() } catch {} }) }
} catch {}

# 启动数据子进程（隐藏窗口）
try {
  $argStr = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -FetchLoop -DataFile "{1}" -ConfigFile "{2}" -AccountFile "{3}"' -f $PSCommandPath, $script:dataFile, $script:configPath, $script:accountPath
  $script:fetcher = Start-Process -FilePath 'powershell.exe' -ArgumentList $argStr -WindowStyle Hidden -PassThru
} catch {}
# 启动本机账户桥接子进程（隐藏窗口，仅监听 127.0.0.1）
try {
  $bridgeArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -BridgeLoop -AccountFile "{1}" -Port {2}' -f $PSCommandPath, $script:accountPath, $Port
  $script:bridge = Start-Process -FilePath 'powershell.exe' -ArgumentList $bridgeArgs -WindowStyle Hidden -PassThru
} catch {}

# 主定时器
$script:timer = New-Object System.Windows.Threading.DispatcherTimer
$script:timer.Interval = [TimeSpan]::FromMilliseconds(350)
$script:timer.Add_Tick({ Tick-All })
$script:timer.Start()

# 调试参数：-AutoClose 秒后自动关闭；-Shot 指定路径保存窗口截图
if($AutoClose -gt 0){
  $closeTimer = New-Object System.Windows.Threading.DispatcherTimer
  $closeTimer.Interval = [TimeSpan]::FromSeconds($AutoClose)
  $closeTimer.Add_Tick({
    $closeTimer.Stop()
    try { $script:win.Close() } catch {}
  })
  $closeTimer.Start()
}
if($Shot){
  $shotTimer = New-Object System.Windows.Threading.DispatcherTimer
  $shotTimer.Interval = [TimeSpan]::FromSeconds([Math]::Max(1.5, [Math]::Min(6.0, $AutoClose - 1)))
  $shotTimer.Add_Tick({
    $shotTimer.Stop()
    Save-Shot $Shot
  })
  $shotTimer.Start()
}

try {
  [void]$script:win.ShowDialog()
} catch {
  $errFile = Join-Path $env:TEMP 'dingpantai-pet-error.log'
  try { [IO.File]::WriteAllText($errFile, "UI error: $($_.Exception.Message)`n$($_.ScriptStackTrace)") } catch {}
} finally {
  try {
    if($script:fetcher -and -not $script:fetcher.HasExited){ Stop-Process -Id $script:fetcher.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try {
    if($script:bridge -and -not $script:bridge.HasExited){ Stop-Process -Id $script:bridge.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try { $script:mutex.ReleaseMutex() } catch {}
  try { $script:mutex.Dispose() } catch {}
}
