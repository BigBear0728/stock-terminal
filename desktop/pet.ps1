param(
  [switch]$FetchLoop,
  [switch]$FetchOnce,
  [switch]$BridgeLoop,
  [string]$DataDir = '',
  [int]$Port = 17321,
  [double]$AutoClose = 0,
  [string]$Shot = '',
  [switch]$AutoOpenSettings,
  [switch]$AutoSaveSettings,
  [int]$SettingsTab = 0,
  [switch]$ForceOffHours
)

# 盯盘桌宠 · 数据目录默认 %LOCALAPPDATA%\DingPaiTai
# 三个运行角色：-FetchLoop 拉行情 / -BridgeLoop 接收平台账户 / 默认 UI

$script:RootDir = $PSScriptRoot
if(-not $script:RootDir){ $script:RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$script:defaultDataDir = Join-Path $env:LOCALAPPDATA 'DingPaiTai'
if($DataDir){ $script:DataDir = $DataDir } else { $script:DataDir = $script:defaultDataDir }
$script:dataFile = Join-Path $script:DataDir 'cache\pet-data.json'
$script:settingsPath = Join-Path $script:DataDir 'settings.json'
$script:accountPath = Join-Path $script:DataDir 'account.json'
$script:statePath = Join-Path $script:DataDir 'state.json'
$script:refreshFlag = Join-Path $script:DataDir 'refresh.flag'
$script:activateFlag = Join-Path $script:DataDir 'activate.flag'
$script:logPath = Join-Path $script:DataDir 'logs\pet.log'

# 让 TLS 1.2 可用（老系统默认可能没有）
try {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {}

function Test-IsTradingTime {
  if($ForceOffHours){ return $false }
  $now = Get-Date
  if($now.DayOfWeek -eq [DayOfWeek]::Saturday -or $now.DayOfWeek -eq [DayOfWeek]::Sunday){ return $false }
  $mins = $now.Hour * 60 + $now.Minute
  if($mins -lt 555 -or ($mins -gt 695 -and $mins -lt 780) -or $mins -gt 905){ return $false }
  return $true
}

function Write-PetLog([string]$msg){
  try {
    $dir = Split-Path -Parent $script:logPath
    if(-not (Test-Path $dir)){ [void](New-Item -ItemType Directory -Path $dir -Force) }
    try {
      if((Test-Path $script:logPath) -and ((Get-Item $script:logPath).Length -gt 300000)){
        $old = [IO.File]::ReadAllLines($script:logPath, [System.Text.Encoding]::UTF8)
        $keep = $old
        if($old.Length -gt 400){ $keep = $old[($old.Length - 400)..($old.Length - 1)] }
        [IO.File]::WriteAllLines($script:logPath, $keep, (New-Object System.Text.UTF8Encoding($false)))
      }
    } catch {}
    $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $msg
    [IO.File]::AppendAllText($script:logPath, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

function ConvertTo-PlainCode([string]$code){
  $c = ($code + '').Trim().ToLower()
  $c = $c -replace '^(sh|sz|bj)', ''
  return $c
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

# ==================== 数据层：设置 / 账户 / 状态 ====================
function Get-DefaultSettings {
  return @{
    version = 1
    interval = 3
    sentimentEvery = 15
    alertPercent = 2.0
    alerts = @{ price = $true; limit = $true; swing = $true; breadth = $true }
    hotkeys = @{ togglePet = 'Ctrl+Alt+D'; togglePanel = 'Ctrl+Alt+H'; refresh = 'Ctrl+Alt+F5'; settings = 'Ctrl+Alt+S'; openApp = 'Ctrl+Alt+W' }
    autoStart = $false
    autoHide = $true
    indexes = @(
      @{ code = 'sh000001'; name = '上证' },
      @{ code = 'sz399001'; name = '深证' },
      @{ code = 'sz399006'; name = '创业板' }
    )
  }
}

function Get-DefaultAccount {
  return @{
    user = ''
    source = 'local'
    updatedAt = 0
    watchlist = @(
      @{ code = '600519'; name = '贵州茅台'; alertHigh = 0.0; alertLow = 0.0 },
      @{ code = '300750'; name = '宁德时代'; alertHigh = 0.0; alertLow = 0.0 },
      @{ code = '510300'; name = '沪深300ETF'; alertHigh = 0.0; alertLow = 0.0 }
    )
    holdings = @{}
    cash = 0.0
  }
}

function Read-SettingsFile([string]$path){
  $def = Get-DefaultSettings
  if(-not (Test-Path $path)){ return $def }
  try {
    $j = ConvertFrom-Json ([IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8))
    if($j.interval -and [int]$j.interval -ge 1){ $def.interval = [int]$j.interval }
    if($j.sentimentEvery -and [int]$j.sentimentEvery -ge 5){ $def.sentimentEvery = [int]$j.sentimentEvery }
    if($null -ne $j.alertPercent){ $v = [double]$j.alertPercent; if($v -ge 0){ $def.alertPercent = $v } }
    if($j.alerts){
      foreach($k in @('price','limit','swing','breadth')){
        if($null -ne $j.alerts.$k){ $def.alerts[$k] = [bool]$j.alerts.$k }
      }
    }
    if($j.hotkeys){
      foreach($k in @('togglePet','togglePanel','refresh','settings','openApp')){
        if($null -ne $j.hotkeys.$k -and [string]$j.hotkeys.$k){ $def.hotkeys[$k] = [string]$j.hotkeys.$k }
      }
    }
    if($null -ne $j.autoStart){ $def.autoStart = [bool]$j.autoStart }
    if($null -ne $j.autoHide){ $def.autoHide = [bool]$j.autoHide }
    if($j.indexes){
      $list = @()
      foreach($ix in @($j.indexes)){
        if(-not $ix -or -not $ix.code){ continue }
        $list += @{ code = (ConvertTo-IndexCode ([string]$ix.code)); name = ([string]$ix.name) }
        if($list.Count -ge 3){ break }
      }
      if($list.Count -gt 0){ $def.indexes = $list }
    }
  } catch {}
  return $def
}

function Write-SettingsFile([string]$path, $cfg){
  try {
    $out = @{
      version = 1
      interval = [int]$cfg.interval
      sentimentEvery = [int]$cfg.sentimentEvery
      alertPercent = [double]$cfg.alertPercent
      alerts = @{
        price = [bool]$cfg.alerts.price
        limit = [bool]$cfg.alerts.limit
        swing = [bool]$cfg.alerts.swing
        breadth = [bool]$cfg.alerts.breadth
      }
      hotkeys = @{
        togglePet = [string]$cfg.hotkeys.togglePet
        togglePanel = [string]$cfg.hotkeys.togglePanel
        refresh = [string]$cfg.hotkeys.refresh
        settings = [string]$cfg.hotkeys.settings
        openApp = [string]$cfg.hotkeys.openApp
      }
      autoStart = [bool]$cfg.autoStart
      autoHide = [bool]$cfg.autoHide
      indexes = @($cfg.indexes)
    }
    $json = ConvertTo-Json -InputObject $out -Depth 8
    $tmp = $path + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $path){ [IO.File]::Delete($path) }
    [IO.File]::Move($tmp, $path)
    return $true
  } catch { return $false }
}

function Normalize-Account($j){
  $acct = @{ user = ''; source = 'local'; updatedAt = 0; watchlist = @(); holdings = @{}; cash = 0.0 }
  if(-not $j){ return $acct }
  if($j.user){ $acct.user = ([string]$j.user).Trim() }
  if($acct.user.Length -gt 20){ $acct.user = $acct.user.Substring(0, 20) }
  if($j.source){ $acct.source = [string]$j.source }
  if($null -ne $j.updatedAt){ $acct.updatedAt = [long]$j.updatedAt } elseif($null -ne $j.at){ $acct.updatedAt = [long]$j.at }
  if($null -ne $j.cash){ $acct.cash = To-Num $j.cash }
  $seen = @{}
  foreach($w in @($j.watchlist)){
    if(-not $w){ continue }
    $c = ConvertTo-PlainCode ([string]$w.code)
    if($c -notmatch '^\d{6}$' -or $seen.ContainsKey($c)){ continue }
    $seen[$c] = $true
    $nm = ([string]$w.name).Trim()
    if($nm.Length -gt 24){ $nm = $nm.Substring(0, 24) }
    $hi = To-Num $w.alertHigh
    $lo = To-Num $w.alertLow
    if($hi -lt 0){ $hi = 0.0 }
    if($lo -lt 0){ $lo = 0.0 }
    $acct.watchlist += @{ code = $c; name = $nm; alertHigh = $hi; alertLow = $lo }
    if($acct.watchlist.Count -ge 60){ break }
  }
  if($j.holdings){
    foreach($p in $j.holdings.PSObject.Properties){
      $c = ConvertTo-PlainCode ([string]$p.Name)
      if($c -notmatch '^\d{6}$'){ continue }
      $qty = To-Num $p.Value.qty
      $cost = To-Num $p.Value.cost
      if($qty -gt 0){ $acct.holdings[$c] = @{ qty = $qty; cost = $cost } }
    }
  }
  return $acct
}

function Write-AccountFile([string]$path, $acct){
  try {
    $out = @{
      version = 1
      user = [string]$acct.user
      source = [string]$acct.source
      updatedAt = [long]$acct.updatedAt
      watchlist = @($acct.watchlist)
      holdings = $acct.holdings
      cash = [double]$acct.cash
    }
    if($out.updatedAt -le 0){ $out.updatedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() }
    if($null -eq $out.holdings){ $out.holdings = @{} }
    $json = ConvertTo-Json -InputObject $out -Depth 8 -Compress
    $tmp = $path + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $path){ [IO.File]::Delete($path) }
    [IO.File]::Move($tmp, $path)
    return $true
  } catch { return $false }
}

function Read-AccountFile([string]$path){
  try {
    if(-not (Test-Path $path)){ return Get-DefaultAccount }
    $raw = [IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    if(-not $raw){ return Get-DefaultAccount }
    return (Normalize-Account (ConvertFrom-Json $raw))
  } catch { return Get-DefaultAccount }
}

function ConvertFrom-LegacyConfig([string]$path){
  $acct = @{ user = ''; source = 'local'; updatedAt = 0; watchlist = @(); holdings = @{}; cash = 0.0 }
  if(-not (Test-Path $path)){ return $acct }
  try {
    $j = ConvertFrom-Json ([IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8))
    $seen = @{}
    foreach($w in @($j.watchlist)){
      if(-not $w -or -not $w.code){ continue }
      $c = ConvertTo-PlainCode ([string]$w.code)
      if($c -notmatch '^\d{6}$' -or $seen.ContainsKey($c)){ continue }
      $seen[$c] = $true
      $acct.watchlist += @{ code = $c; name = ([string]$w.name); alertHigh = (To-Num $w.alertHigh); alertLow = (To-Num $w.alertLow) }
      $qty = To-Num $w.qty
      $cost = To-Num $w.cost
      if($qty -gt 0){ $acct.holdings[$c] = @{ qty = $qty; cost = $cost } }
    }
  } catch {}
  return $acct
}

function Build-EffectiveWatch($acct){
  $list = @()
  if(-not $acct){ return $list }
  $seen = @{}
  $hold = $acct.holdings
  foreach($w in @($acct.watchlist)){
    if(-not $w){ continue }
    $code = ConvertTo-PlainCode ([string]$w.code)
    if($code -notmatch '^\d{6}$' -or $seen.ContainsKey($code)){ continue }
    $seen[$code] = $true
    $nm = ([string]$w.name).Trim()
    if(-not $nm){ $nm = $code }
    $qty = 0.0; $cost = 0.0
    if($hold -and $hold.ContainsKey($code)){
      $qty = [double]$hold[$code].qty
      $cost = [double]$hold[$code].cost
    }
    if($qty -le 0){ $qty = 0.0; $cost = 0.0 }
    $hi = 0.0; $lo = 0.0
    if($null -ne $w.alertHigh){ $hi = [double]$w.alertHigh }
    if($null -ne $w.alertLow){ $lo = [double]$w.alertLow }
    $list += @{ code = $code; name = $nm; cost = $cost; qty = $qty; alertHigh = $hi; alertLow = $lo }
    if($list.Count -ge 60){ break }
  }
  if($hold){
    foreach($code in @($hold.Keys)){
      if($list.Count -ge 60){ break }
      if($seen.ContainsKey($code)){ continue }
      $h = $hold[$code]
      if(-not $h -or [double]$h.qty -le 0){ continue }
      $seen[$code] = $true
      $list += @{ code = $code; name = $code; cost = [double]$h.cost; qty = [double]$h.qty; alertHigh = 0.0; alertLow = 0.0 }
    }
  }
  return $list
}

function Initialize-DataDir {
  try {
    if(-not (Test-Path $script:DataDir)){ [void](New-Item -ItemType Directory -Path $script:DataDir -Force) }
    $cacheDir = Join-Path $script:DataDir 'cache'
    if(-not (Test-Path $cacheDir)){ [void](New-Item -ItemType Directory -Path $cacheDir -Force) }
    $logDir = Join-Path $script:DataDir 'logs'
    if(-not (Test-Path $logDir)){ [void](New-Item -ItemType Directory -Path $logDir -Force) }
  } catch {}
  $isDefault = ($script:DataDir -eq $script:defaultDataDir)
  $legacyCfgPath = Join-Path $script:RootDir 'pet-config.json'
  $legacyAcctPath = Join-Path $script:RootDir 'pet-account.json'
  $legacyStatePath = Join-Path $script:RootDir 'pet-state.json'
  # 设置
  if(-not (Test-Path $script:settingsPath)){
    $s = Get-DefaultSettings
    if($isDefault -and (Test-Path $legacyCfgPath)){
      try {
        $j = ConvertFrom-Json ([IO.File]::ReadAllText($legacyCfgPath, [System.Text.Encoding]::UTF8))
        if($j.interval -and [int]$j.interval -ge 1){ $s.interval = [int]$j.interval }
        if($j.sentimentEvery -and [int]$j.sentimentEvery -ge 5){ $s.sentimentEvery = [int]$j.sentimentEvery }
        if($j.alertPercent -and [double]$j.alertPercent -gt 0){ $s.alertPercent = [double]$j.alertPercent }
        if($j.indexes){
          $list = @()
          foreach($ix in @($j.indexes)){
            if(-not $ix -or -not $ix.code){ continue }
            $list += @{ code = (ConvertTo-IndexCode ([string]$ix.code)); name = ([string]$ix.name) }
            if($list.Count -ge 3){ break }
          }
          if($list.Count -gt 0){ $s.indexes = $list }
        }
      } catch {}
    }
    [void](Write-SettingsFile $script:settingsPath $s)
  }
  # 账户
  if(-not (Test-Path $script:accountPath)){
    $acct = $null
    if($isDefault){
      $legacyFromCfg = $null
      if(Test-Path $legacyCfgPath){ $legacyFromCfg = ConvertFrom-LegacyConfig $legacyCfgPath }
      if(Test-Path $legacyAcctPath){
        try {
          $la = Normalize-Account (ConvertFrom-Json ([IO.File]::ReadAllText($legacyAcctPath, [System.Text.Encoding]::UTF8)))
          $la.source = 'platform'
          if($la.updatedAt -le 0){ $la.updatedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() }
          if($legacyFromCfg){
            $map = @{}
            foreach($w in @($legacyFromCfg.watchlist)){ $map[[string]$w.code] = $w }
            foreach($w in @($la.watchlist)){
              if($map.ContainsKey([string]$w.code)){
                $w.alertHigh = [double]$map[[string]$w.code].alertHigh
                $w.alertLow = [double]$map[[string]$w.code].alertLow
              }
            }
          }
          if(@($la.watchlist).Count -gt 0 -or @($la.holdings.Keys).Count -gt 0){ $acct = $la }
        } catch {}
      }
      if(-not $acct -and $legacyFromCfg -and (@($legacyFromCfg.watchlist).Count -gt 0 -or @($legacyFromCfg.holdings.Keys).Count -gt 0)){
        $acct = $legacyFromCfg
      }
    }
    if(-not $acct){ $acct = Get-DefaultAccount }
    [void](Write-AccountFile $script:accountPath $acct)
  }
  # 窗口状态
  if($isDefault -and (-not (Test-Path $script:statePath)) -and (Test-Path $legacyStatePath)){
    try { Copy-Item -Path $legacyStatePath -Destination $script:statePath -Force } catch {}
  }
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
    # 读取现有账户，保留本机设置的到价上下限与已有名称
    $oldByCode = @{}
    if(Test-Path $path){
      try {
        $cur = Normalize-Account (ConvertFrom-Json ([IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)))
        foreach($w in @($cur.watchlist)){ $oldByCode[[string]$w.code] = $w }
      } catch {}
    }
    $wl = @()
    foreach($w in @($j.watchlist)){
      if(-not $w){ continue }
      $c = ([string]$w.code).Trim()
      if($c -notmatch '^\d{6}$'){ continue }
      $nm = ([string]$w.name).Trim()
      if($nm.Length -gt 24){ $nm = $nm.Substring(0, 24) }
      $hi = 0.0; $lo = 0.0
      if($oldByCode.ContainsKey($c)){
        $hi = [double]$oldByCode[$c].alertHigh
        $lo = [double]$oldByCode[$c].alertLow
        if(-not $nm){ $nm = [string]$oldByCode[$c].name }
      }
      $wl += @{ code = $c; name = $nm; alertHigh = $hi; alertLow = $lo }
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
      user = $user
      source = 'platform'
      updatedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      watchlist = $wl
      holdings = $hold
      cash = (To-Num $j.cash)
    }
    return (Write-AccountFile $path $acct)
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
  param([string]$DataFile, [string]$SettingsFile, [string]$AccountFile, [string]$RefreshFlag = '', [switch]$Once)
  $lastSentAt = [DateTime]::MinValue
  $breadth = $null
  $limits = $null
  while($true){
    $started = Get-Date
    if($RefreshFlag -and (Test-Path $RefreshFlag)){
      try { Remove-Item $RefreshFlag -Force -ErrorAction SilentlyContinue } catch {}
      $lastSentAt = [DateTime]::MinValue
    }
    $cfg = Read-SettingsFile $SettingsFile
    $interval = 3
    if($cfg.interval -and [int]$cfg.interval -ge 1){ $interval = [int]$cfg.interval }
    $sentEvery = 15
    if($cfg.sentimentEvery -and [int]$cfg.sentimentEvery -ge 5){ $sentEvery = [int]$cfg.sentimentEvery }

    $idx = @($cfg.indexes)
    $acct = Read-AccountFile $AccountFile
    $watch = @()
    $seen = @{}
    foreach($w in @($acct.watchlist)){
      if(-not $w){ continue }
      $c = ConvertTo-PlainCode ([string]$w.code)
      if($c -notmatch '^\d{6}$' -or $seen.ContainsKey($c)){ continue }
      $seen[$c] = $true
      $nm = [string]$w.name
      if(-not $nm){ $nm = $c }
      $watch += @{ code = $c; name = $nm }
      if($watch.Count -ge 60){ break }
    }
    foreach($code in @($acct.holdings.Keys)){
      if($watch.Count -ge 60){ break }
      if($seen.ContainsKey($code)){ continue }
      $h = $acct.holdings[$code]
      if(-not $h -or [double]$h.qty -le 0){ continue }
      $seen[$code] = $true
      $watch += @{ code = $code; name = $code }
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
    $wakeAt = (Get-Date).AddSeconds($sleep)
    while((Get-Date) -lt $wakeAt){
      if($RefreshFlag -and (Test-Path $RefreshFlag)){ break }
      Start-Sleep -Milliseconds 150
    }
  }
}

Initialize-DataDir

if($FetchLoop){
  Run-FetchLoop -DataFile $script:dataFile -SettingsFile $script:settingsPath -AccountFile $script:accountPath -RefreshFlag $script:refreshFlag -Once:$FetchOnce
  exit 0
}
if($FetchOnce){
  Run-FetchLoop -DataFile $script:dataFile -SettingsFile $script:settingsPath -AccountFile $script:accountPath -RefreshFlag $script:refreshFlag -Once:$true
  try { [IO.File]::ReadAllText($script:dataFile, [System.Text.Encoding]::UTF8) | Write-Output } catch {}
  exit 0
}
if($BridgeLoop){
  Run-BridgeLoop -AccountFile $script:accountPath -Port $Port
  exit 0
}

# ==================== UI 模式 ====================
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# 全局快捷键 Win32 API
try {
  if(-not ('HotkeyNative' -as [type])){
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HotkeyNative {
  [DllImport("user32.dll", SetLastError=true)] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
"@
  }
} catch {}

# 单实例
$script:mutex = New-Object System.Threading.Mutex($false, 'Global\DingPaiTaiPetWidget')
$gotMutex = $false
try { $gotMutex = $script:mutex.WaitOne(0, $false) } catch { $gotMutex = $false }
if(-not $gotMutex){
  try { [IO.File]::WriteAllText($script:activateFlag, (Get-Date).ToString('o')) } catch {}
  exit 0
}

Write-PetLog 'ui start'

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
      <MenuItem x:Name="MenuItemSettings" Header="设置…"/>
      <Separator/>
      <MenuItem x:Name="MenuItemOpenApp" Header="打开盯盘台"/>
      <MenuItem x:Name="MenuItemHide" Header="隐藏桌宠（托盘可恢复）"/>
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

      <Border x:Name="PlatformSwitch" HorizontalAlignment="Center" Margin="0,7,0,0" Padding="11,5,8,5" CornerRadius="13"
              Background="#F2FFFFFF" BorderBrush="#1A94A3B8" BorderThickness="1" Cursor="Hand" ToolTip="打开盯盘台">
        <Border.Effect>
          <DropShadowEffect BlurRadius="10" ShadowDepth="1" Direction="270" Opacity="0.10" Color="#0F172A"/>
        </Border.Effect>
        <StackPanel Orientation="Horizontal">
          <TextBlock Text="盯盘台" FontSize="10.5" FontWeight="SemiBold" Foreground="#475569" VerticalAlignment="Center"/>
          <Border x:Name="PlatformTrack" Width="30" Height="16" CornerRadius="8" Background="#CBD5E1" Margin="8,0,0,0">
            <Ellipse x:Name="PlatformKnob" Width="12" Height="12" Fill="#FFFFFF" HorizontalAlignment="Left" Margin="2,0,0,0"/>
          </Border>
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
$script:cfg = Read-SettingsFile $script:settingsPath
$script:acct = Read-AccountFile $script:accountPath
$script:effWatch = Build-EffectiveWatch $script:acct
$script:acctSig = ''
$script:acctMtime = [DateTime]::MinValue
$script:acctAnnounced = $false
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
$script:hidden = $false
$script:offHourHidden = $false
$script:offHourOverride = $false
$script:hwnd = [IntPtr]::Zero
$script:hwndSource = $null
$script:hwndHook = $null
$script:hotkeyMap = @{ 1 = 'togglePet'; 2 = 'togglePanel'; 3 = 'refresh'; 4 = 'settings'; 5 = 'openApp' }
$script:hotkeyRegistered = @{}
$script:tray = $null
$script:trayIcon = $null
$script:trayBmp = $null
$script:settingsOpen = $false
$script:setWin = $null
$script:setEls = @{}
$script:setRows = @()
$script:setIdxRows = @()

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

# ==================== 账户视图（本机 account.json；平台同步时由桥接子进程更新） ====================
function Update-WatchHeader {
  try {
    $user = ([string]$script:acct.user).Trim()
    $title = '自选 / 持仓'
    if($user){ $title = '自选 / 持仓 · ' + $user }
    Set-Text $script:els['WatchTitle'] $title
    if($script:els['WatchTitle']){
      $tip = '本机自选'
      if([string]$script:acct.source -eq 'platform'){ $tip = '平台同步' }
      try {
        $ms = [long]$script:acct.updatedAt
        if($ms -gt 0){ $tip += ' · ' + [DateTimeOffset]::FromUnixTimeMilliseconds($ms).LocalDateTime.ToString('HH:mm') }
      } catch {}
      $script:els['WatchTitle'].ToolTip = $tip
    }
  } catch {}
}

function Apply-AccountData($acct, [switch]$Silent){
  if(-not $acct){ return }
  $list = Build-EffectiveWatch $acct
  $user = ([string]$acct.user).Trim()
  $src = ([string]$acct.source).Trim()
  $sigParts = @()
  foreach($it in $list){
    $sigParts += ("{0}|{1}|{2}|{3}|{4}|{5}" -f $it.code, $it.name, $it.cost, $it.qty, $it.alertHigh, $it.alertLow)
  }
  $sig = ($sigParts -join ';') + '#' + $user + '#' + $src
  $prevUser = ''
  $prevSrc = ''
  if($script:acct){ $prevUser = ([string]$script:acct.user).Trim(); $prevSrc = ([string]$script:acct.source).Trim() }
  $script:acct = $acct
  Update-WatchHeader
  if($sig -eq $script:acctSig){ return }
  $script:acctSig = $sig
  $script:effWatch = $list
  Build-WatchRows
  if($script:lastData){ Apply-Data $script:lastData }
  if($Silent){ return }
  $switched = ($user -ne $prevUser) -or ($src -ne $prevSrc)
  if($src -eq 'platform' -and ((!$script:acctAnnounced) -or $switched)){
    $script:acctAnnounced = $true
    $msg = '已同步平台账户'
    if($user){ $msg = '已同步账户「' + $user + '」' }
    Show-Bubble $msg 3 -Calm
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
    $acct = Normalize-Account (ConvertFrom-Json $raw)
    $script:acctMtime = $fi.LastWriteTimeUtc
    Apply-AccountData $acct
  } catch {}
}

# ==================== 渲染 ====================
function Build-WatchRows {
  $panel = $script:els['WatchRows']
  if(-not $panel){ return }
  $panel.Children.Clear()
  $script:watchRefs = @{}
  $items = @($script:effWatch)
  if($items.Count -le 0){
    $tv = New-Object System.Windows.Controls.TextBlock
    $tv.Text = '还没有自选，右键「设置」添加'
    $tv.FontSize = 11
    $tv.Foreground = $script:mutedBrush
    $tv.Margin = New-Object System.Windows.Thickness(4,10,4,10)
    $tv.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    [void]$panel.Children.Add($tv)
    return
  }
  foreach($w in $items){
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
  if(-not (Test-IsTradingTime)){ return 'sleep' }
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
  $al = $script:cfg.alerts
  $th = [double]$script:cfg.alertPercent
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
    if($cfgItem -and $al.price){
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
    if($al.limit -and -not $isEtf){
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
    if($al.swing -and $th -gt 0){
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
  }
  # 大盘情绪
  $b = $data.breadth
  if($b -and $al.breadth){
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
  return (-not (Test-IsTradingTime))
}

function Show-Summary {
  $data = $script:lastData
  if(-not $data){ Show-Bubble '行情加载中' 4 -Calm; return }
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
  # 0) 再次打开应用 → 唤出桌宠
  try {
    if(Test-Path $script:activateFlag){
      try { Remove-Item $script:activateFlag -Force -ErrorAction SilentlyContinue } catch {}
      if($script:hidden -or $script:offHourHidden){
        Show-PetWindow
        Write-PetLog 'activate: shown'
      } else {
        try { $script:win.Activate() } catch {}
        Write-PetLog 'activate: focused'
      }
    }
  } catch {}
  Update-TradingVisibility
  # 账户同步文件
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
    $target = $script:win
    if($script:settingsOpen -and $script:setWin){ $target = $script:setWin }
    $w = [int][Math]::Ceiling($target.ActualWidth)
    $h = [int][Math]::Ceiling($target.ActualHeight)
    if($w -lt 1 -or $h -lt 1){ return }
    $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap -ArgumentList $w, $h, 96.0, 96.0, ([System.Windows.Media.PixelFormats]::Pbgra32)
    $rtb.Render($target)
    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $fs = [IO.File]::Open($path, [IO.FileMode]::Create)
    try { $enc.Save($fs) } finally { $fs.Close() }
  } catch {
    $errFile = Join-Path $env:TEMP 'dingpantai-pet-shot-error.log'
    try { [IO.File]::WriteAllText($errFile, $_.Exception.Message) } catch {}
  }
}

# ==================== 全局快捷键 / 托盘 / 窗口显示 ====================
function ConvertTo-HotkeySpec([string]$text){
  $t = ($text + '').Trim()
  if(-not $t){ return @{ ok = $false; error = '快捷键为空' } }
  $parts = $t -split '\+'
  $mods = 0
  $keyName = ''
  foreach($p in $parts){
    $x = $p.Trim()
    if(-not $x){ continue }
    $xl = $x.ToLower()
    if($xl -eq 'ctrl' -or $xl -eq 'control'){ $mods = $mods -bor 0x2 }
    elseif($xl -eq 'alt'){ $mods = $mods -bor 0x1 }
    elseif($xl -eq 'shift'){ $mods = $mods -bor 0x4 }
    elseif($xl -eq 'win' -or $xl -eq 'windows'){ $mods = $mods -bor 0x8 }
    else { $keyName = $x }
  }
  if(-not $keyName){ return @{ ok = $false; error = '缺少主按键' } }
  if($mods -eq 0){ return @{ ok = $false; error = '需要至少一个修饰键（Ctrl / Alt / Shift）' } }
  $ku = $keyName.ToUpper()
  $vk = 0
  if($ku.Length -eq 1 -and $ku -match '^[A-Z0-9]$'){
    $vk = [int][char]$ku
  } elseif($ku -match '^F([1-9]|1[0-2])$'){
    $vk = 0x70 + [int]$Matches[1] - 1
  } else {
    try {
      $k = [System.Windows.Forms.Keys]::Parse([System.Windows.Forms.Keys], $keyName, $true)
      $vk = [int]$k
    } catch { $vk = 0 }
  }
  if($vk -le 0){ return @{ ok = $false; error = ('无法识别的按键：' + $keyName) } }
  $names = @()
  if($mods -band 0x2){ $names += 'Ctrl' }
  if($mods -band 0x1){ $names += 'Alt' }
  if($mods -band 0x4){ $names += 'Shift' }
  if($mods -band 0x8){ $names += 'Win' }
  $label = ($names -join '+') + '+' + $ku
  return @{ ok = $true; mods = [uint32]$mods; vk = [uint32]$vk; label = $label }
}

function Register-AllHotkeys {
  try {
    foreach($id in @($script:hotkeyRegistered.Keys)){
      try { [HotkeyNative]::UnregisterHotKey($script:hwnd, [int]$id) } catch {}
    }
    $script:hotkeyRegistered = @{}
    if($script:hwnd -eq [IntPtr]::Zero){ return }
    foreach($id in @(1, 2, 3, 4, 5)){
      $action = $script:hotkeyMap[$id]
      $txt = [string]$script:cfg.hotkeys[$action]
      $spec = ConvertTo-HotkeySpec $txt
      if(-not $spec.ok){ Write-PetLog ('hotkey invalid: {0} = {1} ({2})' -f $action, $txt, $spec.error); continue }
      try {
        $ok = [HotkeyNative]::RegisterHotKey($script:hwnd, [int]$id, [uint32]($spec.mods -bor 0x4000), [uint32]$spec.vk)
        if($ok){
          $script:hotkeyRegistered[$id] = $spec.label
          Write-PetLog ('hotkey ok: {0} = {1}' -f $action, $spec.label)
        } else {
          Write-PetLog ('hotkey failed: {0} = {1} (winerr {2})' -f $action, $spec.label, [System.Runtime.InteropServices.Marshal]::GetLastWin32Error())
        }
      } catch { Write-PetLog ('hotkey error: {0} {1}' -f $action, $_.Exception.Message) }
    }
  } catch {}
}

function Unregister-AllHotkeys {
  try {
    if($script:hwnd -ne [IntPtr]::Zero){
      foreach($id in @($script:hotkeyRegistered.Keys)){
        try { [HotkeyNative]::UnregisterHotKey($script:hwnd, [int]$id) } catch {}
      }
    }
    $script:hotkeyRegistered = @{}
    if($script:hwndSource -and $script:hwndHook){
      try { [void]$script:hwndSource.RemoveHook($script:hwndHook) } catch {}
    }
  } catch {}
}

function Invoke-HotkeyAction([int]$id){
  $action = $script:hotkeyMap[$id]
  switch($action){
    'togglePet' { Toggle-PetVisibility }
    'togglePanel' { Set-Collapsed (-not $script:collapsed); Save-State; Write-PetLog 'hotkey: togglePanel' }
    'refresh' { Invoke-Refresh; Write-PetLog 'hotkey: refresh' }
    'settings' { Write-PetLog 'hotkey: settings'; Open-Settings }
    'openApp' { Write-PetLog 'hotkey: openApp'; Open-PlatformPage }
  }
}

function Initialize-Hotkeys {
  try {
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($script:win)
    $script:hwnd = $helper.Handle
    $src = [System.Windows.Interop.HwndSource]::FromHwnd($script:hwnd)
    $script:hwndSource = $src
    $handler = [System.Windows.Interop.HwndSourceHook]{
      param([IntPtr]$h, [int]$msg, [IntPtr]$wParam, [IntPtr]$lParam, [ref]$handled)
      if($msg -eq 0x0312){
        try { Invoke-HotkeyAction $wParam.ToInt32() } catch {}
        $handled.Value = $true
      }
    }
    $src.AddHook($handler)
    $script:hwndHook = $handler
  } catch { Write-PetLog ('hotkey init error: ' + $_.Exception.Message) }
  Register-AllHotkeys
  Update-MenuLabels
}

function Update-MenuLabels {
  try {
    $h = $script:cfg.hotkeys
    $m = $script:win.FindName('MenuItemToggle')
    if($m){ $m.Header = ('收起 / 展开行情  ' + [string]$h.togglePanel) }
    $m = $script:win.FindName('MenuItemRefresh')
    if($m){ $m.Header = ('立即刷新  ' + [string]$h.refresh) }
    $m = $script:win.FindName('MenuItemSettings')
    if($m){ $m.Header = ('设置…  ' + [string]$h.settings) }
    $m = $script:win.FindName('MenuItemOpenApp')
    if($m){ $m.Header = ('打开盯盘台  ' + [string]$h.openApp) }
    $m = $script:win.FindName('MenuItemHide')
    if($m){ $m.Header = ('隐藏桌宠  ' + [string]$h.togglePet) }
  } catch {}
}

function Show-PetWindow {
  try {
    $script:hidden = $false
    $script:offHourHidden = $false
    if($script:cfg.autoHide -and -not (Test-IsTradingTime)){ $script:offHourOverride = $true }
    $script:win.Show()
    $script:win.Topmost = $true
    $script:win.Activate()
  } catch {}
  Write-PetLog 'pet shown'
}
function Hide-PetWindow {
  try {
    $script:hidden = $true
    $script:offHourHidden = $false
    $script:offHourOverride = $false
    $script:win.Hide()
  } catch {}
  Write-PetLog 'pet hidden'
}
function Toggle-PetVisibility {
  if($script:hidden -or $script:offHourHidden){ Show-PetWindow } else { Hide-PetWindow }
}

function Update-TradingVisibility {
  try {
    if(-not $script:cfg.autoHide){
      if($script:offHourHidden){
        $script:offHourHidden = $false
        if(-not $script:hidden){
          $script:win.Show()
          $script:win.Topmost = $true
          Write-PetLog 'off-hours shown'
        }
      }
      return
    }
    if(-not (Test-IsTradingTime)){
      if(-not $script:offHourHidden -and -not $script:hidden -and -not $script:offHourOverride){
        $script:offHourHidden = $true
        try { $script:win.Hide() } catch {}
        Write-PetLog 'off-hours hidden'
      }
    } else {
      $script:offHourOverride = $false
      if($script:offHourHidden){
        $script:offHourHidden = $false
        if(-not $script:hidden){
          try { $script:win.Show(); $script:win.Topmost = $true } catch {}
          Write-PetLog 'off-hours shown'
        }
      }
    }
  } catch {}
}

function Get-PlatformPath {
  $p = Join-Path $script:RootDir 'index.html'
  if(Test-Path $p){ return $p }
  $p = Join-Path (Split-Path -Parent $script:RootDir) 'index.html'
  if(Test-Path $p){ return $p }
  return ''
}

function Open-PlatformPage {
  try {
    $p = Get-PlatformPath
    if($p){ Start-Process -FilePath $p }
    else { Show-Bubble '找不到平台页面' 3 -Calm }
  } catch {}
}

function Flash-PlatformSwitch {
  try {
    $knob = $script:win.FindName('PlatformKnob')
    $track = $script:win.FindName('PlatformTrack')
    if($knob){ $knob.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right }
    if($track){ $track.Background = New-Brush '#2563EB' }
    $t = New-Object System.Windows.Threading.DispatcherTimer
    $t.Interval = [TimeSpan]::FromMilliseconds(900)
    $t.Add_Tick({
      $t.Stop()
      try {
        $k = $script:win.FindName('PlatformKnob')
        $tr = $script:win.FindName('PlatformTrack')
        if($k){ $k.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Left }
        if($tr){ $tr.Background = New-Brush '#CBD5E1' }
      } catch {}
    })
    $t.Start()
  } catch {}
}

function Invoke-Refresh {
  try {
    $dir = Split-Path -Parent $script:refreshFlag
    if(-not (Test-Path $dir)){ [void](New-Item -ItemType Directory -Path $dir -Force) }
    [IO.File]::WriteAllText($script:refreshFlag, (Get-Date).ToString('o'))
  } catch {}
  $script:dataMtime = [DateTime]::MinValue
  Tick-All
  Write-PetLog 'refresh requested'
}

function Initialize-Tray {
  try {
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $b1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 188, 99))
    $b2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 154, 162))
    $b3 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 58, 42, 31))
    $g.FillEllipse($b1, 1, 3, 30, 28)
    $g.FillEllipse($b2, 6, 20, 6, 4)
    $g.FillEllipse($b2, 20, 20, 6, 4)
    $g.FillEllipse($b3, 10, 11, 4, 6)
    $g.FillEllipse($b3, 18, 11, 4, 6)
    $b1.Dispose(); $b2.Dispose(); $b3.Dispose(); $g.Dispose()
    $hicon = $bmp.GetHicon()
    $script:trayIcon = [System.Drawing.Icon]::FromHandle($hicon)
    $script:trayBmp = $bmp
    $script:tray = New-Object System.Windows.Forms.NotifyIcon
    $script:tray.Icon = $script:trayIcon
    $script:tray.Text = '盯盘桌宠'
    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $mi1 = New-Object System.Windows.Forms.ToolStripMenuItem('显示 / 隐藏桌宠')
    $mi1.Add_Click({ Toggle-PetVisibility })
    [void]$menu.Items.Add($mi1)
    $mi2 = New-Object System.Windows.Forms.ToolStripMenuItem('设置…')
    $mi2.Add_Click({ Open-Settings })
    [void]$menu.Items.Add($mi2)
    $mi3 = New-Object System.Windows.Forms.ToolStripMenuItem('立即刷新')
    $mi3.Add_Click({ Invoke-Refresh })
    [void]$menu.Items.Add($mi3)
    $mi4 = New-Object System.Windows.Forms.ToolStripMenuItem('打开盯盘台')
    $mi4.Add_Click({ Open-PlatformPage })
    [void]$menu.Items.Add($mi4)
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
    $mi5 = New-Object System.Windows.Forms.ToolStripMenuItem('退出桌宠')
    $mi5.Add_Click({ try { $script:win.Close() } catch {} })
    [void]$menu.Items.Add($mi5)
    $script:tray.ContextMenuStrip = $menu
    $script:tray.Add_DoubleClick({ Show-PetWindow })
    $script:tray.Visible = $true
  } catch { Write-PetLog ('tray init error: ' + $_.Exception.Message) }
}

function Stop-Tray {
  try { if($script:tray){ $script:tray.Visible = $false; $script:tray.Dispose(); $script:tray = $null } } catch {}
  try { if($script:trayIcon){ $script:trayIcon.Dispose(); $script:trayIcon = $null } } catch {}
  $script:trayBmp = $null
}

# 开机自动启动（HKCU Run）
$script:autoStartKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$script:autoStartName = 'DingPaiTaiPet'
function Test-AutoStart {
  try {
    $item = Get-ItemProperty -Path $script:autoStartKey -ErrorAction Stop
    $prop = $item.PSObject.Properties[$script:autoStartName]
    if($prop){ return [bool]$prop.Value }
    return $false
  } catch { return $false }
}
function Set-AutoStart([bool]$on){
  try {
    if($on){
      $exe = Join-Path $script:RootDir 'DingPaiTaiPet.exe'
      if(Test-Path $exe){
        $cmd = '"' + $exe + '"'
      } else {
        $scriptFile = Join-Path $script:RootDir 'pet.ps1'
        $cmd = 'powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $scriptFile + '"'
      }
      Set-ItemProperty -Path $script:autoStartKey -Name $script:autoStartName -Value $cmd -ErrorAction Stop
    } else {
      Remove-ItemProperty -Path $script:autoStartKey -Name $script:autoStartName -ErrorAction SilentlyContinue
    }
    return $true
  } catch { return $false }
}

# ==================== 设置窗口 ====================
$script:settingsXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="盯盘桌宠 · 设置" Width="660" Height="700" MinWidth="600" MinHeight="580"
        WindowStartupLocation="CenterScreen" Background="#F2F5FA"
        FontFamily="Microsoft YaHei UI" TextOptions.TextFormattingMode="Display"
        Topmost="True" ShowInTaskbar="True">
  <Window.Resources>
    <Style TargetType="TextBox">
      <Setter Property="Height" Value="28"/>
      <Setter Property="Padding" Value="6,3"/>
      <Setter Property="BorderBrush" Value="#D8E0EC"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Background" Value="White"/>
      <Setter Property="Foreground" Value="#1F2937"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="VerticalContentAlignment" Value="Center"/>
    </Style>
    <Style TargetType="Button">
      <Setter Property="Height" Value="28"/>
      <Setter Property="Padding" Value="12,0"/>
      <Setter Property="Margin" Value="6,0,0,0"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="BorderBrush" Value="#D8E0EC"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Foreground" Value="#334155"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Cursor" Value="Hand"/>
    </Style>
    <Style TargetType="CheckBox">
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Foreground" Value="#334155"/>
      <Setter Property="VerticalContentAlignment" Value="Center"/>
    </Style>
    <Style TargetType="TabControl">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="TabControl">
            <Grid>
              <Grid.RowDefinitions>
                <RowDefinition Height="Auto"/>
                <RowDefinition Height="*"/>
              </Grid.RowDefinitions>
              <TabPanel Grid.Row="0" IsItemsHost="True" HorizontalAlignment="Left" Margin="0,0,0,6"/>
              <ContentPresenter Grid.Row="1" ContentSource="SelectedContent"/>
            </Grid>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style TargetType="TabItem">
      <Setter Property="Foreground" Value="#64748B"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="TabItem">
            <Border x:Name="Bd" Background="Transparent" BorderBrush="Transparent" BorderThickness="0,0,0,2" Padding="12,7" Margin="0,0,6,0">
              <ContentPresenter ContentSource="Header" HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsSelected" Value="True">
                <Setter TargetName="Bd" Property="BorderBrush" Value="#2563EB"/>
                <Setter Property="Foreground" Value="#1D4ED8"/>
                <Setter Property="FontWeight" Value="SemiBold"/>
              </Trigger>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter Property="Foreground" Value="#1E293B"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>
  <Grid>
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
      <RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>
    <Border Grid.Row="0" Background="#0F1B2D" Padding="20,14">
      <StackPanel>
        <TextBlock Text="盯盘桌宠 · 设置" Foreground="#FFFFFF" FontSize="17" FontWeight="Bold"/>
        <TextBlock x:Name="SetSyncLine" Foreground="#9FB0C8" FontSize="11" Margin="0,4,0,0" Text="账户与本机数据"/>
      </StackPanel>
    </Border>
    <TabControl x:Name="SetTabs" Grid.Row="1" Margin="16,10,16,8" Background="Transparent" BorderThickness="0" FontSize="12">
      <TabItem Header="自选与持仓">
        <Grid Margin="4,10,4,4">
          <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="*"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
          </Grid.RowDefinitions>
          <StackPanel Grid.Row="0" Orientation="Horizontal" Margin="0,0,0,8">
            <TextBlock Text="账户名" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
            <TextBox x:Name="SetAccountUser" Width="160"/>
            <TextBlock Text="显示在标题" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="8,0,0,0"/>
          </StackPanel>
          <Grid Grid.Row="1" Margin="9,0,23,4">
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width="*"/>
              <ColumnDefinition Width="70"/>
              <ColumnDefinition Width="78"/>
              <ColumnDefinition Width="78"/>
              <ColumnDefinition Width="78"/>
              <ColumnDefinition Width="46"/>
            </Grid.ColumnDefinitions>
            <TextBlock Text="名称 / 代码" Foreground="#94A3B8" FontSize="11" Margin="6,0,0,0"/>
            <TextBlock Grid.Column="1" Text="持仓数量" Foreground="#94A3B8" FontSize="11" Margin="2,0,0,0"/>
            <TextBlock Grid.Column="2" Text="成本价" Foreground="#94A3B8" FontSize="11" Margin="2,0,0,0"/>
            <TextBlock Grid.Column="3" Text="到价上限" Foreground="#94A3B8" FontSize="11" Margin="2,0,0,0"/>
            <TextBlock Grid.Column="4" Text="到价下限" Foreground="#94A3B8" FontSize="11" Margin="2,0,0,0"/>
          </Grid>
          <Border Grid.Row="2" Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8">
            <ScrollViewer VerticalScrollBarVisibility="Auto">
              <StackPanel x:Name="SetWatchRows" Margin="4,4"/>
            </ScrollViewer>
          </Border>
          <StackPanel Grid.Row="3" Orientation="Horizontal" Margin="0,10,0,0">
            <TextBlock Text="添加代码" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
            <TextBox x:Name="SetAddCode" Width="110" MaxLength="6"/>
            <Button x:Name="SetAddBtn" Content="添加"/>
            <TextBlock x:Name="SetAddHint" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="8,0,0,0"/>
          </StackPanel>
          <TextBlock Grid.Row="4" Margin="0,10,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="填了数量和成本才显示盈亏；到价为 0 表示不跟踪。平台登录时会用平台的自选 / 持仓覆盖此列表，到价保留。"/>
        </Grid>
      </TabItem>
      <TabItem Header="提醒">
        <StackPanel Margin="4,12,4,4">
          <Border Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8" Padding="14,10">
            <StackPanel>
              <CheckBox x:Name="SetAlertPrice" Content="到价提醒（上表里的到价上限 / 下限）" Margin="0,4"/>
              <CheckBox x:Name="SetAlertLimit" Content="涨跌停提醒" Margin="0,4"/>
              <CheckBox x:Name="SetAlertSwing" Content="3 分钟急拉 / 急跌提醒" Margin="0,4"/>
              <CheckBox x:Name="SetAlertBreadth" Content="两市普涨 / 普跌提醒" Margin="0,4"/>
            </StackPanel>
          </Border>
          <StackPanel Orientation="Horizontal" Margin="0,12,0,0">
            <TextBlock Text="急拉急跌阈值（百分点）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
            <TextBox x:Name="SetAlertPct" Width="70"/>
            <TextBlock Text="默认 2.0；填 0 关闭急拉急跌提醒" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="8,0,0,0"/>
          </StackPanel>
          <TextBlock Margin="0,12,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="冷却：到价 30 分钟，涨跌停 60 分钟，急拉急跌 15 分钟，普涨普跌 30 分钟。非交易时段不提醒。"/>
        </StackPanel>
      </TabItem>
      <TabItem Header="刷新与指数">
        <StackPanel Margin="4,12,4,4">
          <WrapPanel>
            <StackPanel Orientation="Horizontal" Margin="0,0,22,10">
              <TextBlock Text="行情刷新间隔（秒）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
              <TextBox x:Name="SetInterval" Width="60"/>
            </StackPanel>
            <StackPanel Orientation="Horizontal" Margin="0,0,22,10">
              <TextBlock Text="涨跌家数刷新间隔（秒）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
              <TextBox x:Name="SetSentEvery" Width="60"/>
            </StackPanel>
          </WrapPanel>
          <Border Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8" Padding="14,10" Margin="0,4,0,0">
            <StackPanel>
              <TextBlock Text="情绪卡片顶部指数（最多 3 个）" Foreground="#475569" FontSize="12" FontWeight="SemiBold" Margin="0,0,0,6"/>
              <StackPanel x:Name="SetIdxRows"/>
            </StackPanel>
          </Border>
          <TextBlock Margin="0,10,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="代码示例：sh000001 上证、sz399001 深证、sz399006 创业板、sh000300 沪深300。留空忽略。"/>
        </StackPanel>
      </TabItem>
      <TabItem Header="快捷键与其他">
        <StackPanel Margin="4,12,4,4">
          <Border Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8" Padding="14,10">
            <Grid>
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="120"/>
                <ColumnDefinition Width="150"/>
                <ColumnDefinition Width="*"/>
              </Grid.ColumnDefinitions>
              <Grid.RowDefinitions>
                <RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/>
              </Grid.RowDefinitions>
              <TextBlock Grid.Row="0" Grid.Column="0" Text="显示 / 隐藏桌宠" VerticalAlignment="Center" Foreground="#475569" Margin="0,4"/>
              <TextBox Grid.Row="0" Grid.Column="1" x:Name="SetHkTogglePet" Margin="0,4,10,4"/>
              <TextBlock Grid.Row="0" Grid.Column="2" Text="托盘可恢复" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
              <TextBlock Grid.Row="1" Grid.Column="0" Text="收起 / 展开行情" VerticalAlignment="Center" Foreground="#475569" Margin="0,4"/>
              <TextBox Grid.Row="1" Grid.Column="1" x:Name="SetHkTogglePanel" Margin="0,4,10,4"/>
              <TextBlock Grid.Row="1" Grid.Column="2" Text="只显示小猫" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
              <TextBlock Grid.Row="2" Grid.Column="0" Text="立即刷新行情" VerticalAlignment="Center" Foreground="#475569" Margin="0,4"/>
              <TextBox Grid.Row="2" Grid.Column="1" x:Name="SetHkRefresh" Margin="0,4,10,4"/>
              <TextBlock Grid.Row="2" Grid.Column="2" Text="立即拉取最新行情" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
              <TextBlock Grid.Row="3" Grid.Column="0" Text="打开设置" VerticalAlignment="Center" Foreground="#475569" Margin="0,4"/>
              <TextBox Grid.Row="3" Grid.Column="1" x:Name="SetHkSettings" Margin="0,4,10,4"/>
              <TextBlock Grid.Row="3" Grid.Column="2" Text="打开本窗口" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
              <TextBlock Grid.Row="4" Grid.Column="0" Text="打开盯盘台" VerticalAlignment="Center" Foreground="#475569" Margin="0,4"/>
              <TextBox Grid.Row="4" Grid.Column="1" x:Name="SetHkOpenApp" Margin="0,4,10,4"/>
              <TextBlock Grid.Row="4" Grid.Column="2" Text="浏览器打开平台" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
            </Grid>
          </Border>
          <StackPanel Orientation="Horizontal" Margin="0,12,0,0">
            <CheckBox x:Name="SetAutoStart" Content="开机自动启动"/>
            <CheckBox x:Name="SetAutoHide" Content="非交易时段自动隐藏" Margin="18,0,0,0" ToolTip="周末与 9:15-11:35、13:00-15:05 以外自动隐藏"/>
          </StackPanel>
          <TextBlock x:Name="SetHotkeyHint" Margin="0,8,0,0" Foreground="#94A3B8" FontSize="11"/>
          <StackPanel Orientation="Horizontal" Margin="0,12,0,0">
            <Button x:Name="SetOpenDir" Content="打开数据目录" Margin="0"/>
            <Button x:Name="SetResetDefault" Content="恢复默认配置"/>
          </StackPanel>
          <TextBlock x:Name="SetDataPath" Margin="0,10,0,0" Foreground="#94A3B8" FontSize="11" TextTrimming="CharacterEllipsis"/>
          <TextBlock Margin="0,8,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="格式：Ctrl / Alt / Shift / Win + 按键（至少一个修饰键）。被其他软件占用时换一个组合。"/>
        </StackPanel>
      </TabItem>
    </TabControl>
    <Border Grid.Row="2" Background="#FFFFFF" BorderBrush="#E2E8F0" BorderThickness="0,1,0,0" Padding="16,10">
      <Grid>
        <TextBlock x:Name="SetMsg" VerticalAlignment="Center" Foreground="#64748B" FontSize="11" TextTrimming="CharacterEllipsis" Margin="0,0,190,0"/>
        <StackPanel Orientation="Horizontal" HorizontalAlignment="Right">
          <Button x:Name="SetCancel" Content="取消" IsCancel="True"/>
          <Button x:Name="SetSave" Content="保存设置" IsDefault="True" Background="#2563EB" Foreground="White" BorderBrush="#2563EB" FontWeight="SemiBold" Margin="8,0,0,0" Padding="18,0"/>
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</Window>
'@

function Get-SetEl([string]$name){
  if($script:setEls.ContainsKey($name)){ return $script:setEls[$name] }
  return $null
}

function Show-SetMsg([string]$text, [switch]$Err){
  $el = Get-SetEl 'SetMsg'
  if($el){
    $el.Text = $text
    if($Err){ $el.Foreground = $script:warnBrush } else { $el.Foreground = $script:flatBrush }
  }
}

function New-SetTextBox([string]$text, [double]$width){
  $tb = New-Object System.Windows.Controls.TextBox
  $tb.Text = $text
  $tb.Width = $width
  $tb.Height = 26
  $tb.FontSize = 12
  $tb.Padding = New-Object System.Windows.Thickness(4,2,4,2)
  $tb.VerticalContentAlignment = [System.Windows.VerticalAlignment]::Center
  $tb.Margin = New-Object System.Windows.Thickness(2,2,2,2)
  return $tb
}

function Add-SettingsWatchRow([string]$code, [string]$name, [string]$qty, [string]$cost, [string]$hi, [string]$lo){
  $panel = Get-SetEl 'SetWatchRows'
  if(-not $panel){ return }
  if($script:setRows.Count -eq 0){ $panel.Children.Clear() }
  $row = New-Object System.Windows.Controls.Grid
  $row.Margin = New-Object System.Windows.Thickness(2,2,2,2)
  $c0 = New-Object System.Windows.Controls.ColumnDefinition
  $c0.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
  [void]$row.ColumnDefinitions.Add($c0)
  $c1 = New-Object System.Windows.Controls.ColumnDefinition
  $c1.Width = New-Object System.Windows.GridLength(70)
  [void]$row.ColumnDefinitions.Add($c1)
  $c2 = New-Object System.Windows.Controls.ColumnDefinition
  $c2.Width = New-Object System.Windows.GridLength(78)
  [void]$row.ColumnDefinitions.Add($c2)
  $c3 = New-Object System.Windows.Controls.ColumnDefinition
  $c3.Width = New-Object System.Windows.GridLength(78)
  [void]$row.ColumnDefinitions.Add($c3)
  $c4 = New-Object System.Windows.Controls.ColumnDefinition
  $c4.Width = New-Object System.Windows.GridLength(78)
  [void]$row.ColumnDefinitions.Add($c4)
  $c5 = New-Object System.Windows.Controls.ColumnDefinition
  $c5.Width = New-Object System.Windows.GridLength(46)
  [void]$row.ColumnDefinitions.Add($c5)

  $sp = New-Object System.Windows.Controls.StackPanel
  $sp.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $sp.Margin = New-Object System.Windows.Thickness(4,0,2,0)
  $tbName = New-Object System.Windows.Controls.TextBlock
  $tbName.Text = $name
  $tbName.FontSize = 12
  $tbName.FontWeight = [System.Windows.FontWeights]::SemiBold
  $tbName.Foreground = $script:inkBrush
  $tbName.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
  $tbCode = New-Object System.Windows.Controls.TextBlock
  $tbCode.Text = $code
  $tbCode.FontSize = 9.5
  $tbCode.Foreground = $script:mutedBrush
  [void]$sp.Children.Add($tbName)
  [void]$sp.Children.Add($tbCode)
  [System.Windows.Controls.Grid]::SetColumn($sp, 0)
  [void]$row.Children.Add($sp)

  $tbQty = New-SetTextBox $qty 60
  [System.Windows.Controls.Grid]::SetColumn($tbQty, 1)
  [void]$row.Children.Add($tbQty)
  $tbCost = New-SetTextBox $cost 68
  [System.Windows.Controls.Grid]::SetColumn($tbCost, 2)
  [void]$row.Children.Add($tbCost)
  $tbHi = New-SetTextBox $hi 68
  [System.Windows.Controls.Grid]::SetColumn($tbHi, 3)
  [void]$row.Children.Add($tbHi)
  $tbLo = New-SetTextBox $lo 68
  [System.Windows.Controls.Grid]::SetColumn($tbLo, 4)
  [void]$row.Children.Add($tbLo)

  $del = New-Object System.Windows.Controls.Button
  $del.Content = '删除'
  $del.Width = 40
  $del.Height = 26
  $del.Padding = New-Object System.Windows.Thickness(0)
  $del.FontSize = 10.5
  $del.Margin = New-Object System.Windows.Thickness(2,2,0,2)
  $del.Background = $script:flatBg
  $del.Foreground = $script:flatBrush
  $del.BorderThickness = New-Object System.Windows.Thickness(0)
  $del.Cursor = [System.Windows.Input.Cursors]::Hand
  [System.Windows.Controls.Grid]::SetColumn($del, 5)
  [void]$row.Children.Add($del)

  $obj = @{ code = $code; name = $name; Qty = $tbQty; Cost = $tbCost; Hi = $tbHi; Lo = $tbLo; Parent = $row }
  $del.Tag = $obj
  $del.Add_Click({
    param($s, $e)
    try {
      $o = $s.Tag
      $p = Get-SetEl 'SetWatchRows'
      if($o -and $p -and $o.Parent){ [void]$p.Children.Remove($o.Parent) }
      $script:setRows = @($script:setRows | Where-Object { $_ -ne $o })
      if($script:setRows.Count -eq 0 -and $p){
        $tv = New-Object System.Windows.Controls.TextBlock
        $tv.Text = '还没有自选，在下面输入 6 位代码添加'
        $tv.FontSize = 11
        $tv.Foreground = $script:mutedBrush
        $tv.Margin = New-Object System.Windows.Thickness(6,16,6,16)
        $tv.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
        [void]$p.Children.Add($tv)
      }
    } catch {}
  })
  [void]$panel.Children.Add($row)
  $script:setRows += $obj
}

function Add-SettingsStock {
  try {
    $tb = Get-SetEl 'SetAddCode'
    $hint = Get-SetEl 'SetAddHint'
    $c = ''
    if($tb){ $c = ([string]$tb.Text).Trim() }
    if($c -notmatch '^\d{6}$'){
      if($hint){ $hint.Text = '请输入 6 位股票 / 基金代码' }
      return
    }
    foreach($r in $script:setRows){
      if($r.code -eq $c){
        if($hint){ $hint.Text = '这只已经在列表里了' }
        return
      }
    }
    $nm = ''
    try {
      $raw = Invoke-WebText ('https://qt.gtimg.cn/q=' + (ConvertTo-TxCode $c)) 'gbk' 2500
      $m = [regex]::Match($raw, 'v_[a-z]{2}\d{6}="([^"]*)"')
      if($m.Success){
        $a = $m.Groups[1].Value.Split('~')
        if($a.Length -gt 2 -and $a[1]){ $nm = [string]$a[1] }
      }
    } catch {}
    if(-not $nm){ $nm = $c }
    Add-SettingsWatchRow $c $nm '' '' '0' '0'
    if($hint){ $hint.Text = ('已添加 ' + $nm) }
    if($tb){ $tb.Text = '' }
  } catch {}
}

function Add-SettingsIndexRow([int]$idx, [string]$name, [string]$code){
  $panel = Get-SetEl 'SetIdxRows'
  if(-not $panel){ return }
  $row = New-Object System.Windows.Controls.Grid
  $row.Margin = New-Object System.Windows.Thickness(0,3,0,3)
  for($i = 0; $i -lt 3; $i++){
    $cd = New-Object System.Windows.Controls.ColumnDefinition
    if($i -eq 1){ $cd.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star) }
    else { $cd.Width = New-Object System.Windows.GridLength(130) }
    [void]$row.ColumnDefinitions.Add($cd)
  }
  $lbl = New-Object System.Windows.Controls.TextBlock
  $lbl.Text = ('指数 ' + ($idx + 1))
  $lbl.FontSize = 12
  $lbl.Foreground = $script:flatBrush
  $lbl.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $lbl.Margin = New-Object System.Windows.Thickness(0,0,8,0)
  [System.Windows.Controls.Grid]::SetColumn($lbl, 0)
  [void]$row.Children.Add($lbl)
  $tbName = New-SetTextBox $name 110
  $tbName.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Left
  [System.Windows.Controls.Grid]::SetColumn($tbName, 1)
  [void]$row.Children.Add($tbName)
  $tbCode = New-SetTextBox $code 110
  $tbCode.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Left
  [System.Windows.Controls.Grid]::SetColumn($tbCode, 2)
  [void]$row.Children.Add($tbCode)
  [void]$panel.Children.Add($row)
  $script:setIdxRows += @{ Name = $tbName; Code = $tbCode }
}

function Populate-SettingsUI {
  $e = $script:setEls
  $acct = $script:acct
  $cfg = $script:cfg
  $user = ([string]$acct.user).Trim()
  $syncLine = '本机账户'
  if($user){ $syncLine = '账户：' + $user }
  if([string]$acct.source -eq 'platform'){ $syncLine += ' · 平台同步' }
  if($e['SetSyncLine']){ $e['SetSyncLine'].Text = $syncLine }
  if($e['SetAccountUser']){ $e['SetAccountUser'].Text = $user }
  if($e['SetWatchRows']){ $e['SetWatchRows'].Children.Clear() }
  $script:setRows = @()
  $eff = Build-EffectiveWatch $acct
  if($eff.Count -eq 0 -and $e['SetWatchRows']){
    $tv = New-Object System.Windows.Controls.TextBlock
    $tv.Text = '还没有自选，在下面输入 6 位代码添加'
    $tv.FontSize = 11
    $tv.Foreground = $script:mutedBrush
    $tv.Margin = New-Object System.Windows.Thickness(6,16,6,16)
    $tv.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    [void]$e['SetWatchRows'].Children.Add($tv)
  } else {
    foreach($w in $eff){
      $qtyTxt = ''; $costTxt = ''
      if([double]$w.qty -gt 0){ $qtyTxt = ([double]$w.qty).ToString('0.##') }
      if([double]$w.cost -gt 0){ $costTxt = ([double]$w.cost).ToString('0.###') }
      $hiTxt = '0'; $loTxt = '0'
      if([double]$w.alertHigh -gt 0){ $hiTxt = ([double]$w.alertHigh).ToString('0.###') }
      if([double]$w.alertLow -gt 0){ $loTxt = ([double]$w.alertLow).ToString('0.###') }
      Add-SettingsWatchRow ([string]$w.code) ([string]$w.name) $qtyTxt $costTxt $hiTxt $loTxt
    }
  }
  if($e['SetAlertPrice']){ $e['SetAlertPrice'].IsChecked = [bool]$cfg.alerts.price }
  if($e['SetAlertLimit']){ $e['SetAlertLimit'].IsChecked = [bool]$cfg.alerts.limit }
  if($e['SetAlertSwing']){ $e['SetAlertSwing'].IsChecked = [bool]$cfg.alerts.swing }
  if($e['SetAlertBreadth']){ $e['SetAlertBreadth'].IsChecked = [bool]$cfg.alerts.breadth }
  if($e['SetAlertPct']){ $e['SetAlertPct'].Text = ([double]$cfg.alertPercent).ToString('0.##') }
  if($e['SetInterval']){ $e['SetInterval'].Text = [string]$cfg.interval }
  if($e['SetSentEvery']){ $e['SetSentEvery'].Text = [string]$cfg.sentimentEvery }
  if($e['SetIdxRows']){ $e['SetIdxRows'].Children.Clear() }
  $script:setIdxRows = @()
  $idx = @($cfg.indexes)
  for($i = 0; $i -lt 3; $i++){
    $nm = ''; $cd = ''
    if($i -lt $idx.Count){ $nm = [string]$idx[$i].name; $cd = [string]$idx[$i].code }
    Add-SettingsIndexRow $i $nm $cd
  }
  if($e['SetHkTogglePet']){ $e['SetHkTogglePet'].Text = [string]$cfg.hotkeys.togglePet }
  if($e['SetHkTogglePanel']){ $e['SetHkTogglePanel'].Text = [string]$cfg.hotkeys.togglePanel }
  if($e['SetHkRefresh']){ $e['SetHkRefresh'].Text = [string]$cfg.hotkeys.refresh }
  if($e['SetHkSettings']){ $e['SetHkSettings'].Text = [string]$cfg.hotkeys.settings }
  if($e['SetHkOpenApp']){ $e['SetHkOpenApp'].Text = [string]$cfg.hotkeys.openApp }
  if($e['SetAutoStart']){ $e['SetAutoStart'].IsChecked = [bool]$cfg.autoStart }
  if($e['SetAutoHide']){ $e['SetAutoHide'].IsChecked = [bool]$cfg.autoHide }
  if($e['SetDataPath']){ $e['SetDataPath'].Text = ('数据目录：' + $script:DataDir) }
  if($e['SetHotkeyHint']){
    $okCount = @($script:hotkeyRegistered.Keys).Count
    $e['SetHotkeyHint'].Text = ('已生效 ' + $okCount + ' / 5')
  }
  if($e['SetMsg']){ $e['SetMsg'].Text = '' }
}

function Reset-SettingsDefault {
  try {
    $r = [System.Windows.MessageBox]::Show($script:setWin, '确定恢复默认配置？会清空本机的自选、持仓、到价与快捷键设置（不影响平台账户）。', '恢复默认配置', [System.Windows.MessageBoxButton]::YesNo, [System.Windows.MessageBoxImage]::Question)
    if($r -ne [System.Windows.MessageBoxResult]::Yes){ return }
    $script:cfg = Get-DefaultSettings
    $script:acct = Get-DefaultAccount
    [void](Write-SettingsFile $script:settingsPath $script:cfg)
    [void](Write-AccountFile $script:accountPath $script:acct)
    try { $script:acctMtime = (Get-Item $script:accountPath).LastWriteTimeUtc } catch {}
    $script:acctSig = ''
    Apply-AccountData $script:acct -Silent
    Build-IndexCells
    if($script:lastData){ Apply-Data $script:lastData }
    Register-AllHotkeys
    [void](Set-AutoStart ([bool]$script:cfg.autoStart))
    Populate-SettingsUI
    Show-SetMsg '已恢复默认'
    Write-PetLog 'settings reset default'
  } catch {}
}

function Save-SettingsFromUI {
  try {
    $e = $script:setEls
    $interval = 0
    if(-not [int]::TryParse((([string]$e['SetInterval'].Text) + '').Trim(), [ref]$interval) -or $interval -lt 1 -or $interval -gt 60){
      Show-SetMsg '行情刷新间隔请填 1 ~ 60 的整数' -Err; return
    }
    $sentEvery = 0
    if(-not [int]::TryParse((([string]$e['SetSentEvery'].Text) + '').Trim(), [ref]$sentEvery) -or $sentEvery -lt 5 -or $sentEvery -gt 600){
      Show-SetMsg '涨跌家数刷新间隔请填 5 ~ 600 的整数' -Err; return
    }
    $pct = 0.0
    $pctTxt = (([string]$e['SetAlertPct'].Text) + '').Trim()
    if(-not [double]::TryParse($pctTxt, [ref]$pct) -or $pct -lt 0 -or $pct -gt 20){
      Show-SetMsg '急拉急跌阈值请填 0 ~ 20 的数字' -Err; return
    }
    $user = (([string]$e['SetAccountUser'].Text) + '').Trim()
    if($user.Length -gt 20){ Show-SetMsg '账户名最多 20 个字符' -Err; return }
    $wl = @()
    $hold = @{}
    foreach($r in $script:setRows){
      $code = [string]$r.code
      $qty = 0.0; $cost = 0.0; $hi = 0.0; $lo = 0.0
      $qt = (([string]$r.Qty.Text) + '').Trim()
      if($qt){ if(-not [double]::TryParse($qt, [ref]$qty) -or $qty -lt 0){ Show-SetMsg ($code + ' 的持仓数量请填非负数字') -Err; return } }
      $ct = (([string]$r.Cost.Text) + '').Trim()
      if($ct){ if(-not [double]::TryParse($ct, [ref]$cost) -or $cost -lt 0){ Show-SetMsg ($code + ' 的成本价请填非负数字') -Err; return } }
      $ht = (([string]$r.Hi.Text) + '').Trim()
      if($ht){ if(-not [double]::TryParse($ht, [ref]$hi) -or $hi -lt 0){ Show-SetMsg ($code + ' 的到价上限请填非负数字') -Err; return } }
      $lt = (([string]$r.Lo.Text) + '').Trim()
      if($lt){ if(-not [double]::TryParse($lt, [ref]$lo) -or $lo -lt 0){ Show-SetMsg ($code + ' 的到价下限请填非负数字') -Err; return } }
      if($qty -gt 0 -and $cost -le 0){ Show-SetMsg ($code + ' 填了持仓数量时请同时填成本价') -Err; return }
      if($hi -gt 0 -and $lo -gt 0 -and $hi -lt $lo){ Show-SetMsg ($code + ' 的到价上限不能低于下限') -Err; return }
      $wl += @{ code = $code; name = [string]$r.name; alertHigh = $hi; alertLow = $lo }
      if($qty -gt 0){ $hold[$code] = @{ qty = $qty; cost = $cost } }
    }
    $idx = @()
    foreach($r in $script:setIdxRows){
      $codeTxt = (([string]$r.Code.Text) + '').Trim()
      if(-not $codeTxt){ continue }
      $cd = ConvertTo-IndexCode $codeTxt
      if($cd -notmatch '^(sh|sz|bj)\d{6}$'){ Show-SetMsg ('指数代码格式不对：' + $codeTxt + '（如 sh000001）') -Err; return }
      $nm = (([string]$r.Name.Text) + '').Trim()
      if(-not $nm){ $nm = $cd }
      $idx += @{ code = $cd; name = $nm }
    }
    if($idx.Count -le 0){ Show-SetMsg '至少填写一个指数代码' -Err; return }
    $hk = @{}
    $names = @{ togglePet = '显示 / 隐藏桌宠'; togglePanel = '收起 / 展开行情'; refresh = '立即刷新'; settings = '打开设置'; openApp = '打开盯盘台' }
    $seenLabels = @{}
    foreach($k in @('togglePet','togglePanel','refresh','settings','openApp')){
      $elName = 'SetHk' + $k.Substring(0, 1).ToUpper() + $k.Substring(1)
      $txt = ''
      if($e.ContainsKey($elName) -and $e[$elName]){ $txt = (([string]$e[$elName].Text) + '').Trim() }
      $spec = ConvertTo-HotkeySpec $txt
      if(-not $spec.ok){ Show-SetMsg ('快捷键「' + $names[$k] + '」无效：' + $spec.error) -Err; return }
      if($seenLabels.ContainsKey($spec.label)){ Show-SetMsg ('快捷键重复：' + $spec.label) -Err; return }
      $seenLabels[$spec.label] = $k
      $hk[$k] = $spec.label
    }
    $cfg = @{
      version = 1
      interval = $interval
      sentimentEvery = $sentEvery
      alertPercent = $pct
      alerts = @{
        price = [bool]$e['SetAlertPrice'].IsChecked
        limit = [bool]$e['SetAlertLimit'].IsChecked
        swing = [bool]$e['SetAlertSwing'].IsChecked
        breadth = [bool]$e['SetAlertBreadth'].IsChecked
      }
      hotkeys = $hk
      autoStart = [bool]$e['SetAutoStart'].IsChecked
      autoHide = [bool]$e['SetAutoHide'].IsChecked
      indexes = $idx
    }
    $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $src = [string]$script:acct.source
    if($src -ne 'platform'){ $src = 'local' }
    $acct = @{ user = $user; source = $src; updatedAt = $now; watchlist = $wl; holdings = $hold; cash = [double]$script:acct.cash }
    if(-not (Write-SettingsFile $script:settingsPath $cfg)){ Show-SetMsg '写入 settings.json 失败，请检查数据目录权限' -Err; return }
    if(-not (Write-AccountFile $script:accountPath $acct)){ Show-SetMsg '写入 account.json 失败，请检查数据目录权限' -Err; return }
    $script:cfg = Read-SettingsFile $script:settingsPath
    $script:acct = Read-AccountFile $script:accountPath
    try { $script:acctMtime = (Get-Item $script:accountPath).LastWriteTimeUtc } catch {}
    $script:acctSig = ''
    Apply-AccountData $script:acct -Silent
    Build-IndexCells
    if($script:lastData){ Apply-Data $script:lastData }
    Register-AllHotkeys
    $autoOk = Set-AutoStart ([bool]$script:cfg.autoStart)
    if(-not $autoOk){ Show-SetMsg '开机自启设置失败' -Err; Write-PetLog 'autostart failed'; return }
    Update-TradingVisibility
    Write-PetLog ('settings saved: interval={0} watch={1} holdings={2}' -f $script:cfg.interval, @($wl).Count, @($hold.Keys).Count)
    try { $script:setWin.Close() } catch {}
    Show-Bubble '已保存' 2 -Calm
  } catch {
    Show-SetMsg ('保存失败：' + $_.Exception.Message) -Err
    Write-PetLog ('settings save error: ' + $_.Exception.Message)
  }
}

function Open-Settings {
  if($script:settingsOpen){
    try { if($script:setWin){ $script:setWin.Activate() } } catch {}
    return
  }
  try {
    $script:cfg = Read-SettingsFile $script:settingsPath
    $script:acct = Read-AccountFile $script:accountPath
    $x = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader ([xml]$script:settingsXaml)))
    $script:setWin = $x
    $script:setEls = @{}
    foreach($n in @('SetSyncLine','SetAccountUser','SetWatchRows','SetAddCode','SetAddBtn','SetAddHint','SetAlertPrice','SetAlertLimit','SetAlertSwing','SetAlertBreadth','SetAlertPct','SetInterval','SetSentEvery','SetIdxRows','SetHkTogglePet','SetHkTogglePanel','SetHkRefresh','SetHkSettings','SetHkOpenApp','SetAutoStart','SetAutoHide','SetHotkeyHint','SetOpenDir','SetResetDefault','SetDataPath','SetMsg','SetCancel','SetSave')){
      try { $script:setEls[$n] = $x.FindName($n) } catch { $script:setEls[$n] = $null }
    }
    $script:settingsOpen = $true
    Populate-SettingsUI
    if($SettingsTab -gt 0 -and $SettingsTab -lt 4){
      try { $tabs = $x.FindName('SetTabs'); if($tabs){ $tabs.SelectedIndex = $SettingsTab } } catch {}
    }
    $btn = Get-SetEl 'SetAddBtn'
    if($btn){ $btn.Add_Click({ Add-SettingsStock }) }
    $inp = Get-SetEl 'SetAddCode'
    if($inp){
      $inp.Add_KeyDown({
        param($s, $e)
        if($e.Key -eq [System.Windows.Input.Key]::Return){ Add-SettingsStock; $e.Handled = $true }
      })
    }
    $btn = Get-SetEl 'SetCancel'
    if($btn){ $btn.Add_Click({ try { $script:setWin.Close() } catch {} }) }
    $btn = Get-SetEl 'SetSave'
    if($btn){ $btn.Add_Click({ Save-SettingsFromUI }) }
    $btn = Get-SetEl 'SetOpenDir'
    if($btn){ $btn.Add_Click({ try { Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $script:DataDir + '"') } catch {} }) }
    $btn = Get-SetEl 'SetResetDefault'
    if($btn){ $btn.Add_Click({ Reset-SettingsDefault }) }
    $x.Add_Closed({
      $script:settingsOpen = $false
      $script:setWin = $null
    })
    Write-PetLog 'settings opened'
    [void]$x.ShowDialog()
  } catch {
    $script:settingsOpen = $false
    Write-PetLog ('settings open error: ' + $_.Exception.Message)
  }
}

# ==================== 交互与启动 ====================
Build-WatchRows
Build-IndexCells
Update-WatchHeader
Apply-Face
Initialize-Tray

# 平台开关
$pSwitch = $script:win.FindName('PlatformSwitch')
if($pSwitch){
  $pSwitch.Add_MouseLeftButtonDown({ param($s, $e); $e.Handled = $true })
  $pSwitch.Add_MouseLeftButtonUp({
    param($s, $e)
    $e.Handled = $true
    Flash-PlatformSwitch
    Open-PlatformPage
    Write-PetLog 'platform opened'
  })
}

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
    if($script:hwnd -eq [IntPtr]::Zero){ Initialize-Hotkeys }
    if($script:cfg.autoHide -and -not (Test-IsTradingTime) -and -not $AutoOpenSettings){
      $script:offHourHidden = $true
      try { $script:win.Hide() } catch {}
      Write-PetLog 'off-hours hidden'
    }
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
  try { Unregister-AllHotkeys } catch {}
  try { Stop-Tray } catch {}
  try { if($script:settingsOpen -and $script:setWin){ $script:setWin.Close() } } catch {}
  try {
    if($script:fetcher -and -not $script:fetcher.HasExited){ Stop-Process -Id $script:fetcher.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try {
    if($script:bridge -and -not $script:bridge.HasExited){ Stop-Process -Id $script:bridge.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try { if($script:timer){ $script:timer.Stop() } } catch {}
  try { $script:mutex.ReleaseMutex() } catch {}
  Write-PetLog 'ui closing'
})

# 右键菜单
try {
  $mi = $script:win.FindName('MenuItemToggle')
  if($mi){ $mi.Add_Click({ Set-Collapsed (-not $script:collapsed); Save-State }) }
  $mi = $script:win.FindName('MenuItemRefresh')
  if($mi){ $mi.Add_Click({ Invoke-Refresh }) }
  $mi = $script:win.FindName('MenuItemSettings')
  if($mi){ $mi.Add_Click({ Open-Settings }) }
  $mi = $script:win.FindName('MenuItemOpenApp')
  if($mi){ $mi.Add_Click({ Open-PlatformPage }) }
  $mi = $script:win.FindName('MenuItemHide')
  if($mi){ $mi.Add_Click({ Hide-PetWindow }) }
  $mi = $script:win.FindName('MenuItemExit')
  if($mi){ $mi.Add_Click({ try { $script:win.Close() } catch {} }) }
} catch {}

# 启动数据子进程（隐藏窗口）
try {
  $argStr = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -FetchLoop -DataDir "{1}"' -f $PSCommandPath, $script:DataDir
  $script:fetcher = Start-Process -FilePath 'powershell.exe' -ArgumentList $argStr -WindowStyle Hidden -PassThru
} catch {}
# 启动本机账户桥接子进程（隐藏窗口，仅监听 127.0.0.1）
try {
  $bridgeArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -BridgeLoop -DataDir "{1}" -Port {2}' -f $PSCommandPath, $script:DataDir, $Port
  $script:bridge = Start-Process -FilePath 'powershell.exe' -ArgumentList $bridgeArgs -WindowStyle Hidden -PassThru
} catch {}

# 主定时器
$script:timer = New-Object System.Windows.Threading.DispatcherTimer
$script:timer.Interval = [TimeSpan]::FromMilliseconds(350)
$script:timer.Add_Tick({ Tick-All })
$script:timer.Start()

# 调试参数：-AutoClose 秒后自动关闭；-Shot 指定路径保存窗口截图；-AutoOpenSettings / -AutoSaveSettings 自动打开（并保存）设置窗口
if($AutoClose -gt 0){
  $closeTimer = New-Object System.Windows.Threading.DispatcherTimer
  $closeTimer.Interval = [TimeSpan]::FromSeconds($AutoClose)
  $closeTimer.Add_Tick({
    $closeTimer.Stop()
    try { if($script:settingsOpen -and $script:setWin){ $script:setWin.Close() } } catch {}
    try { $script:win.Close() } catch {}
  })
  $closeTimer.Start()
}
if($AutoOpenSettings){
  $setOpenTimer = New-Object System.Windows.Threading.DispatcherTimer
  $setOpenTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $setOpenTimer.Add_Tick({
    $setOpenTimer.Stop()
    try {
      if($AutoSaveSettings){
        $saveTimer = New-Object System.Windows.Threading.DispatcherTimer
        $saveTimer.Interval = [TimeSpan]::FromMilliseconds(900)
        $saveTimer.Add_Tick({ $saveTimer.Stop(); try { Save-SettingsFromUI } catch {} })
        $saveTimer.Start()
      }
      Open-Settings
    } catch {}
  })
  $setOpenTimer.Start()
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
  try { Unregister-AllHotkeys } catch {}
  try { Stop-Tray } catch {}
  try {
    if($script:fetcher -and -not $script:fetcher.HasExited){ Stop-Process -Id $script:fetcher.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try {
    if($script:bridge -and -not $script:bridge.HasExited){ Stop-Process -Id $script:bridge.Id -Force -ErrorAction SilentlyContinue }
  } catch {}
  try { $script:mutex.ReleaseMutex() } catch {}
  try { $script:mutex.Dispose() } catch {}
}
