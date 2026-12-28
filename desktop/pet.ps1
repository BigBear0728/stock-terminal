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
  [string]$AutoAddStock = '',
  [int]$SettingsTab = 0,
  [switch]$ForceOffHours,
  [switch]$AutoOpenHistory,
  [switch]$AutoOpenLogin,
  [string]$AutoLoginUser = '',
  [string]$AutoLoginPass = '',
  [string]$AutoRegisterUser = '',
  [string]$AutoRegisterPass = '',
  [switch]$AutoLogout,
  [string]$TestAlert = ''
)

# 盯盘桌宠 · 数据目录默认 %LOCALAPPDATA%\DingPaiTai
# 三个运行角色：-FetchLoop 拉行情 / -BridgeLoop 接收平台账户 / 默认 UI

$script:RootDir = $PSScriptRoot
if(-not $script:RootDir){ $script:RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
if($DataDir){ $script:DataDir = $DataDir } else { $script:DataDir = Join-Path $env:LOCALAPPDATA 'DingPaiTai' }
$script:dataFile = Join-Path $script:DataDir 'cache\pet-data.json'
$script:settingsPath = Join-Path $script:DataDir 'settings.json'
$script:accountPath = Join-Path $script:DataDir 'account.json'
$script:usersPath = Join-Path $script:DataDir 'users.json'
$script:statePath = Join-Path $script:DataDir 'state.json'
$script:refreshFlag = Join-Path $script:DataDir 'refresh.flag'
$script:activateFlag = Join-Path $script:DataDir 'activate.flag'
$script:alertStatePath = Join-Path $script:DataDir 'cache\alert-state.json'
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
    breadthUp = 78
    breadthDown = 22
    cooldownPrice = 30
    cooldownLimit = 60
    cooldownSwing = 15
    cooldownBreadth = 30
    sound = $false
    alerts = @{ price = $true; limit = $true; swing = $true; breadth = $true }
    hotkeys = @{ togglePet = 'Ctrl+Alt+D'; togglePanel = 'Ctrl+Alt+H'; refresh = 'Ctrl+Alt+F5'; settings = 'Ctrl+Alt+S'; openApp = 'Ctrl+Alt+W' }
    autoStart = $false
    autoHide = $true
    opacity = 1.0
    scale = 1.0
    lockPos = $false
    loginUser = ''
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
      @{ code = '600519'; name = '贵州茅台'; alertHigh = 0.0; alertLow = 0.0; alertLevels = @() },
      @{ code = '300750'; name = '宁德时代'; alertHigh = 0.0; alertLow = 0.0; alertLevels = @() },
      @{ code = '510300'; name = '沪深300ETF'; alertHigh = 0.0; alertLow = 0.0; alertLevels = @() }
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
    if($null -ne $j.breadthUp){ $v = [int]$j.breadthUp; if($v -ge 50 -and $v -le 95){ $def.breadthUp = $v } }
    if($null -ne $j.breadthDown){ $v = [int]$j.breadthDown; if($v -ge 5 -and $v -le 50){ $def.breadthDown = $v } }
    if($def.breadthDown -ge $def.breadthUp){ $def.breadthDown = [Math]::Max(5, $def.breadthUp - 10) }
    if($null -ne $j.cooldownPrice){ $v = [int]$j.cooldownPrice; if($v -ge 1 -and $v -le 240){ $def.cooldownPrice = $v } }
    if($null -ne $j.cooldownLimit){ $v = [int]$j.cooldownLimit; if($v -ge 1 -and $v -le 240){ $def.cooldownLimit = $v } }
    if($null -ne $j.cooldownSwing){ $v = [int]$j.cooldownSwing; if($v -ge 1 -and $v -le 240){ $def.cooldownSwing = $v } }
    if($null -ne $j.cooldownBreadth){ $v = [int]$j.cooldownBreadth; if($v -ge 1 -and $v -le 240){ $def.cooldownBreadth = $v } }
    if($null -ne $j.sound){ $def.sound = [bool]$j.sound }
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
    if($null -ne $j.opacity){ $v = [double]$j.opacity; if($v -ge 0.4 -and $v -le 1.0){ $def.opacity = $v } }
    if($null -ne $j.scale){ $v = [double]$j.scale; if($v -ge 0.8 -and $v -le 1.3){ $def.scale = $v } }
    if($null -ne $j.lockPos){ $def.lockPos = [bool]$j.lockPos }
    if($j.loginUser){ $def.loginUser = ([string]$j.loginUser).Trim().ToLower() }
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
      breadthUp = [int]$cfg.breadthUp
      breadthDown = [int]$cfg.breadthDown
      cooldownPrice = [int]$cfg.cooldownPrice
      cooldownLimit = [int]$cfg.cooldownLimit
      cooldownSwing = [int]$cfg.cooldownSwing
      cooldownBreadth = [int]$cfg.cooldownBreadth
      sound = [bool]$cfg.sound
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
      opacity = [double]$cfg.opacity
      scale = [double]$cfg.scale
      lockPos = [bool]$cfg.lockPos
      loginUser = [string]$cfg.loginUser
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

function Normalize-PriceLevels($arr){
  $out = @()
  $seen = @{}
  if($null -eq $arr){ return $out }
  foreach($lv in @($arr)){
    if(-not $lv){ continue }
    $p = 0.0
    if($null -ne $lv.p){ $p = To-Num $lv.p } elseif($null -ne $lv.price){ $p = To-Num $lv.price }
    if($p -le 0){ continue }
    $key = $p.ToString('0.00')
    if($seen.ContainsKey($key)){ continue }
    $seen[$key] = $true
    $t = ''
    if($null -ne $lv.t){ $t = ([string]$lv.t).Trim() }
    if(-not $t -and $null -ne $lv.label){ $t = ([string]$lv.label).Trim() }
    if(-not $t){ $t = '我的价位' }
    if($t.Length -gt 16){ $t = $t.Substring(0, 16) }
    $out += @{ p = $p; t = $t }
    if($out.Count -ge 20){ break }
  }
  return $out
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
    $lvls = @(Normalize-PriceLevels $w.alertLevels)
    $acct.watchlist += @{ code = $c; name = $nm; alertHigh = $hi; alertLow = $lo; alertLevels = $lvls }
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

# ==================== 本机账户库（平台账号与各账户快照，用于宠物登录） ====================
function ConvertTo-UserKey([string]$name){
  return (([string]$name).Trim().ToLower())
}

function Get-DefaultUsersStore {
  return @{ version = 1; updatedAt = 0; platformUser = ''; users = @{}; snapshots = @{} }
}

function Normalize-Snapshot($j){
  $snap = @{ watchlist = @(); holdings = @{}; cash = 0.0; updatedAt = 0; source = 'platform' }
  if(-not $j){ return $snap }
  if($null -ne $j.cash){ $snap.cash = To-Num $j.cash }
  if($null -ne $j.updatedAt){ $snap.updatedAt = [long]$j.updatedAt }
  if($j.source){ $snap.source = [string]$j.source }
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
    $lvls = @(Normalize-PriceLevels $w.alertLevels)
    $snap.watchlist += @{ code = $c; name = $nm; alertHigh = $hi; alertLow = $lo; alertLevels = $lvls }
    if($snap.watchlist.Count -ge 60){ break }
  }
  if($j.holdings){
    foreach($p in $j.holdings.PSObject.Properties){
      $c = ConvertTo-PlainCode ([string]$p.Name)
      if($c -notmatch '^\d{6}$'){ continue }
      $qty = To-Num $p.Value.qty
      $cost = To-Num $p.Value.cost
      if($qty -gt 0){ $snap.holdings[$c] = @{ qty = $qty; cost = $cost } }
    }
  }
  return $snap
}

function Read-UsersFile([string]$path){
  $store = Get-DefaultUsersStore
  if(-not (Test-Path $path)){ return $store }
  try {
    $j = ConvertFrom-Json ([IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8))
    if(-not $j){ return $store }
    if($null -ne $j.updatedAt){ $store.updatedAt = [long]$j.updatedAt }
    if($j.platformUser){ $store.platformUser = [string]$j.platformUser }
    if($j.users){
      foreach($p in $j.users.PSObject.Properties){
        $u = $p.Value
        if(-not $u -or -not $u.name -or -not $u.salt -or -not $u.hash){ continue }
        $key = ConvertTo-UserKey ([string]$u.name)
        if(-not $key){ continue }
        $store.users[$key] = @{ name = [string]$u.name; salt = [string]$u.salt; hash = [string]$u.hash; created = [long](To-Num $u.created) }
      }
    }
    if($j.snapshots){
      foreach($p in $j.snapshots.PSObject.Properties){
        $key = ConvertTo-UserKey ([string]$p.Name)
        if(-not $key){ continue }
        $store.snapshots[$key] = Normalize-Snapshot $p.Value
      }
    }
  } catch {}
  return $store
}

function Write-UsersFile([string]$path, $store){
  try {
    $out = @{
      version = 1
      updatedAt = [long]$store.updatedAt
      platformUser = [string]$store.platformUser
      users = $store.users
      snapshots = $store.snapshots
    }
    if($null -eq $out.users){ $out.users = @{} }
    if($null -eq $out.snapshots){ $out.snapshots = @{} }
    $json = ConvertTo-Json -InputObject $out -Depth 10 -Compress
    $tmp = $path + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $path){ [IO.File]::Delete($path) }
    [IO.File]::Move($tmp, $path)
    return $true
  } catch { return $false }
}

function Get-Pbkdf2Hex([string]$pwd, [string]$salt){
  try {
    $saltBytes = [Text.Encoding]::UTF8.GetBytes($salt)
    $kdf = [System.Security.Cryptography.Rfc2898DeriveBytes]::new($pwd, $saltBytes, 120000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
    $bytes = $kdf.GetBytes(32)
    $kdf.Dispose()
    return (([BitConverter]::ToString($bytes) -replace '-', '').ToLower())
  } catch { return '' }
}

function Get-FallbackHash([string]$pwd, [string]$salt){
  $s = $salt + '|' + $pwd
  [int64]$h1 = 2166136261
  [int64]$h2 = 2654435769
  [int64]$mask = 4294967295
  for($i = 0; $i -lt $s.Length; $i++){
    [int64]$c = [int][char]$s[$i]
    $h1 = (($h1 -bxor $c) -band $mask)
    $h1 = (($h1 * 16777619) -band $mask)
    $h2 = (($h2 -bxor ($c + $i * 31)) -band $mask)
    $h2 = (($h2 * 2246822519) -band $mask)
  }
  return 'f' + $h1.ToString('x') + $h2.ToString('x')
}

function Test-UserPassword($entry, [string]$pwd){
  if(-not $entry){ return $false }
  $h = ([string]$entry.hash).ToLower()
  if($h.StartsWith('f')){ return ((Get-FallbackHash $pwd ([string]$entry.salt)) -eq $h) }
  $calc = Get-Pbkdf2Hex $pwd ([string]$entry.salt)
  return [bool]($calc -and ($calc -eq $h))
}

function Build-AccountFromSnapshot([string]$key, $store){
  if(-not $store -or -not $store.snapshots.ContainsKey($key)){ return $null }
  $snap = $store.snapshots[$key]
  $name = $key
  if($store.users.ContainsKey($key)){ $name = [string]$store.users[$key].name }
  if($name.Length -gt 20){ $name = $name.Substring(0, 20) }
  return @{
    user = $name
    source = [string]$snap.source
    updatedAt = [long]$snap.updatedAt
    watchlist = $snap.watchlist
    holdings = $snap.holdings
    cash = [double]$snap.cash
  }
}

function Save-ActiveSnapshot($acct){
  try {
    if(-not $acct){ return }
    $key = ConvertTo-UserKey ([string]$acct.user)
    if(-not $key){ return }
    $store = Read-UsersFile $script:usersPath
    if(-not $store.users.ContainsKey($key) -and -not $store.snapshots.ContainsKey($key)){ return }
    $wl = @()
    foreach($w in @($acct.watchlist)){
      $lvls = @(Normalize-PriceLevels $w.alertLevels)
      $wl += @{ code = [string]$w.code; name = [string]$w.name; alertHigh = [double]$w.alertHigh; alertLow = [double]$w.alertLow; alertLevels = $lvls }
    }
    $hold = @{}
    foreach($c in @($acct.holdings.Keys)){
      $h = $acct.holdings[$c]
      if($h -and [double]$h.qty -gt 0){ $hold[[string]$c] = @{ qty = [double]$h.qty; cost = [double]$h.cost } }
    }
    $store.snapshots[$key] = @{
      watchlist = $wl
      holdings = $hold
      cash = [double]$acct.cash
      updatedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      source = [string]$acct.source
    }
    [void](Write-UsersFile $script:usersPath $store)
  } catch {}
}

function Resolve-StartupAccount {
  $cfg = Read-SettingsFile $script:settingsPath
  $store = Read-UsersFile $script:usersPath
  $lk = ConvertTo-UserKey ([string]$cfg.loginUser)
  if($lk -and $store.users.ContainsKey($lk) -and $store.snapshots.ContainsKey($lk)){
    $acct = Build-AccountFromSnapshot $lk $store
    [void](Write-AccountFile $script:accountPath $acct)
    return $acct
  }
  if($cfg.loginUser){
    $cfg.loginUser = ''
    [void](Write-SettingsFile $script:settingsPath $cfg)
  }
  $cur = Read-AccountFile $script:accountPath
  if(-not $cur.user){
    return $cur
  }
  $def = Get-DefaultAccount
  [void](Write-AccountFile $script:accountPath $def)
  return $def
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
    $lvls = @(Normalize-PriceLevels $w.alertLevels)
    $list += @{ code = $code; name = $nm; cost = $cost; qty = $qty; alertHigh = $hi; alertLow = $lo; alertLevels = $lvls }
    if($list.Count -ge 60){ break }
  }
  if($hold){
    foreach($code in @($hold.Keys)){
      if($list.Count -ge 60){ break }
      if($seen.ContainsKey($code)){ continue }
      $h = $hold[$code]
      if(-not $h -or [double]$h.qty -le 0){ continue }
      $seen[$code] = $true
      $list += @{ code = $code; name = $code; cost = [double]$h.cost; qty = [double]$h.qty; alertHigh = 0.0; alertLow = 0.0; alertLevels = @() }
    }
  }
  return $list
}

function Initialize-DataDir {
  try {
    foreach($sub in @('', 'cache', 'logs')){
      $d = $script:DataDir
      if($sub){ $d = Join-Path $script:DataDir $sub }
      if(-not (Test-Path $d)){ [void](New-Item -ItemType Directory -Path $d -Force) }
    }
  } catch {}
  if(-not (Test-Path $script:settingsPath)){ [void](Write-SettingsFile $script:settingsPath (Get-DefaultSettings)) }
  if(-not (Test-Path $script:accountPath)){ [void](Write-AccountFile $script:accountPath (Get-DefaultAccount)) }
  if(-not (Test-Path $script:usersPath)){ [void](Write-UsersFile $script:usersPath (Get-DefaultUsersStore)) }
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

function Get-PetSessionPayload([string]$usersPath, [string]$settingsPath){
  $store = Read-UsersFile $usersPath
  $cfg = Read-SettingsFile $settingsPath
  $loginKey = ConvertTo-UserKey ([string]$cfg.loginUser)
  $active = $null
  if($loginKey -and $store.users.ContainsKey($loginKey) -and $store.snapshots.ContainsKey($loginKey)){
    $u = $store.users[$loginKey]
    $snap = $store.snapshots[$loginKey]
    $active = @{
      key = $loginKey
      user = @{ name = [string]$u.name; salt = [string]$u.salt; hash = [string]$u.hash; created = [long]$u.created }
      account = @{ watchlist = $snap.watchlist; holdings = $snap.holdings; cash = [double]$snap.cash; updatedAt = [long]$snap.updatedAt }
    }
  }
  return @{ ok = $true; hasUsers = ($store.users.Count -gt 0); users = @($store.users.Keys); active = $active }
}

function Import-AccountsPayload([string]$usersPath, [string]$settingsPath, [string]$accountPath, [string]$body){
  try {
    if(-not $body){ return @{ ok = $false; error = 'bad_payload' } }
    $j = ConvertFrom-Json $body
    if(-not $j){ return @{ ok = $false; error = 'bad_payload' } }
    $store = Read-UsersFile $usersPath
    $wasEmpty = ($store.users.Count -eq 0)
    $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $added = 0
    if($j.users){
      foreach($p in $j.users.PSObject.Properties){
        $u = $p.Value
        if(-not $u -or -not $u.name -or -not $u.salt -or -not $u.hash){ continue }
        $key = ConvertTo-UserKey ([string]$u.name)
        if(-not $key -or $store.users.ContainsKey($key)){ continue }
        $store.users[$key] = @{ name = [string]$u.name; salt = [string]$u.salt; hash = [string]$u.hash; created = [long](To-Num $u.created) }
        $added++
      }
    }
    if($store.users.Count -le 0){ return @{ ok = $false; error = 'no_users' } }
    if($j.accounts){
      foreach($p in $j.accounts.PSObject.Properties){
        $key = ConvertTo-UserKey ([string]$p.Name)
        if(-not $key){ continue }
        if(-not $wasEmpty -and $store.snapshots.ContainsKey($key)){ continue }
        if(-not $store.users.ContainsKey($key)){ continue }
        $snap = Normalize-Snapshot $p.Value
        $snap.updatedAt = $now
        $snap.source = 'platform'
        $store.snapshots[$key] = $snap
      }
    }
    foreach($key in @($store.users.Keys)){
      if(-not $store.snapshots.ContainsKey($key)){
        $store.snapshots[$key] = @{ watchlist = @(); holdings = @{}; cash = 0.0; updatedAt = $now; source = 'platform' }
      }
    }
    $cfg = Read-SettingsFile $settingsPath
    $loginKey = ConvertTo-UserKey ([string]$cfg.loginUser)
    $newActive = ''
    if($wasEmpty -and $j.activeUser){
      $ak = ConvertTo-UserKey ([string]$j.activeUser)
      if($ak -and $store.users.ContainsKey($ak) -and $store.snapshots.ContainsKey($ak)){ $newActive = $ak }
    }
    $store.updatedAt = $now
    $store.platformUser = ''
    [void](Write-UsersFile $usersPath $store)
    if($newActive){
      $cfg.loginUser = $newActive
      [void](Write-SettingsFile $settingsPath $cfg)
      $acct = Build-AccountFromSnapshot $newActive $store
      if($acct){ [void](Write-AccountFile $accountPath $acct) }
      return @{ ok = $true; active = [string]$store.users[$newActive].name; added = $added }
    }
    $cur = ''
    if($loginKey -and $store.users.ContainsKey($loginKey)){ $cur = [string]$store.users[$loginKey].name }
    return @{ ok = $true; active = $cur; added = $added }
  } catch { return @{ ok = $false; error = 'import_failed' } }
}

function Update-ActiveAccountPayload([string]$usersPath, [string]$settingsPath, [string]$accountPath, [string]$body){
  try {
    if(-not $body){ return @{ ok = $false; error = 'bad_payload' } }
    $j = ConvertFrom-Json $body
    if(-not $j -or -not $j.user){ return @{ ok = $false; error = 'bad_payload' } }
    $store = Read-UsersFile $usersPath
    $cfg = Read-SettingsFile $settingsPath
    $loginKey = ConvertTo-UserKey ([string]$cfg.loginUser)
    $sendKey = ConvertTo-UserKey ([string]$j.user)
    if(-not $loginKey -or $sendKey -ne $loginKey -or -not $store.users.ContainsKey($loginKey)){ return @{ ok = $false; error = 'not_active' } }
    $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $oldSnap = $store.snapshots[$loginKey]
    $oldByCode = @{}
    if($oldSnap){ foreach($ow in @($oldSnap.watchlist)){ $oldByCode[[string]$ow.code] = $ow } }
    $wl = @()
    $seen = @{}
    foreach($w in @($j.watchlist)){
      if(-not $w){ continue }
      $c = ConvertTo-PlainCode ([string]$w.code)
      if($c -notmatch '^\d{6}$' -or $seen.ContainsKey($c)){ continue }
      $seen[$c] = $true
      $nm = ([string]$w.name).Trim()
      if($nm.Length -gt 24){ $nm = $nm.Substring(0, 24) }
      $hi = 0.0; $lo = 0.0
      $oc = $oldByCode[$c]
      if($oc){
        $hi = [double]$oc.alertHigh
        $lo = [double]$oc.alertLow
        if(-not $nm){ $nm = [string]$oc.name }
      }
      # 平台「我的价位」：优先使用本次同步的价位；旧版平台未携带该字段时保留原有价位
      $lvls = @()
      $hasLvField = $false
      try { $hasLvField = ($null -ne $w.PSObject.Properties['alertLevels']) } catch {}
      if($hasLvField){
        $lvls = @(Normalize-PriceLevels $w.alertLevels)
      } elseif($oc -and $oc.alertLevels){
        $lvls = @(Normalize-PriceLevels $oc.alertLevels)
      }
      $wl += @{ code = $c; name = $nm; alertHigh = $hi; alertLow = $lo; alertLevels = $lvls }
      if($wl.Count -ge 60){ break }
    }
    $hold = @{}
    if($j.holdings){
      foreach($p in $j.holdings.PSObject.Properties){
        $c = ConvertTo-PlainCode ([string]$p.Name)
        if($c -notmatch '^\d{6}$'){ continue }
        $qty = To-Num $p.Value.qty
        $cost = To-Num $p.Value.cost
        if($qty -gt 0){ $hold[$c] = @{ qty = $qty; cost = $cost } }
      }
    }
    $src = 'platform'
    if($oldSnap -and $oldSnap.source){ $src = [string]$oldSnap.source }
    $store.snapshots[$loginKey] = @{ watchlist = $wl; holdings = $hold; cash = (To-Num $j.cash); updatedAt = $now; source = $src }
    $store.updatedAt = $now
    [void](Write-UsersFile $usersPath $store)
    $acct = Build-AccountFromSnapshot $loginKey $store
    if(-not $acct){ return @{ ok = $false; error = 'no_account' } }
    if(-not (Write-AccountFile $accountPath $acct)){ return @{ ok = $false; error = 'write_failed' } }
    return @{ ok = $true; updatedAt = $now }
  } catch { return @{ ok = $false; error = 'update_failed' } }
}

function Send-BridgeJson($stream, [int]$code, [string]$status, $obj){
  $json = ConvertTo-Json -InputObject $obj -Depth 10 -Compress
  if(-not $json){ $json = '{}' }
  Send-BridgeResponse $stream $code $status $json
}

function Run-BridgeLoop([string]$AccountFile, [string]$SettingsFile, [string]$UsersFile, [int]$Port){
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
        } elseif($req.method -eq 'GET' -and $req.path -eq '/session'){
          Send-BridgeJson $stream 200 'OK' (Get-PetSessionPayload $UsersFile $SettingsFile)
        } elseif($req.method -eq 'POST' -and $req.path -eq '/account'){
          $r = Update-ActiveAccountPayload $UsersFile $SettingsFile $AccountFile $req.body
          if($r.ok){
            Write-PetLog 'bridge: account updated'
            Send-BridgeResponse $stream 200 'OK' '{"ok":true}'
          } else {
            Send-BridgeJson $stream 409 'Conflict' $r
          }
        } elseif($req.method -eq 'POST' -and $req.path -eq '/import'){
          $r = Import-AccountsPayload $UsersFile $SettingsFile $AccountFile $req.body
          if($r.ok){
            Write-PetLog 'bridge: import accounts'
            Send-BridgeJson $stream 200 'OK' $r
          } else {
            Send-BridgeJson $stream 409 'Conflict' $r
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
  $idxHist = @{}
  $marketAmount = $null
  try {
    if(Test-Path $DataFile){
      $oldData = ConvertFrom-Json ([IO.File]::ReadAllText($DataFile, [System.Text.Encoding]::UTF8))
      if($oldData -and $oldData.at -and ([DateTimeOffset]::Now.ToUnixTimeMilliseconds() - [long]$oldData.at) -lt 120000){
        if($oldData.breadth){ $breadth = $oldData.breadth }
        if($oldData.limits){ $limits = $oldData.limits }
        if($null -ne $oldData.amount -and [double]$oldData.amount -gt 0){ $marketAmount = [double]$oldData.amount }
      }
      # 重启后沿用当天的指数采样点，迷你走势不必重新积累
      if($oldData -and $oldData.idxHist){
        $today = (Get-Date).ToString('yyyyMMdd')
        foreach($h in @($oldData.idxHist)){
          if(-not $h -or -not $h.code){ continue }
          $arr = New-Object System.Collections.ArrayList
          foreach($pt in @($h.pts)){
            if(-not $pt){ continue }
            $t = [long]$pt.t
            $dt = [DateTimeOffset]::FromUnixTimeMilliseconds($t).LocalDateTime
            if($dt.ToString('yyyyMMdd') -eq $today){ [void]$arr.Add(@{ t = $t; p = [double]$pt.p }) }
          }
          while($arr.Count -gt 89){ $arr.RemoveAt(0) }
          if($arr.Count -gt 0){ $idxHist[[string]$h.code] = $arr }
        }
      }
    }
  } catch {}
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
    # 非交易时段降频，减少无意义的网络请求
    $trading = Test-IsTradingTime
    if(-not $trading -and $interval -lt 30){ $interval = 30 }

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
    # 两市成交额固定取上证指数 + 深证成指
    $txList += 'sh000001'
    $txList += 'sz399001'
    foreach($w in $watch){ if($w.code){ $txList += (ConvertTo-TxCode (ConvertTo-PlainCode ([string]$w.code))) } }

    $out = @{
      at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      ok = $false
      quotes = @()
      indexes = @()
      breadth = $breadth
      limits = $limits
      amount = $marketAmount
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
            $ilist += @{ code = $key; name = $nm; price = $it.price; pct = $it.pct; chg = $it.chg; time = $it.time }
          }
        }
        # 两市成交额（万元 → 亿元）
        if($map.ContainsKey('sh000001') -and $map.ContainsKey('sz399001')){
          $a1 = [double]$map['sh000001'].amt
          $a2 = [double]$map['sz399001'].amt
          if($a1 -gt 0 -or $a2 -gt 0){ $marketAmount = [Math]::Round(($a1 + $a2) / 10000.0, 1) }
        }
        $out.amount = $marketAmount
        # 交易时段累计指数采样点，用于迷你走势
        if($trading){
          $nowMs = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
          foreach($it in $ilist){
            $c = [string]$it.code
            if(-not $idxHist.ContainsKey($c)){ $idxHist[$c] = New-Object System.Collections.ArrayList }
            $arr = $idxHist[$c]
            $lastT = 0L
            if($arr.Count -gt 0){ $lastT = [long]$arr[$arr.Count - 1].t }
            if($arr.Count -eq 0 -or ($nowMs - $lastT) -ge 15000){
              [void]$arr.Add(@{ t = $nowMs; p = [double]$it.pct })
              while($arr.Count -gt 90){ $arr.RemoveAt(0) }
            }
          }
        }
        $out.quotes = $qlist
        $out.indexes = $ilist
        $out.ok = $true
      } catch {
        $out.error = $_.Exception.Message
      }
    }
    $histOut = @()
    foreach($k in @($idxHist.Keys)){
      $histOut += @{ code = [string]$k; pts = @($idxHist[$k]) }
    }
    $out.idxHist = $histOut

    # 先写行情（界面尽快出数），情绪数据随后补写
    Write-DataJson $DataFile $out

    $now = Get-Date
    $needSent = $trading -or ($null -eq $breadth)
    if($needSent -and (($now - $lastSentAt).TotalSeconds -ge $sentEvery)){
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
      if((Test-IsTradingTime) -ne $trading){ break }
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
  Run-BridgeLoop -AccountFile $script:accountPath -SettingsFile $script:settingsPath -UsersFile $script:usersPath -Port $Port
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
        Title="盯盘桌宠" Width="316" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize"
        FontFamily="Microsoft YaHei UI" TextOptions.TextFormattingMode="Display">
  <Window.ContextMenu>
    <ContextMenu>
      <MenuItem x:Name="MenuItemToggle" Header="收起 / 展开行情"/>
      <MenuItem x:Name="MenuItemRefresh" Header="立即刷新"/>
      <MenuItem x:Name="MenuItemSettings" Header="设置…"/>
      <MenuItem x:Name="MenuItemHistory" Header="提醒记录…"/>
      <Separator/>
      <MenuItem x:Name="MenuItemLogin" Header="账户登录 / 切换…"/>
      <MenuItem x:Name="MenuItemLogout" Header="退出登录" Visibility="Collapsed"/>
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
              Margin="2,0,2,6" HorizontalAlignment="Center" MaxWidth="292" BorderBrush="#1A94A3B8" BorderThickness="1">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.16" Color="#0F172A"/>
        </Border.Effect>
        <Grid>
          <Border x:Name="BubbleAccent" Width="4" HorizontalAlignment="Left" CornerRadius="13,0,0,13" Background="#2563EB"/>
          <StackPanel Margin="13,8,12,8">
            <StackPanel x:Name="BubbleHead" Orientation="Horizontal" Margin="0,0,0,2">
              <Border x:Name="BubbleTagBg" Visibility="Collapsed" CornerRadius="5" Padding="5,1,5,1" Background="#EEF4FF" Margin="0,0,6,0" VerticalAlignment="Center">
                <TextBlock x:Name="BubbleTag" Text="" FontSize="9" FontWeight="Bold" Foreground="#2563EB"/>
              </Border>
              <TextBlock x:Name="BubbleTitle" Text="" FontSize="11.5" FontWeight="SemiBold" Foreground="#334155" TextTrimming="CharacterEllipsis" VerticalAlignment="Center"/>
            </StackPanel>
            <TextBlock x:Name="BubbleText" Foreground="#1F2937" FontSize="11.5" TextWrapping="Wrap" LineHeight="17"/>
          </StackPanel>
        </Grid>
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
          <Path x:Name="SparkL" Visibility="Collapsed" Data="M 20,42 L 23,48 L 29,51 L 23,54 L 20,60 L 17,54 L 11,51 L 17,48 Z" Fill="#FFB020"/>
          <Path x:Name="SparkR" Visibility="Collapsed" Data="M 156,38 L 158.5,43 L 163.5,45.5 L 158.5,48 L 156,53 L 153.5,48 L 148.5,45.5 L 153.5,43 Z" Fill="#FF7A59"/>
          <TextBlock x:Name="Zzz" Visibility="Collapsed" Canvas.Left="132" Canvas.Top="6" Text="z z" FontSize="13" FontWeight="Bold" Foreground="#B08968" Opacity="0.85"/>
        </Canvas>
      </Grid>

      <Border x:Name="WatchCard" Background="#F7FFFFFF" CornerRadius="14" Padding="10,8,10,7" Margin="0,2,0,0" BorderBrush="#1A94A3B8" BorderThickness="1">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.14" Color="#0F172A"/>
        </Border.Effect>
        <StackPanel>
          <Grid Margin="0,0,0,6">
            <TextBlock x:Name="WatchTitle" Text="自选 / 持仓" FontSize="10.5" FontWeight="Bold" Foreground="#475569" HorizontalAlignment="Left" TextTrimming="CharacterEllipsis" Margin="0,0,76,0"/>
            <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" VerticalAlignment="Center">
              <Ellipse x:Name="DataDot" Width="5" Height="5" Fill="#94A3B8" Margin="0,0,4,0" VerticalAlignment="Center"/>
              <TextBlock x:Name="DataTime" Text="连接中…" FontSize="9" Foreground="#94A3B8"/>
            </StackPanel>
          </Grid>
          <Border x:Name="SummaryBox" Visibility="Collapsed" Background="#F4F7FB" CornerRadius="8" Padding="8,5,8,5" Margin="0,0,0,6">
            <StackPanel>
              <TextBlock x:Name="SummaryTop" FontSize="9.5" Foreground="#64748B" TextTrimming="CharacterEllipsis"/>
              <StackPanel Orientation="Horizontal" Margin="0,2,0,0">
                <TextBlock x:Name="SummaryDay" FontSize="10" FontWeight="SemiBold" Foreground="#64748B"/>
                <TextBlock x:Name="SummaryPnl" FontSize="10" FontWeight="SemiBold" Foreground="#64748B" Margin="10,0,0,0"/>
              </StackPanel>
            </StackPanel>
          </Border>
          <ScrollViewer x:Name="WatchScroll" MaxHeight="246" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
            <StackPanel x:Name="WatchRows"/>
          </ScrollViewer>
        </StackPanel>
      </Border>

      <Border x:Name="SentCard" Background="#F7FFFFFF" CornerRadius="14" Padding="11,9,10,9" Margin="0,6,0,0" BorderBrush="#1A94A3B8" BorderThickness="1">
        <Border.Effect>
          <DropShadowEffect BlurRadius="16" ShadowDepth="2" Direction="270" Opacity="0.14" Color="#0F172A"/>
        </Border.Effect>
        <StackPanel>
          <Grid x:Name="IdxGrid" Margin="0,0,0,8"/>
          <Border Height="1" Background="#E8EDF4" Margin="0,0,0,7"/>
          <Grid x:Name="BreadthBar" Height="6" Margin="0,0,0,7">
            <Border CornerRadius="3" Background="#EEF2F6"/>
            <Grid>
              <Grid.ColumnDefinitions>
                <ColumnDefinition x:Name="BreadthUpCol" Width="0*"/>
                <ColumnDefinition x:Name="BreadthFlatCol" Width="0*"/>
                <ColumnDefinition x:Name="BreadthDownCol" Width="0*"/>
              </Grid.ColumnDefinitions>
              <Border x:Name="BreadthUp" Grid.Column="0" Background="#E23B2E" CornerRadius="3,0,0,3"/>
              <Border x:Name="BreadthFlat" Grid.Column="1" Background="#CBD5E1"/>
              <Border x:Name="BreadthDown" Grid.Column="2" Background="#0A9D63" CornerRadius="0,3,3,0"/>
            </Grid>
          </Grid>
          <Grid>
            <StackPanel VerticalAlignment="Center" Margin="0,0,52,0">
              <TextBlock x:Name="SentLine" Text="涨跌 --" FontSize="9.5" Foreground="#475569" TextTrimming="CharacterEllipsis"/>
              <TextBlock x:Name="LimitLine" Text="" FontSize="9" Foreground="#94A3B8" Margin="0,2,0,0"/>
            </StackPanel>
            <Border x:Name="MoodPill" HorizontalAlignment="Right" VerticalAlignment="Center" CornerRadius="6" Padding="7,2,7,2" Background="#F1F5F9">
              <TextBlock x:Name="MoodText" Text="--" FontSize="9.5" FontWeight="Bold" Foreground="#64748B"/>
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
$script:rowBorderNone = New-Brush '#00000000'
$script:defaultCardBg = New-Brush '#F7FFFFFF'
$script:defaultCardBorder = New-Brush '#1A94A3B8'

# 命名元素索引
$script:namedList = @('Bubble','BubbleAccent','BubbleHead','BubbleTagBg','BubbleTag','BubbleTitle','BubbleText','PetRoot','WatchCard','SentCard','DataDot','DataTime','WatchTitle','WatchRows','SummaryBox','SummaryTop','SummaryDay','SummaryPnl','IdxGrid','BreadthBar','BreadthUp','BreadthFlat','BreadthDown','BreadthUpCol','BreadthFlatCol','BreadthDownCol','SentLine','LimitLine','MoodPill','MoodText','PetScale','PetShift','EyeL','EyeR','EyeHL','EyeHR','ClosedL','ClosedR','HappyL','HappyR','BrowL','BrowR','BigEyeL','BigEyeR','BigHL','BigHR','MouthN','MouthHappy','MouthSad','MouthO','Sweat','SparkL','SparkR','Zzz','PlatformSwitch')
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
$script:acct = Resolve-StartupAccount
$script:effWatch = Build-EffectiveWatch $script:acct
$script:acctSig = ''
$script:acctMtime = [DateTime]::MinValue
$script:settingsMtime = [DateTime]::MinValue
$script:acctAnnounced = $false
$script:watchRefs = @{}
$script:idxRefs = @()
$script:anchorBottom = $false
$script:anchorBottomEdge = 0.0
$script:mainFrame = $null
$script:faceMode = ''
$script:baseMood = 'normal'
$script:blink = $false
$script:blinkUntil = [DateTime]::MinValue
$script:nextBlink = (Get-Date).AddSeconds(3)
$script:alertUntil = [DateTime]::MinValue
$script:alertFace = 'alert'
$script:rowAlerts = @{}
$script:marketAlertUntil = [DateTime]::MinValue
$script:bubbleVisible = $false
$script:bubbleIsAlert = $false
$script:bubbleUntil = [DateTime]::MinValue
$script:bubbleQueue = New-Object System.Collections.ArrayList
$script:cooldowns = @{}
$script:priceTriggered = @{}
$script:alertHistory = New-Object System.Collections.ArrayList
$script:priceHist = @{}
$script:lastQuotePx = @{}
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
$script:hotkeyActionNames = @{ togglePet = '显示/隐藏桌宠'; togglePanel = '收起/展开行情'; refresh = '立即刷新'; settings = '打开设置'; openApp = '打开盯盘台' }
$script:hotkeyRegistered = @{}
$script:hotkeyFailures = @{}
$script:tray = $null
$script:trayIcon = $null
$script:trayIconAlert = $null
$script:trayBmp = $null
$script:trayBmpAlert = $null
$script:trayAlertActive = $false
$script:trayMenuAccount = $null
$script:trayMenuLogout = $null
$script:trayMenuCollapse = $null
$script:historyOpen = $false
$script:historyWin = $null
$script:nextProcCheck = [DateTime]::MinValue
$script:addStockClient = $null
$script:addStockTask = $null
$script:addStockTimer = $null
$script:addStockResult = $null
$script:addStockDeadline = [DateTime]::MinValue
$script:addStockRow = $null
$script:addStockCode = ''
$script:settingsOpen = $false
$script:loginOpen = $false
$script:loginWin = $null
$script:loginEls = @{}
$script:loginMode = 'login'
$script:debugKeepVisible = [bool]($AutoOpenSettings -or $AutoOpenLogin -or $AutoOpenHistory -or $AutoLoginUser -or $AutoRegisterUser -or $AutoLogout -or $Shot -or $TestAlert -or $AutoAddStock)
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
function Format-Money([double]$v){
  if([double]::IsNaN($v)){ return '--' }
  $sign = ''
  if($v -gt 0.5){ $sign = '+' } elseif($v -lt -0.5){ $sign = '-' }
  return $sign + [Math]::Round([Math]::Abs($v)).ToString('N0')
}
function Format-MoneyShort([double]$v){
  if([double]::IsNaN($v)){ return '--' }
  $a = [Math]::Abs($v)
  if($a -ge 100000000){ return ($v / 100000000).ToString('0.00') + '亿' }
  if($a -ge 10000){ return ($v / 10000).ToString('0.00') + '万' }
  return [Math]::Round($v).ToString('N0')
}
function Format-Yi([double]$v){
  if([double]::IsNaN($v) -or $v -le 0){ return '--' }
  if($v -ge 10000){ return ($v / 10000).ToString('0.00') + '万亿' }
  return [Math]::Round($v).ToString('N0') + '亿'
}
function Format-AmtWan([double]$v){
  if([double]::IsNaN($v) -or $v -le 0){ return '--' }
  if($v -ge 10000){ return ($v / 10000).ToString('0.00') + '亿' }
  return [Math]::Round($v).ToString('N0') + '万'
}
function Set-Vis([string]$name, [string]$v){
  $el = $script:els[$name]
  if($el){ $el.Visibility = $v }
}

# ==================== 桌宠表情 ====================
function Apply-Face {
  $mode = $script:baseMood
  if((Get-Date) -lt $script:alertUntil){
    $mode = [string]$script:alertFace
    if(-not $mode){ $mode = 'alert' }
  } elseif($script:blink -and $mode -ne 'sleep'){
    $mode = 'blink'
  }
  if($script:faceMode -eq $mode){ return }
  $script:faceMode = $mode
  $variant = @('EyeL','EyeR','EyeHL','EyeHR','ClosedL','ClosedR','HappyL','HappyR','BrowL','BrowR','BigEyeL','BigEyeR','BigHL','BigHR','MouthN','MouthHappy','MouthSad','MouthO','Sweat','SparkL','SparkR','Zzz')
  foreach($n in $variant){ Set-Vis $n 'Collapsed' }
  $toShow = @()
  if($mode -eq 'normal'){ $toShow = @('EyeL','EyeR','EyeHL','EyeHR','MouthN') }
  elseif($mode -eq 'blink'){ $toShow = @('ClosedL','ClosedR','MouthN') }
  elseif($mode -eq 'happy'){ $toShow = @('HappyL','HappyR','MouthHappy') }
  elseif($mode -eq 'excited'){ $toShow = @('HappyL','HappyR','MouthHappy','SparkL','SparkR') }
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

# ==================== 气泡与提醒样式 ====================
function Get-BubbleStyle([string]$kind){
  $s = @{
    tag = ''; accent = '#2563EB'; bg = '#FFFFFF'; border = '#1A94A3B8'; fg = '#2563EB'
    tagBg = '#EEF4FF'; face = ''; rowTag = ''; rowBg = '#F4F7FB'; rowBorder = '#00000000'
    sentBorder = ''; sentBg = ''
  }
  if($kind -eq 'price'){
    $s.tag = '到价'; $s.accent = '#D97706'; $s.bg = '#FFF9EC'; $s.border = '#F1D39E'; $s.fg = '#B45309'; $s.tagBg = '#FCEFD5'
    $s.face = 'alert'; $s.rowTag = '到价'; $s.rowBg = '#FFF7E6'; $s.rowBorder = '#F0C36B'
  } elseif($kind -eq 'zt' -or $kind -eq 'squ'){
    if($kind -eq 'zt'){ $s.tag = '涨停'; $s.rowTag = '涨停' } else { $s.tag = '急拉'; $s.rowTag = '急拉' }
    $s.accent = '#E23B2E'; $s.bg = '#FEF3F1'; $s.border = '#F5C4BD'; $s.fg = '#C81E1E'; $s.tagBg = '#FADBD7'
    $s.face = 'excited'; $s.rowBg = '#FDECEA'; $s.rowBorder = '#F2B4AC'
  } elseif($kind -eq 'dt' -or $kind -eq 'dmp'){
    if($kind -eq 'dt'){ $s.tag = '跌停'; $s.rowTag = '跌停' } else { $s.tag = '急跌'; $s.rowTag = '急跌' }
    $s.accent = '#0A9D63'; $s.bg = '#EEFBF5'; $s.border = '#B9E6D1'; $s.fg = '#047857'; $s.tagBg = '#D3F2E3'
    $s.face = 'sad'; $s.rowBg = '#E4F6EE'; $s.rowBorder = '#9FDCC2'
  } elseif($kind -eq 'breadthUp'){
    $s.tag = '普涨'; $s.accent = '#E23B2E'; $s.bg = '#FEF3F1'; $s.border = '#F5C4BD'; $s.fg = '#C81E1E'; $s.tagBg = '#FADBD7'
    $s.face = 'excited'; $s.sentBorder = '#F0B3AB'; $s.sentBg = '#FFF8F7'
  } elseif($kind -eq 'breadthDown'){
    $s.tag = '普跌'; $s.accent = '#0A9D63'; $s.bg = '#EEFBF5'; $s.border = '#B9E6D1'; $s.fg = '#047857'; $s.tagBg = '#D3F2E3'
    $s.face = 'sad'; $s.sentBorder = '#9FDCC2'; $s.sentBg = '#F7FDFA'
  }
  return $s
}

function Set-BubbleVisual([string]$kind, [string]$title, [string]$text){
  $e = $script:els
  $st = Get-BubbleStyle $kind
  Set-Text $e['BubbleTag'] $st.tag
  Set-Text $e['BubbleTitle'] $title
  Set-Text $e['BubbleText'] $text
  if($e['BubbleTagBg']){
    if($st.tag){ $e['BubbleTagBg'].Visibility = 'Visible' } else { $e['BubbleTagBg'].Visibility = 'Collapsed' }
    $e['BubbleTagBg'].Background = New-Brush $st.tagBg
  }
  if($e['BubbleHead']){
    if($st.tag -or $title){ $e['BubbleHead'].Visibility = 'Visible' } else { $e['BubbleHead'].Visibility = 'Collapsed' }
  }
  if($e['BubbleTag']){ $e['BubbleTag'].Foreground = New-Brush $st.fg }
  if($e['BubbleAccent']){ $e['BubbleAccent'].Background = New-Brush $st.accent }
  if($e['Bubble']){
    $e['Bubble'].Background = New-Brush $st.bg
    $e['Bubble'].BorderBrush = New-Brush $st.border
  }
}

function Invoke-AlertSound([string]$kind){
  try {
    if(-not $script:cfg.sound){ return }
    if($kind -eq 'zt' -or $kind -eq 'squ'){ [System.Media.SystemSounds]::Exclamation.Play() }
    elseif($kind -eq 'dt' -or $kind -eq 'dmp'){ [System.Media.SystemSounds]::Hand.Play() }
    else { [System.Media.SystemSounds]::Asterisk.Play() }
  } catch {}
}

function Format-TrayText([string]$s){
  $t = ($s + '') -replace '[\r\n]+', ' '
  $t = $t.Trim()
  if($t.Length -gt 63){ $t = $t.Substring(0, 63) }
  return $t
}

function Update-TrayTooltip {
  try {
    if(-not $script:tray){ return }
    if($script:trayAlertActive){ return }
    $tip = '盯盘桌宠'
    $idx = @()
    if($script:lastData){ $idx = @($script:lastData.indexes) }
    $parts = @()
    foreach($i in ($idx | Select-Object -First 2)){
      if($i){ $parts += ([string]$i.name + ' ' + (Format-Pct ([double]$i.pct))) }
    }
    if($parts.Count -gt 0){ $tip = '盯盘桌宠 · ' + ($parts -join ' ') }
    $script:tray.Text = Format-TrayText $tip
  } catch {}
}

function Set-TrayAlert([bool]$on, [string]$tip){
  try {
    if(-not $script:tray){ return }
    if($on){
      $script:trayAlertActive = $true
      if($script:trayIconAlert){ $script:tray.Icon = $script:trayIconAlert }
      if($tip){ $script:tray.Text = Format-TrayText ('提醒 · ' + $tip) }
    } else {
      $script:trayAlertActive = $false
      if($script:trayIcon){ $script:tray.Icon = $script:trayIcon }
      Update-TrayTooltip
    }
  } catch {}
}

function Show-TrayBalloon([string]$title, [string]$text, [string]$kind){
  try {
    if(-not $script:tray){ return }
    $script:tray.BalloonTipTitle = Format-TrayText ([string]$title)
    $script:tray.BalloonTipText = (([string]$text) -replace "`r?`n", '：')
    if($kind -eq 'zt' -or $kind -eq 'dt' -or $kind -eq 'squ' -or $kind -eq 'dmp'){
      $script:tray.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Warning
    } else {
      $script:tray.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
    }
    $script:tray.ShowBalloonTip(6000)
  } catch {}
}

function Show-InfoBubble([string]$text, [double]$sec, [switch]$Calm){
  if(-not $script:els['Bubble']){ return }
  Set-BubbleVisual 'info' '' $text
  $script:els['Bubble'].Visibility = 'Visible'
  $script:bubbleVisible = $true
  $script:bubbleIsAlert = $false
  $script:bubbleUntil = (Get-Date).AddSeconds($sec)
  Set-TrayAlert $false ''
  if(-not $Calm){
    $script:alertFace = 'alert'
    $script:alertUntil = (Get-Date).AddSeconds(4.5)
    Apply-Face
    Bounce-Pet
  }
}

function Show-Bubble([string]$text, [double]$sec, [switch]$Calm){
  if(-not $script:els['Bubble']){ return }
  # 提醒气泡显示期间，普通提示排队，不覆盖提醒
  if($script:bubbleVisible -and $script:bubbleIsAlert){
    [void]$script:bubbleQueue.Add(@{ kind = 'info'; title = ''; text = $text; sec = $sec; calm = $true })
    return
  }
  Show-InfoBubble $text $sec -Calm:$Calm
}

function Show-AlertItem($item){
  if(-not $script:els['Bubble']){ return }
  $kind = [string]$item.kind
  $st = Get-BubbleStyle $kind
  Set-BubbleVisual $kind ([string]$item.title) ([string]$item.text)
  $script:els['Bubble'].Visibility = 'Visible'
  $script:bubbleVisible = $true
  $script:bubbleIsAlert = $true
  $script:bubbleUntil = (Get-Date).AddSeconds(7)
  if($st.face){
    $script:alertFace = [string]$st.face
    $script:alertUntil = (Get-Date).AddSeconds(5.5)
    Apply-Face
    Bounce-Pet
  }
  Invoke-AlertSound $kind
  $firstLine = (([string]$item.text) -split "`r?`n")[0]
  Set-TrayAlert $true (([string]$item.title) + ' ' + $firstLine)
  if($script:hidden -or $script:offHourHidden){
    Show-TrayBalloon ([string]$item.title) ([string]$item.text) $kind
  }
}

function Push-Alert([string]$kind, [string]$title, [string]$text){
  if(-not $text){ return }
  # 记录提醒历史（最近 20 条，持久化）
  [void]$script:alertHistory.Add(@{ at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); kind = $kind; title = $title; text = $text })
  while($script:alertHistory.Count -gt 20){ $script:alertHistory.RemoveAt(0) }
  Save-AlertState
  $item = @{ kind = $kind; title = $title; text = $text }
  if($script:bubbleVisible){
    if(-not $script:bubbleIsAlert){
      Show-AlertItem $item
    } else {
      [void]$script:bubbleQueue.Add($item)
    }
    return
  }
  Show-AlertItem $item
}
function Show-Next-Bubble {
  if($script:bubbleQueue.Count -le 0){ return }
  $item = $script:bubbleQueue[0]
  $script:bubbleQueue.RemoveAt(0)
  if([string]$item.kind -eq 'info'){
    Show-InfoBubble ([string]$item.text) ([double]$item.sec) -Calm:$true
  } else {
    Show-AlertItem $item
  }
}
function Update-Bubble([DateTime]$now){
  if(-not $script:bubbleVisible){ return }
  if($now -ge $script:bubbleUntil){
    if($script:bubbleQueue.Count -gt 0){ Show-Next-Bubble }
    else {
      if($script:els['Bubble']){ $script:els['Bubble'].Visibility = 'Collapsed' }
      $script:bubbleVisible = $false
      $script:bubbleIsAlert = $false
      Set-TrayAlert $false ''
    }
  }
}

# 自选行 / 大盘卡的提醒高亮
function Set-RowAlert([string]$code, [string]$kind){
  try {
    if(-not $script:watchRefs.ContainsKey($code)){ return }
    $st = Get-BubbleStyle $kind
    if(-not $st.rowTag){ return }
    $r = $script:watchRefs[$code]
    if($r.Row){
      $r.Row.Background = New-Brush $st.rowBg
      $r.Row.BorderBrush = New-Brush $st.rowBorder
    }
    if($r.TagBg){
      $r.TagBg.Background = New-Brush $st.tagBg
      $r.TagBg.Visibility = 'Visible'
    }
    if($r.TagText){
      Set-Text $r.TagText $st.rowTag
      $r.TagText.Foreground = New-Brush $st.fg
    }
    if($r.Row){ try { $r.Row.BringIntoView() } catch {} }
    $script:rowAlerts[$code] = (Get-Date).AddSeconds(12)
  } catch {}
}

function Set-MarketAlert([string]$kind){
  try {
    $st = Get-BubbleStyle $kind
    if(-not $st.sentBorder){ return }
    $card = $script:els['SentCard']
    if($card){
      $card.BorderBrush = New-Brush $st.sentBorder
      $card.Background = New-Brush $st.sentBg
    }
    $script:marketAlertUntil = (Get-Date).AddSeconds(12)
  } catch {}
}

function Update-AlertHighlights([DateTime]$now){
  if($script:rowAlerts.Count -gt 0){
    $expired = @()
    foreach($k in @($script:rowAlerts.Keys)){
      if($now -ge $script:rowAlerts[$k]){ $expired += [string]$k }
    }
    foreach($k in $expired){
      $script:rowAlerts.Remove($k)
      if($script:watchRefs.ContainsKey($k)){
        $r = $script:watchRefs[$k]
        if($r.Row){
          $r.Row.Background = $script:rowBg
          $r.Row.BorderBrush = $script:rowBorderNone
        }
        if($r.TagBg){ $r.TagBg.Visibility = 'Collapsed' }
      }
    }
  }
  if($script:marketAlertUntil -ne [DateTime]::MinValue -and $now -ge $script:marketAlertUntil){
    $script:marketAlertUntil = [DateTime]::MinValue
    $card = $script:els['SentCard']
    if($card){
      $card.BorderBrush = $script:defaultCardBorder
      $card.Background = $script:defaultCardBg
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

# 提醒状态持久化：冷却、到价触发标记、提醒历史
function Read-AlertState {
  try {
    if(-not (Test-Path $script:alertStatePath)){ return }
    $j = ConvertFrom-Json ([IO.File]::ReadAllText($script:alertStatePath, [System.Text.Encoding]::UTF8))
    if($j.cooldowns){
      $cut = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - 24 * 3600 * 1000
      foreach($p in $j.cooldowns.PSObject.Properties){
        $ms = 0L
        if([long]::TryParse([string]$p.Value, [ref]$ms) -and $ms -ge $cut){
          $script:cooldowns[[string]$p.Name] = [DateTimeOffset]::FromUnixTimeMilliseconds($ms).LocalDateTime
        }
      }
    }
    if($j.priceTriggered){
      foreach($p in $j.priceTriggered.PSObject.Properties){
        if([bool]$p.Value){ $script:priceTriggered[[string]$p.Name] = $true }
      }
    }
    if($j.history){
      foreach($h in @($j.history)){
        if($h){
          [void]$script:alertHistory.Add(@{ at = [long]$h.at; kind = [string]$h.kind; title = [string]$h.title; text = [string]$h.text })
        }
      }
      while($script:alertHistory.Count -gt 20){ $script:alertHistory.RemoveAt(0) }
    }
  } catch {}
}

function Save-AlertState {
  try {
    $dir = Split-Path -Parent $script:alertStatePath
    if(-not (Test-Path $dir)){ [void](New-Item -ItemType Directory -Path $dir -Force) }
    $cd = @{}
    $cut = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - 24 * 3600 * 1000
    foreach($k in @($script:cooldowns.Keys)){
      $d = $script:cooldowns[$k]
      $ms = (New-Object System.DateTimeOffset($d)).ToUnixTimeMilliseconds()
      if($ms -ge $cut){ $cd[[string]$k] = [long]$ms }
    }
    $pt = @{}
    foreach($k in @($script:priceTriggered.Keys)){
      if($script:priceTriggered[$k]){ $pt[[string]$k] = $true }
    }
    $hist = @()
    foreach($h in $script:alertHistory){
      $hist += @{ at = [long]$h.at; kind = [string]$h.kind; title = [string]$h.title; text = [string]$h.text }
    }
    $out = @{ cooldowns = $cd; priceTriggered = $pt; history = $hist }
    $json = ConvertTo-Json -InputObject $out -Depth 6
    $tmp = $script:alertStatePath + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if(Test-Path $script:alertStatePath){ [IO.File]::Delete($script:alertStatePath) }
    [IO.File]::Move($tmp, $script:alertStatePath)
  } catch {}
}

# ==================== 账户视图（本机 account.json；平台经桥接回写） ====================
function Update-WatchHeader {
  try {
    $user = ([string]$script:acct.user).Trim()
    $title = '自选 / 持仓 · 未登录'
    if($user){ $title = '自选 / 持仓 · ' + $user }
    Set-Text $script:els['WatchTitle'] $title
    if($script:els['WatchTitle']){
      if($user){
        $tip = '点击切换账户'
      } else {
        $tip = '点击登录 / 注册'
      }
      $script:els['WatchTitle'].ToolTip = $tip
    }
  } catch {}
  try { Update-TrayMenu } catch {}
}

function Apply-AccountData($acct, [switch]$Silent){
  if(-not $acct){ return }
  $list = Build-EffectiveWatch $acct
  $user = ([string]$acct.user).Trim()
  $src = ([string]$acct.source).Trim()
  $sigParts = @()
  foreach($it in $list){
    $lvs = @()
    foreach($lv in @($it.alertLevels)){ if($lv){ $lvs += ($lv.p.ToString('0.00') + '@' + [string]$lv.t) } }
    $sigParts += ("{0}|{1}|{2}|{3}|{4}|{5}|{6}" -f $it.code, $it.name, $it.cost, $it.qty, $it.alertHigh, $it.alertLow, ($lvs -join ','))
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
    $msg = '账户已更新'
    if($user){ $msg = '已切换到账户「' + $user + '」' }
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
  $script:rowAlerts = @{}
  if($script:els['SummaryBox']){ $script:els['SummaryBox'].Visibility = 'Collapsed' }
  $items = @($script:effWatch)
  if($items.Count -le 0){
    $tv = New-Object System.Windows.Controls.TextBlock
    $tv.Text = '还没有自选，点击这里添加'
    $tv.FontSize = 11
    $tv.Foreground = New-Brush '#2563EB'
    $tv.Cursor = [System.Windows.Input.Cursors]::Hand
    $tv.Margin = New-Object System.Windows.Thickness(4,10,4,10)
    $tv.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $tv.Add_MouseLeftButtonDown({ param($s, $e); $e.Handled = $true })
    $tv.Add_MouseLeftButtonUp({ param($s, $e); $e.Handled = $true; Open-Settings })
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
    $rowBorder.BorderThickness = New-Object System.Windows.Thickness(1)
    $rowBorder.BorderBrush = $script:rowBorderNone

    $grid = New-Object System.Windows.Controls.Grid
    $c0 = New-Object System.Windows.Controls.ColumnDefinition
    $c0.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
    $c1 = New-Object System.Windows.Controls.ColumnDefinition
    $c1.Width = [System.Windows.GridLength]::Auto
    $c2 = New-Object System.Windows.Controls.ColumnDefinition
    $c2.Width = New-Object System.Windows.GridLength(64)
    $grid.ColumnDefinitions.Add($c0)
    $grid.ColumnDefinitions.Add($c1)
    $grid.ColumnDefinitions.Add($c2)

    $sp = New-Object System.Windows.Controls.StackPanel
    $nameLine = New-Object System.Windows.Controls.StackPanel
    $nameLine.Orientation = [System.Windows.Controls.Orientation]::Horizontal
    $tbName = New-Object System.Windows.Controls.TextBlock
    $nmText = [string]$w.name
    if(-not $nmText){ $nmText = $code }
    $tbName.Text = $nmText
    $tbName.FontSize = 12
    $tbName.FontWeight = [System.Windows.FontWeights]::SemiBold
    $tbName.Foreground = $script:inkBrush
    $tbName.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
    $tbName.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    [void]$nameLine.Children.Add($tbName)

    if($nmText -ne $code){
      $tbCode = New-Object System.Windows.Controls.TextBlock
      $tbCode.Text = $code
      $tbCode.FontSize = 8.5
      $tbCode.Foreground = $script:mutedBrush
      $tbCode.Margin = New-Object System.Windows.Thickness(4,2,0,0)
      $tbCode.VerticalAlignment = [System.Windows.VerticalAlignment]::Bottom
      [void]$nameLine.Children.Add($tbCode)
    }

    $holdTag = New-Object System.Windows.Controls.Border
    $holdTag.CornerRadius = New-Object System.Windows.CornerRadius(4)
    $holdTag.Padding = New-Object System.Windows.Thickness(4,0,4,1)
    $holdTag.Margin = New-Object System.Windows.Thickness(5,0,0,0)
    $holdTag.Background = New-Brush '#EEF4FF'
    $holdTag.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    if([double]$w.qty -gt 0){ $holdTag.Visibility = 'Visible' } else { $holdTag.Visibility = 'Collapsed' }
    $holdText = New-Object System.Windows.Controls.TextBlock
    $holdText.Text = '仓'
    $holdText.FontSize = 8.5
    $holdText.FontWeight = [System.Windows.FontWeights]::Bold
    $holdText.Foreground = New-Brush '#2563EB'
    $holdTag.Child = $holdText
    [void]$nameLine.Children.Add($holdTag)

    $tagBg = New-Object System.Windows.Controls.Border
    $tagBg.CornerRadius = New-Object System.Windows.CornerRadius(4)
    $tagBg.Padding = New-Object System.Windows.Thickness(4,0,4,1)
    $tagBg.Margin = New-Object System.Windows.Thickness(5,0,0,0)
    $tagBg.Background = $script:upBg
    $tagBg.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $tagBg.Visibility = 'Collapsed'
    $tagText = New-Object System.Windows.Controls.TextBlock
    $tagText.Text = ''
    $tagText.FontSize = 8.5
    $tagText.FontWeight = [System.Windows.FontWeights]::Bold
    $tagText.Foreground = $script:upBrush
    $tagBg.Child = $tagText
    [void]$nameLine.Children.Add($tagBg)

    $tbPnl = New-Object System.Windows.Controls.TextBlock
    $tbPnl.Text = ''
    $tbPnl.FontSize = 9
    $tbPnl.Foreground = $script:mutedBrush
    $tbPnl.Visibility = 'Collapsed'
    [void]$sp.Children.Add($nameLine)
    [void]$sp.Children.Add($tbPnl)
    [System.Windows.Controls.Grid]::SetColumn($sp, 0)
    [void]$grid.Children.Add($sp)

    $tbPrice = New-Object System.Windows.Controls.TextBlock
    $tbPrice.Text = '--'
    $tbPrice.FontSize = 12.5
    $tbPrice.FontWeight = [System.Windows.FontWeights]::SemiBold
    $tbPrice.Foreground = $script:inkBrush
    $tbPrice.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $tbPrice.Margin = New-Object System.Windows.Thickness(0,0,8,0)
    [System.Windows.Controls.Grid]::SetColumn($tbPrice, 1)
    [void]$grid.Children.Add($tbPrice)

    $pctBorder = New-Object System.Windows.Controls.Border
    $pctBorder.CornerRadius = New-Object System.Windows.CornerRadius(6)
    $pctBorder.Padding = New-Object System.Windows.Thickness(4,3,4,3)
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
    $script:watchRefs[$code] = @{
      Name = $tbName; Price = $tbPrice; Pct = $tbPct; PctBg = $pctBorder; Pnl = $tbPnl
      Row = $rowBorder; TagBg = $tagBg; TagText = $tagText; HoldTag = $holdTag; Item = $w
    }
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
    $spark = New-Object System.Windows.Controls.Canvas
    $spark.Width = 66
    $spark.Height = 16
    $spark.Margin = New-Object System.Windows.Thickness(0,2,0,0)
    $spark.ClipToBounds = $true
    [void]$sp.Children.Add($tbName)
    [void]$sp.Children.Add($tbPct)
    [void]$sp.Children.Add($tbPrice)
    [void]$sp.Children.Add($spark)
    [System.Windows.Controls.Grid]::SetColumn($sp, $n)
    [void]$grid.Children.Add($sp)
    $script:idxRefs += @{ key = [string]$it.code; Name = $tbName; Pct = $tbPct; Price = $tbPrice; Spark = $spark }
    $n++
  }
}

function Update-IndexSpark($r, $pts){
  try {
    if(-not $r -or -not $r.Spark){ return }
    $canvas = $r.Spark
    $canvas.Children.Clear()
    $list = @($pts)
    if($list.Count -lt 3){ return }
    $vals = @()
    foreach($p in $list){
      if($null -ne $p){ $vals += [double]$p.p }
    }
    if($vals.Count -lt 3){ return }
    $min = ($vals | Measure-Object -Minimum).Minimum
    $max = ($vals | Measure-Object -Maximum).Maximum
    if(($max - $min) -lt 0.05){
      $mid = ($max + $min) / 2
      $min = $mid - 0.025
      $max = $mid + 0.025
    }
    $w = [double]$canvas.Width
    $h = [double]$canvas.Height
    $n = $vals.Count
    $line = New-Object System.Windows.Shapes.Polyline
    $line.StrokeThickness = 1.4
    $line.StrokeLineJoin = [System.Windows.Media.PenLineJoin]::Round
    $line.StrokeStartLineCap = [System.Windows.Media.PenLineCap]::Round
    $line.StrokeEndLineCap = [System.Windows.Media.PenLineCap]::Round
    $line.Stroke = $r.Pct.Foreground
    $pc = New-Object System.Windows.Media.PointCollection
    for($i = 0; $i -lt $n; $i++){
      $x = $w * $i / ($n - 1)
      $y = $h - (($vals[$i] - $min) / ($max - $min)) * ($h - 2) - 1
      $pc.Add((New-Object System.Windows.Point($x, $y)))
    }
    $line.Points = $pc
    [void]$canvas.Children.Add($line)
  } catch {}
}

function Set-BreadthCols([double]$up, [double]$flat, [double]$down){
  $tot = $up + $flat + $down
  $cu = $script:els['BreadthUpCol']
  $cf = $script:els['BreadthFlatCol']
  $cd = $script:els['BreadthDownCol']
  if(-not $cu -or -not $cf -or -not $cd){ return }
  if($tot -le 0){
    $cu.Width = New-Object System.Windows.GridLength(0, [System.Windows.GridUnitType]::Star)
    $cf.Width = New-Object System.Windows.GridLength(0, [System.Windows.GridUnitType]::Star)
    $cd.Width = New-Object System.Windows.GridLength(0, [System.Windows.GridUnitType]::Star)
    return
  }
  $cu.Width = New-Object System.Windows.GridLength(($up / $tot), [System.Windows.GridUnitType]::Star)
  $cf.Width = New-Object System.Windows.GridLength(([Math]::Max($flat, 0.001 * $tot) / $tot), [System.Windows.GridUnitType]::Star)
  $cd.Width = New-Object System.Windows.GridLength(($down / $tot), [System.Windows.GridUnitType]::Star)
}

function Update-Sentiment($data){
  $lineEl = $script:els['SentLine']
  $limitEl = $script:els['LimitLine']
  $moodText = $script:els['MoodText']
  $moodPill = $script:els['MoodPill']
  $b = $data.breadth
  $lim = $data.limits
  if($b){
    $up = [double]$b.up; $flat = [double]$b.flat; $down = [double]$b.down
    $tot = $up + $flat + $down
    if($lineEl){ Set-Text $lineEl ("涨 {0} · 平 {1} · 跌 {2}" -f $b.up, $b.flat, $b.down) }
    Set-Vis 'BreadthBar' 'Visible'
    Set-BreadthCols $up $flat $down
    $score = 50
    if($tot -gt 0){ $score = [Math]::Round((($up - $down) / $tot) * 50 + 50) }
    if($score -lt 0){ $score = 0 }
    if($score -gt 100){ $score = 100 }
    $label = '中性'
    if($score -ge 78){ $label = '亢奋' }
    elseif($score -ge 60){ $label = '偏暖' }
    elseif($score -ge 42){ $label = '中性' }
    elseif($score -ge 25){ $label = '偏弱' }
    else { $label = '冰点' }
    if($moodText){
      Set-Text $moodText $label
      if($moodPill){
        if($score -ge 60){ $moodText.Foreground = $script:upBrush; $moodPill.Background = $script:upBg }
        elseif($score -le 40){ $moodText.Foreground = $script:downBrush; $moodPill.Background = $script:downBg }
        else { $moodText.Foreground = $script:flatBrush; $moodPill.Background = $script:flatBg }
      }
    }
  } else {
    if($lineEl){ Set-Text $lineEl '涨跌 --' }
    Set-Vis 'BreadthBar' 'Collapsed'
    if($moodText){
      Set-Text $moodText '--'
      if($moodPill){ $moodText.Foreground = $script:flatBrush; $moodPill.Background = $script:flatBg }
    }
  }
  $amtTxt = ''
  if($null -ne $data.amount -and [double]$data.amount -gt 0){ $amtTxt = '成交 ' + (Format-Yi ([double]$data.amount)) }
  $limTxt = ''
  if($lim){
    $ztTxt = '--'
    if($null -ne $lim.zt){ $ztTxt = [string]$lim.zt }
    $dtTxt = '--'
    if($null -ne $lim.dt){ $dtTxt = [string]$lim.dt }
    $limTxt = "涨停 {0} · 跌停 {1}" -f $ztTxt, $dtTxt
  }
  $parts = @()
  if($amtTxt){ $parts += $amtTxt }
  if($limTxt){ $parts += $limTxt }
  if($limitEl){ Set-Text $limitEl ($parts -join ' · ') }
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

function Get-PortfolioStats($data){
  if(-not $data){ return $null }
  $qmap = @{}
  foreach($q in @($data.quotes)){
    if($q){ $qmap[[string]$q.code] = $q }
  }
  $count = 0; $mv = 0.0; $day = 0.0; $pnl = 0.0; $costSum = 0.0; $dayOk = $false; $pnlOk = $false
  foreach($w in @($script:effWatch)){
    $qty = [double]$w.qty
    if($qty -le 0){ continue }
    $code = [string]$w.code
    if(-not $qmap.ContainsKey($code)){ continue }
    $q = $qmap[$code]
    $price = [double]$q.price
    if($price -le 0){ continue }
    $count++
    $mv += $price * $qty
    $cost = [double]$w.cost
    if($cost -gt 0){ $pnl += ($price - $cost) * $qty; $costSum += $cost * $qty; $pnlOk = $true }
    $pre = [double]$q.pre
    if($pre -gt 0){ $day += ($price - $pre) * $qty; $dayOk = $true }
  }
  if($count -le 0){ return $null }
  return @{ count = $count; mv = $mv; day = $day; dayOk = $dayOk; pnl = $pnl; pnlOk = $pnlOk; costSum = $costSum; cash = [double]$script:acct.cash }
}

function Update-PortfolioSummary($data){
  $box = $script:els['SummaryBox']
  if(-not $box){ return }
  $st = Get-PortfolioStats $data
  if(-not $st){ $box.Visibility = 'Collapsed'; return }
  $topParts = @('持仓 ' + $st.count + ' 只', '市值 ' + (Format-MoneyShort $st.mv))
  if($st.cash -gt 0 -and ($st.mv + $st.cash) -gt 0){
    $ratio = [Math]::Round($st.mv / ($st.mv + $st.cash) * 100)
    $topParts += ('仓位 ' + $ratio + '%')
  }
  Set-Text $script:els['SummaryTop'] ($topParts -join ' · ')
  $dayEl = $script:els['SummaryDay']
  if($dayEl){
    if($st.dayOk){
      Set-Text $dayEl ('当日 ' + (Format-Money $st.day))
      if($st.day -gt 0.5){ $dayEl.Foreground = $script:upBrush }
      elseif($st.day -lt -0.5){ $dayEl.Foreground = $script:downBrush }
      else { $dayEl.Foreground = $script:flatBrush }
    } else {
      Set-Text $dayEl '当日 --'
      $dayEl.Foreground = $script:mutedBrush
    }
  }
  $pnlEl = $script:els['SummaryPnl']
  if($pnlEl){
    if($st.pnlOk -and $st.costSum -gt 0){
      $pp = $st.pnl / $st.costSum * 100
      Set-Text $pnlEl ('浮动 ' + (Format-Money $st.pnl) + ' (' + (Format-Pct $pp) + ')')
      if($st.pnl -gt 0.5){ $pnlEl.Foreground = $script:upBrush }
      elseif($st.pnl -lt -0.5){ $pnlEl.Foreground = $script:downBrush }
      else { $pnlEl.Foreground = $script:flatBrush }
    } else {
      Set-Text $pnlEl ''
    }
  }
  $box.Visibility = 'Visible'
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
    if($r.Row){
      $tipParts = @()
      $pre = [double]$q.pre; $high = [double]$q.high; $low = [double]$q.low; $amt = [double]$q.amt
      if($pre -gt 0){ $tipParts += ('昨收 ' + (Format-Price $pre $code)) }
      if($high -gt 0){ $tipParts += ('最高 ' + (Format-Price $high $code)) }
      if($low -gt 0){ $tipParts += ('最低 ' + (Format-Price $low $code)) }
      if($amt -gt 0){ $tipParts += ('成交额 ' + (Format-AmtWan $amt)) }
      if($qty -gt 0 -and $pre -gt 0 -and $price -gt 0){
        $tipParts += ('今日盈亏 ' + (Format-Money (($price - $pre) * $qty)))
      }
      if($tipParts.Count -gt 0){ $r.Row.ToolTip = ($tipParts -join "`n") }
    }
  }
  # 指数
  $idxMap = @{}
  foreach($i in @($data.indexes)){
    if($i){ $idxMap[[string]$i.code] = $i }
  }
  $histMap = @{}
  if($data.idxHist){
    foreach($h in @($data.idxHist)){
      if($h -and $h.code){ $histMap[[string]$h.code] = @($h.pts) }
    }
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
    Update-IndexSpark $r $histMap[$r.key]
  }
  Update-Sentiment $data
  Update-PortfolioSummary $data
  Update-TrayTooltip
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
  $cdPrice = [Math]::Max(1, [int]$script:cfg.cooldownPrice) * 60
  $cdLimit = [Math]::Max(1, [int]$script:cfg.cooldownLimit) * 60
  $cdSwing = [Math]::Max(1, [int]$script:cfg.cooldownSwing) * 60
  $cdBreadth = [Math]::Max(1, [int]$script:cfg.cooldownBreadth) * 60
  $bUpRatio = [double]$script:cfg.breadthUp / 100.0
  $bDownRatio = [double]$script:cfg.breadthDown / 100.0
  $freshCount = 0
  $todayStr = (Get-Date).ToString('yyyyMMdd')
  foreach($q in @($data.quotes)){
    if(-not $q){ continue }
    $code = [string]$q.code
    $price = [double]$q.price
    $pct = [double]$q.pct
    if($price -le 0){ continue }
    # 节假日 / 停牌时行情时间不是今天，跳过提醒避免误报
    if(-not (Test-QuoteTimeToday ([string]$q.time))){ continue }
    $freshCount++
    $name = [string]$q.name
    $cfgItem = $null
    if($script:watchRefs.ContainsKey($code)){ $cfgItem = $script:watchRefs[$code].Item }
    if($cfgItem -and $cfgItem.name){ $name = [string]$cfgItem.name }
    # 平台「我的价位」：按价格穿越触发到价提醒（与平台关键位规则一致）
    $prevPx = 0.0
    $hasPrev = $false
    if($script:lastQuotePx.ContainsKey($code)){
      $spx = $script:lastQuotePx[$code]
      if($spx -and [string]$spx.d -eq $todayStr){ $prevPx = [double]$spx.p; $hasPrev = $true }
    }
    $script:lastQuotePx[$code] = @{ d = $todayStr; p = $price }
    if($cfgItem -and $al.price -and $hasPrev -and $prevPx -gt 0){
      foreach($lv in @($cfgItem.alertLevels)){
        if(-not $lv){ continue }
        $lp = [double]$lv.p
        if($lp -le 0){ continue }
        $lt = [string]$lv.t
        if(-not $lt){ $lt = '我的价位' }
        $crossUp = ($prevPx -lt $lp -and $price -ge $lp)
        $crossDown = ($prevPx -ge $lp -and $price -lt $lp)
        if(-not $crossUp -and -not $crossDown){ continue }
        $suffix = ':dn'
        if($crossUp){ $suffix = ':up' }
        $lk = $code + ':lv:' + $lp.ToString('0.0000') + $suffix
        if(Test-Cooldown $lk $cdPrice){ continue }
        $lpTxt = Format-Price $lp $code
        if($crossUp){
          Push-Alert 'price' $name ("站上 {0} {1}`n现价 {2}（{3}）" -f $lt, $lpTxt, (Format-Price $price $code), (Format-Pct $pct))
        } else {
          Push-Alert 'price' $name ("跌破 {0} {1}`n现价 {2}（{3}）" -f $lt, $lpTxt, (Format-Price $price $code), (Format-Pct $pct))
        }
        Set-RowAlert $code 'price'
        Set-Cooldown $lk
        Save-AlertState
      }
    }
    # 到价提醒：触发一次后需回落到阈值以内才重新生效
    if($cfgItem -and $al.price){
      $hi = [double]$cfgItem.alertHigh
      $lo = [double]$cfgItem.alertLow
      if($hi -gt 0){
        $k = $code + ':hi'
        if($price -ge $hi){
          if(-not $script:priceTriggered.ContainsKey($k) -and -not (Test-Cooldown $k $cdPrice)){
            Push-Alert 'price' $name ("触及到价上限 {0}`n现价 {1}（{2}）" -f $hi.ToString('0.00'), (Format-Price $price $code), (Format-Pct $pct))
            Set-RowAlert $code 'price'
            $script:priceTriggered[$k] = $true
            Set-Cooldown $k
            Save-AlertState
          }
        } elseif($price -le ($hi * 0.995)){
          if($script:priceTriggered.ContainsKey($k)){
            $script:priceTriggered.Remove($k)
            Save-AlertState
          }
        }
      }
      if($lo -gt 0){
        $k = $code + ':lo'
        if($price -le $lo){
          if(-not $script:priceTriggered.ContainsKey($k) -and -not (Test-Cooldown $k $cdPrice)){
            Push-Alert 'price' $name ("触及到价下限 {0}`n现价 {1}（{2}）" -f $lo.ToString('0.00'), (Format-Price $price $code), (Format-Pct $pct))
            Set-RowAlert $code 'price'
            $script:priceTriggered[$k] = $true
            Set-Cooldown $k
            Save-AlertState
          }
        } elseif($price -ge ($lo * 1.005)){
          if($script:priceTriggered.ContainsKey($k)){
            $script:priceTriggered.Remove($k)
            Save-AlertState
          }
        }
      }
    }
    # 涨跌停（ETF 不算）
    $isEtf = $false
    if($code -match '^(5\d{5}|1[5-8]\d{4})$'){ $isEtf = $true }
    if($al.limit -and -not $isEtf){
      $lim = 10.0
      if($code -match '^(30|68)'){ $lim = 20.0 }
      elseif($code -match '^(4|8|92)'){ $lim = 30.0 }
      if($pct -ge ($lim - 0.15) -and -not (Test-Cooldown ($code + ':zt') $cdLimit)){
        Push-Alert 'zt' $name ("封板 {0} · 现价 {1}" -f (Format-Pct $pct), (Format-Price $price $code))
        Set-RowAlert $code 'zt'
        Set-Cooldown ($code + ':zt')
        Save-AlertState
      } elseif($pct -le -($lim - 0.15) -and -not (Test-Cooldown ($code + ':dt') $cdLimit)){
        Push-Alert 'dt' $name ("跌停 {0} · 现价 {1}" -f (Format-Pct $pct), (Format-Price $price $code))
        Set-RowAlert $code 'dt'
        Set-Cooldown ($code + ':dt')
        Save-AlertState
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
          if($diff -ge $th -and -not (Test-Cooldown ($code + ':squ') $cdSwing)){
            Push-Alert 'squ' $name ("3 分钟急拉 +{0}% · 现价 {1}（{2}）" -f $diff.ToString('0.0'), (Format-Price $price $code), (Format-Pct $pct))
            Set-RowAlert $code 'squ'
            Set-Cooldown ($code + ':squ')
            Save-AlertState
          } elseif($diff -le -$th -and -not (Test-Cooldown ($code + ':dmp') $cdSwing)){
            Push-Alert 'dmp' $name ("3 分钟急跌 {0}% · 现价 {1}（{2}）" -f $diff.ToString('0.0'), (Format-Price $price $code), (Format-Pct $pct))
            Set-RowAlert $code 'dmp'
            Set-Cooldown ($code + ':dmp')
            Save-AlertState
          }
        }
      }
    }
  }
  # 大盘情绪
  $anyFresh = ($freshCount -gt 0)
  if(-not $anyFresh){
    foreach($i in @($data.indexes)){
      if($i -and (Test-QuoteTimeToday ([string]$i.time))){ $anyFresh = $true; break }
    }
  }
  $b = $data.breadth
  if($b -and $al.breadth -and $anyFresh){
    $tot = [double]$b.up + [double]$b.flat + [double]$b.down
    if($tot -gt 0 -and -not (Test-Cooldown 'sent' $cdBreadth)){
      $ratio = [double]$b.up / $tot
      if($ratio -ge $bUpRatio){
        Push-Alert 'breadthUp' '两市' ("上涨 {0} 家 · 上涨占比 {1}%" -f $b.up, [Math]::Round($ratio * 100))
        Set-MarketAlert 'breadthUp'
        Set-Cooldown 'sent'
        Save-AlertState
      } elseif($ratio -le $bDownRatio){
        Push-Alert 'breadthDown' '两市' ("下跌 {0} 家 · 上涨占比 {1}%" -f $b.down, [Math]::Round($ratio * 100))
        Set-MarketAlert 'breadthDown'
        Set-Cooldown 'sent'
        Save-AlertState
      }
    }
  }
}

function Test-IsSleeping {
  return (-not (Test-IsTradingTime))
}

function Test-QuoteTimeToday([string]$tm){
  $s = ($tm + '').Trim()
  if($s.Length -lt 8){ return $true }
  return ($s.Substring(0, 8) -eq (Get-Date).ToString('yyyyMMdd'))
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
  $b = $data.breadth
  if($b){
    $bt = "两市 涨 {0} · 跌 {1}" -f $b.up, $b.down
    if($data.limits -and $null -ne $data.limits.zt){ $bt += (" · 涨停 {0}" -f $data.limits.zt) }
    if($data.limits -and $null -ne $data.limits.dt){ $bt += (" · 跌停 {0}" -f $data.limits.dt) }
    if($null -ne $data.amount -and [double]$data.amount -gt 0){ $bt += (' · 成交 ' + (Format-Yi ([double]$data.amount))) }
    $lines += $bt
  }
  $st = Get-PortfolioStats $data
  if($st){
    $ht = '持仓 市值 ' + (Format-MoneyShort $st.mv)
    if($st.dayOk){ $ht += ' · 当日 ' + (Format-Money $st.day) }
    if($st.pnlOk){ $ht += ' · 浮动 ' + (Format-Money $st.pnl) }
    $lines += $ht
  }
  if($lines.Count -eq 0){ $lines += '暂无行情数据' }
  Show-Bubble ($lines -join "`n") 7 -Calm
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
  Ensure-SubProcesses
  # 设置文件变更（登录/导入由桥接写入）
  try {
    if(Test-Path $script:settingsPath){
      $sfi = Get-Item $script:settingsPath -ErrorAction Stop
      if($sfi.LastWriteTimeUtc -ne $script:settingsMtime){
        $script:settingsMtime = $sfi.LastWriteTimeUtc
        $script:cfg = Read-SettingsFile $script:settingsPath
        Update-MenuLabels
        Apply-WindowAppearance
        Update-TrayMenu
      }
    }
  } catch {}
  # 账户文件（桥接导入或平台回写）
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
  # 5) 提醒高亮到期（自选行 / 大盘卡）
  Update-AlertHighlights $now
  # 6) 数据时间 / 延迟提示
  $tEl = $script:els['DataTime']
  if($tEl -and $script:lastData){
    try {
      $at = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$script:lastData.at).LocalDateTime
      $age = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - [long]$script:lastData.at
      $dot = $script:els['DataDot']
      if($age -gt 20000){
        Set-Text $tEl ("数据延迟 " + [Math]::Floor($age / 1000) + "s")
        $tEl.Foreground = $script:warnBrush
        if($dot){ $dot.Fill = $script:warnBrush }
      } else {
        Set-Text $tEl ("更新 " + $at.ToString('HH:mm:ss'))
        $tEl.Foreground = $script:mutedBrush
        if($dot){ $dot.Fill = $script:mutedBrush }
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
  if($script:els['PlatformSwitch']){ $script:els['PlatformSwitch'].Visibility = $vis }
}
function Clamp-WindowToScreen {
  try {
    if(-not $script:win){ return }
    $sc = 1.0
    try { $sc = [Math]::Max(0.8, [Math]::Min(1.3, [double]$script:cfg.scale)) } catch {}
    $w = [double]$script:win.ActualWidth
    if($w -le 0){ $w = 316.0 * $sc }
    $h = [double]$script:win.ActualHeight
    if($h -le 0){ $h = 260.0 * $sc }
    $left = [double]$script:win.Left
    $top = [double]$script:win.Top
    $screens = @()
    try {
      if(-not ('System.Windows.Forms.Screen' -as [type])){ Add-Type -AssemblyName System.Windows.Forms }
      $screens = @([System.Windows.Forms.Screen]::AllScreens)
    } catch { $screens = @() }
    $src = $null
    try { $src = [System.Windows.PresentationSource]::FromVisual($script:win) } catch {}
    if($screens.Count -gt 0 -and $src -and $src.CompositionTarget){
      try {
        $toDev = $src.CompositionTarget.TransformToDevice
        $fromDev = $src.CompositionTarget.TransformFromDevice
        $p1 = $toDev.Transform((New-Object System.Windows.Point($left, $top)))
        $p2 = $toDev.Transform((New-Object System.Windows.Point(($left + $w), ($top + $h))))
        $pl = [double]$p1.X; $pt = [double]$p1.Y
        $pw = [Math]::Max(1.0, [double]($p2.X - $p1.X))
        $ph = [Math]::Max(1.0, [double]($p2.Y - $p1.Y))
        $pr = $pl + $pw; $pb = $pt + $ph
        # 按与各显示器实际工作区的重叠面积选择目标屏，避免落在多屏拼合出的空白区域
        $best = $null; $bestScore = -1.0; $bestDist = [double]::MaxValue
        foreach($s in $screens){
          $b = $s.Bounds
          $ix = [Math]::Max(0.0, [Math]::Min($pr, [double]$b.Right) - [Math]::Max($pl, [double]$b.Left))
          $iy = [Math]::Max(0.0, [Math]::Min($pb, [double]$b.Bottom) - [Math]::Max($pt, [double]$b.Top))
          $area = $ix * $iy
          $cx = ($pl + $pr) / 2.0; $cy = ($pt + $pb) / 2.0
          $sx = ([double]$b.Left + [double]$b.Right) / 2.0; $sy = ([double]$b.Top + [double]$b.Bottom) / 2.0
          $dist = [Math]::Pow($cx - $sx, 2) + [Math]::Pow($cy - $sy, 2)
          if($area -gt $bestScore -or ($area -eq $bestScore -and $dist -lt $bestDist)){
            $bestScore = $area; $bestDist = $dist; $best = $s
          }
        }
        if($best){
          $wa = $best.WorkingArea
          $nl = $pl; $nt = $pt
          if($pw -le $wa.Width){
            if($nl -lt $wa.Left){ $nl = [double]$wa.Left }
            if($nl + $pw -gt $wa.Right){ $nl = [double]$wa.Right - $pw }
          } else { $nl = [double]$wa.Left }
          if($ph -le $wa.Height){
            if($nt -lt $wa.Top){ $nt = [double]$wa.Top }
            if($nt + $ph -gt $wa.Bottom){ $nt = [double]$wa.Bottom - $ph }
          } else { $nt = [double]$wa.Top }
          $d = $fromDev.Transform((New-Object System.Windows.Point($nl, $nt)))
          $script:win.Left = $d.X
          $script:win.Top = $d.Y
          return
        }
      } catch {}
    }
    # 兜底：按主屏工作区（DIP）校正
    $wa2 = [System.Windows.SystemParameters]::WorkArea
    if($w -le $wa2.Width){
      if($left -lt $wa2.Left){ $left = $wa2.Left }
      if($left + $w -gt $wa2.Right){ $left = $wa2.Right - $w }
    } else { $left = $wa2.Left }
    if($h -le $wa2.Height){
      if($top -lt $wa2.Top){ $top = $wa2.Top }
      if($top + $h -gt $wa2.Bottom){ $top = $wa2.Bottom - $h }
    } else { $top = $wa2.Top }
    $script:win.Left = $left
    $script:win.Top = $top
  } catch {}
}
function Load-State {
  try {
    if(Test-Path $script:statePath){
      $st = ConvertFrom-Json ([IO.File]::ReadAllText($script:statePath, [System.Text.Encoding]::UTF8))
      if($null -ne $st.left -and $null -ne $st.top){
        $script:win.Left = [double]$st.left
        $script:win.Top = [double]$st.top
        $script:placed = $true
        Clamp-WindowToScreen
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
    elseif($script:historyOpen -and $script:historyWin){ $target = $script:historyWin }
    elseif($script:loginOpen -and $script:loginWin){ $target = $script:loginWin }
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
    $script:hotkeyFailures = @{}
    if($script:hwnd -eq [IntPtr]::Zero){ return }
    foreach($id in @(1, 2, 3, 4, 5)){
      $action = $script:hotkeyMap[$id]
      $txt = [string]$script:cfg.hotkeys[$action]
      $spec = ConvertTo-HotkeySpec $txt
      if(-not $spec.ok){
        $script:hotkeyFailures[$action] = ('格式无效（' + $spec.error + '）')
        Write-PetLog ('hotkey invalid: {0} = {1} ({2})' -f $action, $txt, $spec.error)
        continue
      }
      try {
        $ok = [HotkeyNative]::RegisterHotKey($script:hwnd, [int]$id, [uint32]($spec.mods -bor 0x4000), [uint32]$spec.vk)
        if($ok){
          $script:hotkeyRegistered[$id] = $spec.label
          Write-PetLog ('hotkey ok: {0} = {1}' -f $action, $spec.label)
        } else {
          $script:hotkeyFailures[$action] = ($spec.label + ' 被占用')
          Write-PetLog ('hotkey failed: {0} = {1} (winerr {2})' -f $action, $spec.label, [System.Runtime.InteropServices.Marshal]::GetLastWin32Error())
        }
      } catch {
        $script:hotkeyFailures[$action] = ($spec.label + ' 注册失败')
        Write-PetLog ('hotkey error: {0} {1}' -f $action, $_.Exception.Message)
      }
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
    'togglePanel' { Set-Collapsed (-not $script:collapsed); Save-State; Update-TrayMenu; Write-PetLog 'hotkey: togglePanel' }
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
    $m = $script:win.FindName('MenuItemLogout')
    if($m){
      if($script:cfg.loginUser){ $m.Visibility = [System.Windows.Visibility]::Visible }
      else { $m.Visibility = [System.Windows.Visibility]::Collapsed }
    }
    Update-TrayMenu
  } catch {}
}

function Show-PetWindow {
  try {
    $script:hidden = $false
    $script:offHourHidden = $false
    if($script:cfg.autoHide -and -not (Test-IsTradingTime)){ $script:offHourOverride = $true }
    $script:win.Show()
    Clamp-WindowToScreen
    $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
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
    if($script:debugKeepVisible){ return }
    if(-not $script:cfg.autoHide){
      if($script:offHourHidden){
        $script:offHourHidden = $false
        if(-not $script:hidden){
          $script:win.Show()
          Clamp-WindowToScreen
          $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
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
          try {
            $script:win.Show()
            Clamp-WindowToScreen
            $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
            $script:win.Topmost = $true
          } catch {}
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

function New-TrayIcon([bool]$badge){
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
  if($badge){
    $wbg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $rbg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 226, 59, 46))
    $g.FillEllipse($wbg, 17, 0, 15, 15)
    $g.FillEllipse($rbg, 20, 3, 9, 9)
    $wbg.Dispose(); $rbg.Dispose()
  }
  $b1.Dispose(); $b2.Dispose(); $b3.Dispose(); $g.Dispose()
  $hicon = $bmp.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hicon)
  return @{ bmp = $bmp; icon = $icon }
}

function Initialize-Tray {
  try {
    $normal = New-TrayIcon $false
    $alert = New-TrayIcon $true
    $script:trayIcon = $normal.icon
    $script:trayBmp = $normal.bmp
    $script:trayIconAlert = $alert.icon
    $script:trayBmpAlert = $alert.bmp
    $script:tray = New-Object System.Windows.Forms.NotifyIcon
    $script:tray.Icon = $script:trayIcon
    $script:tray.Text = '盯盘桌宠'
    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $mi1 = New-Object System.Windows.Forms.ToolStripMenuItem('显示 / 隐藏桌宠')
    $mi1.Add_Click({ Toggle-PetVisibility })
    [void]$menu.Items.Add($mi1)
    $script:trayMenuCollapse = New-Object System.Windows.Forms.ToolStripMenuItem('收起 / 展开行情')
    $script:trayMenuCollapse.Add_Click({ Set-Collapsed (-not $script:collapsed); Save-State; Update-TrayMenu })
    [void]$menu.Items.Add($script:trayMenuCollapse)
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
    $mi2 = New-Object System.Windows.Forms.ToolStripMenuItem('设置…')
    $mi2.Add_Click({ Open-Settings })
    [void]$menu.Items.Add($mi2)
    $miHistory = New-Object System.Windows.Forms.ToolStripMenuItem('提醒记录…')
    $miHistory.Add_Click({ Open-AlertHistory })
    [void]$menu.Items.Add($miHistory)
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
    $script:trayMenuAccount = New-Object System.Windows.Forms.ToolStripMenuItem('当前账户：未登录')
    $script:trayMenuAccount.Enabled = $false
    [void]$menu.Items.Add($script:trayMenuAccount)
    $miLogin = New-Object System.Windows.Forms.ToolStripMenuItem('账户登录 / 切换…')
    $miLogin.Add_Click({ Open-Login })
    [void]$menu.Items.Add($miLogin)
    $script:trayMenuLogout = New-Object System.Windows.Forms.ToolStripMenuItem('退出登录')
    $script:trayMenuLogout.Add_Click({ Invoke-PetLogout; Update-TrayMenu })
    $script:trayMenuLogout.Visible = $false
    [void]$menu.Items.Add($script:trayMenuLogout)
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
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
    $script:tray.Add_BalloonTipClicked({ Show-PetWindow })
    $script:tray.Visible = $true
    Update-TrayMenu
    Update-TrayTooltip
  } catch { Write-PetLog ('tray init error: ' + $_.Exception.Message) }
}

function Update-TrayMenu {
  try {
    $user = ([string]$script:acct.user).Trim()
    $label = '当前账户：未登录'
    if($user){ $label = '当前账户：' + $user }
    if($script:trayMenuAccount){ $script:trayMenuAccount.Text = $label }
    if($script:trayMenuLogout){
      if([bool]([string]$script:cfg.loginUser)){ $script:trayMenuLogout.Visible = $true }
      else { $script:trayMenuLogout.Visible = $false }
    }
    if($script:trayMenuCollapse){
      if($script:collapsed){ $script:trayMenuCollapse.Text = '展开行情' }
      else { $script:trayMenuCollapse.Text = '收起行情' }
    }
  } catch {}
}

function Stop-Tray {
  try { if($script:tray){ $script:tray.Visible = $false; $script:tray.Dispose(); $script:tray = $null } } catch {}
  try { if($script:trayIcon){ $script:trayIcon.Dispose(); $script:trayIcon = $null } } catch {}
  try { if($script:trayIconAlert){ $script:trayIconAlert.Dispose(); $script:trayIconAlert = $null } } catch {}
  $script:trayBmp = $null
  $script:trayBmpAlert = $null
}

function Get-BridgeStatus {
  try {
    if(-not $script:bridge -or $script:bridge.HasExited){ return '异常' }
    $c = New-Object System.Net.Sockets.TcpClient
    $iar = $c.BeginConnect('127.0.0.1', $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(200)
    if($ok -and $c.Connected){
      try { $c.EndConnect($iar) } catch {}
      $c.Close()
      return '正常'
    }
    try { $c.Close() } catch {}
    return '启动中'
  } catch { return '异常' }
}

function Apply-WindowAppearance {
  try {
    if(-not $script:win){ return }
    $op = [double]$script:cfg.opacity
    if($op -lt 0.4){ $op = 0.4 } elseif($op -gt 1.0){ $op = 1.0 }
    $script:win.Opacity = $op
    $sc = [double]$script:cfg.scale
    if($sc -lt 0.8){ $sc = 0.8 } elseif($sc -gt 1.3){ $sc = 1.3 }
    $root = $script:win.Content
    if($root){
      if([Math]::Abs($sc - 1.0) -lt 0.001){
        $root.LayoutTransform = [System.Windows.Media.Transform]::Identity
      } else {
        $root.LayoutTransform = New-Object System.Windows.Media.ScaleTransform($sc, $sc)
      }
    }
    $script:win.Width = 316 * $sc
    try { $script:win.UpdateLayout() } catch {}
    Clamp-WindowToScreen
    $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
  } catch {}
}

# 开机自动启动（HKCU Run）
$script:autoStartKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$script:autoStartName = 'DingPaiTaiPet'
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
              <ColumnDefinition Width="56"/>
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
                     Text="填了数量和成本才显示盈亏；到价为 0 表示不跟踪。平台「我的价位」会同步到这里的平台价位行，并按到价提醒触发。桌宠是账户主体：打开平台会自动载入这里的自选 / 持仓，平台里的修改也会同步回来；已登录账户的账户名不可在这里修改。"/>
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
              <CheckBox x:Name="SetAlertSound" Content="提醒时播放提示音" Margin="0,4"/>
            </StackPanel>
          </Border>
          <StackPanel Orientation="Horizontal" Margin="0,12,0,0">
            <TextBlock Text="急拉急跌阈值（百分点）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
            <TextBox x:Name="SetAlertPct" Width="64"/>
            <TextBlock Text="默认 2.0；填 0 关闭急拉急跌提醒" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="8,0,0,0"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal" Margin="0,10,0,0">
            <TextBlock Text="普涨阈值（上涨占比 %）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,8,0"/>
            <TextBox x:Name="SetBreadthUp" Width="52"/>
            <TextBlock Text="普跌阈值（上涨占比 %）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="18,0,8,0"/>
            <TextBox x:Name="SetBreadthDown" Width="52"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal" Margin="0,10,0,0">
            <TextBlock Text="提醒冷却（分钟）" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,6,0"/>
            <TextBlock Text="到价" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="0,0,4,0"/>
            <TextBox x:Name="SetCdPrice" Width="40"/>
            <TextBlock Text="涨跌停" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="10,0,4,0"/>
            <TextBox x:Name="SetCdLimit" Width="40"/>
            <TextBlock Text="急拉急跌" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="10,0,4,0"/>
            <TextBox x:Name="SetCdSwing" Width="40"/>
            <TextBlock Text="普涨普跌" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11" Margin="10,0,4,0"/>
            <TextBox x:Name="SetCdBreath" Width="40"/>
          </StackPanel>
          <TextBlock Margin="0,12,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="非交易时段不提醒；节假日或行情时间不是今天时不触发。到价触发一次后，价格回落（低于上限 0.5% / 高于下限 0.5%）才会再次提醒。"/>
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
          <StackPanel Orientation="Horizontal" Margin="0,10,0,0">
            <TextBlock Text="不透明度" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="0,0,6,0"/>
            <TextBox x:Name="SetOpacity" Width="52"/>
            <TextBlock Text="整体缩放" VerticalAlignment="Center" Foreground="#475569" FontSize="12" Margin="16,0,6,0"/>
            <TextBox x:Name="SetScale" Width="52"/>
            <CheckBox x:Name="SetLockPos" Content="锁定位置" Margin="16,0,0,0" ToolTip="开启后不能拖动桌宠，仍可点击说话"/>
          </StackPanel>
          <TextBlock x:Name="SetHotkeyHint" Margin="0,8,0,0" Foreground="#94A3B8" FontSize="11" TextWrapping="Wrap"/>
          <StackPanel Orientation="Horizontal" Margin="0,12,0,0">
            <Button x:Name="SetOpenDir" Content="打开数据目录" Margin="0"/>
            <Button x:Name="SetResetDefault" Content="恢复默认配置"/>
          </StackPanel>
          <TextBlock x:Name="SetDataPath" Margin="0,10,0,0" Foreground="#94A3B8" FontSize="11" TextTrimming="CharacterEllipsis"/>
          <TextBlock Margin="0,8,0,0" TextWrapping="Wrap" Foreground="#94A3B8" FontSize="11"
                     Text="快捷键格式：Ctrl / Alt / Shift / Win + 按键（至少一个修饰键），被其他软件占用时换一个组合。不透明度 0.4 ~ 1，缩放 0.8 ~ 1.3。"/>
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

function Move-SettingsWatchRow($obj, [int]$dir){
  try {
    $rows = @($script:setRows)
    $idx = [Array]::IndexOf($rows, $obj)
    if($idx -lt 0){ return }
    $ni = $idx + $dir
    if($ni -lt 0 -or $ni -ge $rows.Count){ return }
    $panel = Get-SetEl 'SetWatchRows'
    if(-not $panel -or -not $obj.Parent){ return }
    $tmp = $rows[$idx]; $rows[$idx] = $rows[$ni]; $rows[$ni] = $tmp
    $script:setRows = $rows
    [void]$panel.Children.Remove($obj.Parent)
    $panel.Children.Insert($ni, $obj.Parent)
  } catch {}
}

function Add-SettingsWatchRow([string]$code, [string]$name, [string]$qty, [string]$cost, [string]$hi, [string]$lo, [array]$levels = @()){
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
  $c5.Width = New-Object System.Windows.GridLength(56)
  [void]$row.ColumnDefinitions.Add($c5)
  $c6 = New-Object System.Windows.Controls.ColumnDefinition
  $c6.Width = New-Object System.Windows.GridLength(46)
  [void]$row.ColumnDefinitions.Add($c6)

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
  $tbLevels = New-Object System.Windows.Controls.TextBlock
  $tbLevels.FontSize = 8.5
  $tbLevels.Foreground = New-Brush '#B45309'
  $tbLevels.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
  $tbLevels.Margin = New-Object System.Windows.Thickness(0,1,0,0)
  $tbLevels.Visibility = 'Collapsed'
  $lvls = @($levels)
  $lvParts = @()
  foreach($lv in $lvls){
    if($lv){ $lvParts += ($lv.p.ToString('0.###') + '（' + [string]$lv.t + '）') }
  }
  if($lvParts.Count -gt 0){
    $tbLevels.Text = ('平台价位：' + ($lvParts -join ' · '))
    $tbLevels.ToolTip = ("来自平台「我的价位」，同步为桌宠到价提醒：`n" + ($lvParts -join "`n"))
    $tbLevels.Visibility = 'Visible'
  }
  [void]$sp.Children.Add($tbName)
  [void]$sp.Children.Add($tbCode)
  [void]$sp.Children.Add($tbLevels)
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

  $movePanel = New-Object System.Windows.Controls.StackPanel
  $movePanel.Orientation = [System.Windows.Controls.Orientation]::Horizontal
  $movePanel.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $movePanel.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
  $up = New-Object System.Windows.Controls.Button
  $up.Content = '↑'
  $up.ToolTip = '上移'
  $up.Width = 24
  $up.Height = 24
  $up.Padding = New-Object System.Windows.Thickness(0)
  $up.FontSize = 11
  $up.Margin = New-Object System.Windows.Thickness(1,2,1,2)
  $up.Background = $script:flatBg
  $up.Foreground = $script:flatBrush
  $up.BorderThickness = New-Object System.Windows.Thickness(0)
  $up.Cursor = [System.Windows.Input.Cursors]::Hand
  [void]$movePanel.Children.Add($up)
  $down = New-Object System.Windows.Controls.Button
  $down.Content = '↓'
  $down.ToolTip = '下移'
  $down.Width = 24
  $down.Height = 24
  $down.Padding = New-Object System.Windows.Thickness(0)
  $down.FontSize = 11
  $down.Margin = New-Object System.Windows.Thickness(1,2,1,2)
  $down.Background = $script:flatBg
  $down.Foreground = $script:flatBrush
  $down.BorderThickness = New-Object System.Windows.Thickness(0)
  $down.Cursor = [System.Windows.Input.Cursors]::Hand
  [void]$movePanel.Children.Add($down)
  [System.Windows.Controls.Grid]::SetColumn($movePanel, 5)
  [void]$row.Children.Add($movePanel)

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
  [System.Windows.Controls.Grid]::SetColumn($del, 6)
  [void]$row.Children.Add($del)

  $obj = @{ code = $code; name = $name; Qty = $tbQty; Cost = $tbCost; Hi = $tbHi; Lo = $tbLo; Parent = $row; NameEl = $tbName; AlertLevels = $lvls }
  $up.Tag = $obj
  $down.Tag = $obj
  $del.Tag = $obj
  $up.Add_Click({ param($s, $e); try { Move-SettingsWatchRow $s.Tag -1 } catch {} })
  $down.Add_Click({ param($s, $e); try { Move-SettingsWatchRow $s.Tag 1 } catch {} })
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

function Cancel-AddStockQuery {
  try { if($script:addStockTimer){ $script:addStockTimer.Stop(); $script:addStockTimer = $null } } catch {}
  try {
    if($script:addStockClient){
      try { $script:addStockClient.CancelAsync() } catch {}
      $script:addStockClient.Dispose()
      $script:addStockClient = $null
    }
  } catch {}
  $script:addStockResult = $null
  $script:addStockTask = $null
  $script:addStockRow = $null
  $script:addStockCode = ''
  $script:addStockDeadline = [DateTime]::MinValue
}

function Complete-AddStockQuery([string]$fallbackHint){
  try {
    if($script:addStockTimer){ $script:addStockTimer.Stop(); $script:addStockTimer = $null }
    if($script:addStockClient){
      try { $script:addStockClient.Dispose() } catch {}
      $script:addStockClient = $null
    }
    $res = $script:addStockResult
    $script:addStockResult = $null
    $script:addStockTask = $null
    $row = $script:addStockRow
    $code = [string]$script:addStockCode
    $script:addStockRow = $null
    $script:addStockCode = ''
    $script:addStockDeadline = [DateTime]::MinValue
    $hint = Get-SetEl 'SetAddHint'
    $nm = ''
    if($res -and $res.ok -and $res.text){
      $m = [regex]::Match([string]$res.text, 'v_[a-z]{2}\d{6}="([^"]*)"')
      if($m.Success){
        $a = $m.Groups[1].Value.Split('~')
        if($a.Length -gt 2 -and $a[1]){ $nm = [string]$a[1] }
      }
    }
    if($row){
      if($nm){ $row.name = $nm; if($row.NameEl){ Set-Text $row.NameEl $nm } }
      elseif($code){ $row.name = $code }
    }
    if($hint){
      if($nm){ $hint.Text = ('已添加 ' + $nm) }
      elseif($code){ $hint.Text = ('已添加 ' + $code + '（未取到名称）') }
      elseif($fallbackHint){ $hint.Text = $fallbackHint }
    }
    if($code){
      $shown = $code
      if($nm){ $shown = $nm }
      Write-PetLog ('stock add: ' + $code + ' -> ' + $shown)
    }
  } catch {}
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
    if($script:addStockClient -or $script:addStockTimer){ Complete-AddStockQuery '' }
    Add-SettingsWatchRow $c $c '' '' '0' '0'
    $row = $null
    if($script:setRows.Count -gt 0){ $row = $script:setRows[$script:setRows.Count - 1] }
    if($hint){ $hint.Text = ('已添加 ' + $c + '，正在获取名称…') }
    if($tb){ $tb.Text = '' }
    try {
      $wc = New-Object System.Net.WebClient
      $wc.Headers.Add('User-Agent', 'Mozilla/5.0')
      $wc.Headers.Add('Referer', 'https://gu.qq.com/')
      $script:addStockClient = $wc
      $script:addStockTask = $wc.DownloadDataTaskAsync((New-Object Uri ('https://qt.gtimg.cn/q=' + (ConvertTo-TxCode $c))))
      $script:addStockRow = $row
      $script:addStockCode = $c
      $script:addStockResult = $null
      $script:addStockDeadline = (Get-Date).AddSeconds(4)
      $timer = New-Object System.Windows.Threading.DispatcherTimer
      $timer.Interval = [TimeSpan]::FromMilliseconds(120)
      $timer.Add_Tick({
        try {
          $task = $script:addStockTask
          if($task -and $task.IsCompleted){
            $text = ''
            if(-not $task.IsFaulted -and -not $task.IsCanceled){
              try {
                $bytes = $task.Result
                if($bytes){ $text = [System.Text.Encoding]::GetEncoding('gbk').GetString($bytes) }
              } catch {}
            }
            if($text){ $script:addStockResult = @{ ok = $true; text = $text } }
            else { $script:addStockResult = @{ ok = $false } }
            Complete-AddStockQuery ''
          } elseif($task -and (Get-Date) -ge $script:addStockDeadline){
            Complete-AddStockQuery ''
          }
        } catch { Complete-AddStockQuery '' }
      })
      $script:addStockTimer = $timer
      $timer.Start()
    } catch {
      Complete-AddStockQuery ('已添加 ' + $c)
    }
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
  $bs = Get-BridgeStatus
  $syncLine += (' · 平台桥接' + $bs)
  if($e['SetSyncLine']){ $e['SetSyncLine'].Text = $syncLine }
  $loggedIn = [bool]([string]$cfg.loginUser)
  if($e['SetAccountUser']){
    $e['SetAccountUser'].Text = $user
    $e['SetAccountUser'].IsReadOnly = $loggedIn
    if($loggedIn){
      $e['SetAccountUser'].Background = New-Brush '#F1F5F9'
      $e['SetAccountUser'].ToolTip = '已登录账户的账户名不可在这里修改'
    } else {
      $e['SetAccountUser'].Background = [System.Windows.Media.Brushes]::White
      $e['SetAccountUser'].ToolTip = $null
    }
  }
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
      Add-SettingsWatchRow ([string]$w.code) ([string]$w.name) $qtyTxt $costTxt $hiTxt $loTxt @($w.alertLevels)
    }
  }
  if($e['SetAlertPrice']){ $e['SetAlertPrice'].IsChecked = [bool]$cfg.alerts.price }
  if($e['SetAlertLimit']){ $e['SetAlertLimit'].IsChecked = [bool]$cfg.alerts.limit }
  if($e['SetAlertSwing']){ $e['SetAlertSwing'].IsChecked = [bool]$cfg.alerts.swing }
  if($e['SetAlertBreadth']){ $e['SetAlertBreadth'].IsChecked = [bool]$cfg.alerts.breadth }
  if($e['SetAlertSound']){ $e['SetAlertSound'].IsChecked = [bool]$cfg.sound }
  if($e['SetAlertPct']){ $e['SetAlertPct'].Text = ([double]$cfg.alertPercent).ToString('0.##') }
  if($e['SetBreadthUp']){ $e['SetBreadthUp'].Text = [string]$cfg.breadthUp }
  if($e['SetBreadthDown']){ $e['SetBreadthDown'].Text = [string]$cfg.breadthDown }
  if($e['SetCdPrice']){ $e['SetCdPrice'].Text = [string]$cfg.cooldownPrice }
  if($e['SetCdLimit']){ $e['SetCdLimit'].Text = [string]$cfg.cooldownLimit }
  if($e['SetCdSwing']){ $e['SetCdSwing'].Text = [string]$cfg.cooldownSwing }
  if($e['SetCdBreath']){ $e['SetCdBreath'].Text = [string]$cfg.cooldownBreadth }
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
  if($e['SetOpacity']){ $e['SetOpacity'].Text = ([double]$cfg.opacity).ToString('0.##') }
  if($e['SetScale']){ $e['SetScale'].Text = ([double]$cfg.scale).ToString('0.##') }
  if($e['SetLockPos']){ $e['SetLockPos'].IsChecked = [bool]$cfg.lockPos }
  if($e['SetDataPath']){ $e['SetDataPath'].Text = ('数据目录：' + $script:DataDir) }
  if($e['SetHotkeyHint']){
    $okCount = @($script:hotkeyRegistered.Keys).Count
    $hintTxt = '已生效 ' + $okCount + ' / 5'
    if($script:hotkeyFailures.Count -gt 0){
      $fails = @()
      foreach($k in @('togglePet','togglePanel','refresh','settings','openApp')){
        if($script:hotkeyFailures.ContainsKey($k)){
          $fails += ([string]$script:hotkeyActionNames[$k] + '：' + [string]$script:hotkeyFailures[$k])
        }
      }
      if($fails.Count -gt 0){ $hintTxt += '；未生效：' + ($fails -join '，') }
    }
    $e['SetHotkeyHint'].Text = $hintTxt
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
    Update-MenuLabels
    Apply-WindowAppearance
    Update-TrayMenu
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
    $breadthUp = 0
    if(-not [int]::TryParse((([string]$e['SetBreadthUp'].Text) + '').Trim(), [ref]$breadthUp) -or $breadthUp -lt 50 -or $breadthUp -gt 95){
      Show-SetMsg '普涨阈值请填 50 ~ 95 的整数' -Err; return
    }
    $breadthDown = 0
    if(-not [int]::TryParse((([string]$e['SetBreadthDown'].Text) + '').Trim(), [ref]$breadthDown) -or $breadthDown -lt 5 -or $breadthDown -gt 50){
      Show-SetMsg '普跌阈值请填 5 ~ 50 的整数' -Err; return
    }
    if($breadthDown -ge $breadthUp){ Show-SetMsg '普跌阈值需低于普涨阈值' -Err; return }
    $cdPrice = 0; $cdLimit = 0; $cdSwing = 0; $cdBreadth = 0
    if(-not [int]::TryParse((([string]$e['SetCdPrice'].Text) + '').Trim(), [ref]$cdPrice) -or $cdPrice -lt 1 -or $cdPrice -gt 240){
      Show-SetMsg '到价提醒冷却请填 1 ~ 240 的整数（分钟）' -Err; return
    }
    if(-not [int]::TryParse((([string]$e['SetCdLimit'].Text) + '').Trim(), [ref]$cdLimit) -or $cdLimit -lt 1 -or $cdLimit -gt 240){
      Show-SetMsg '涨跌停提醒冷却请填 1 ~ 240 的整数（分钟）' -Err; return
    }
    if(-not [int]::TryParse((([string]$e['SetCdSwing'].Text) + '').Trim(), [ref]$cdSwing) -or $cdSwing -lt 1 -or $cdSwing -gt 240){
      Show-SetMsg '急拉急跌提醒冷却请填 1 ~ 240 的整数（分钟）' -Err; return
    }
    if(-not [int]::TryParse((([string]$e['SetCdBreath'].Text) + '').Trim(), [ref]$cdBreadth) -or $cdBreadth -lt 1 -or $cdBreadth -gt 240){
      Show-SetMsg '普涨普跌提醒冷却请填 1 ~ 240 的整数（分钟）' -Err; return
    }
    $opacity = 1.0
    $opTxt = (([string]$e['SetOpacity'].Text) + '').Trim()
    if(-not [double]::TryParse($opTxt, [ref]$opacity) -or $opacity -lt 0.4 -or $opacity -gt 1.0){
      Show-SetMsg '不透明度请填 0.4 ~ 1 的数字' -Err; return
    }
    $scale = 1.0
    $scTxt = (([string]$e['SetScale'].Text) + '').Trim()
    if(-not [double]::TryParse($scTxt, [ref]$scale) -or $scale -lt 0.8 -or $scale -gt 1.3){
      Show-SetMsg '整体缩放请填 0.8 ~ 1.3 的数字' -Err; return
    }
    $loggedIn = [bool]([string]$script:cfg.loginUser)
    $user = (([string]$e['SetAccountUser'].Text) + '').Trim()
    if($loggedIn){ $user = ([string]$script:acct.user).Trim() }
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
      $wl += @{ code = $code; name = [string]$r.name; alertHigh = $hi; alertLow = $lo; alertLevels = @($r.AlertLevels) }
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
      breadthUp = $breadthUp
      breadthDown = $breadthDown
      cooldownPrice = $cdPrice
      cooldownLimit = $cdLimit
      cooldownSwing = $cdSwing
      cooldownBreadth = $cdBreadth
      sound = [bool]$e['SetAlertSound'].IsChecked
      alerts = @{
        price = [bool]$e['SetAlertPrice'].IsChecked
        limit = [bool]$e['SetAlertLimit'].IsChecked
        swing = [bool]$e['SetAlertSwing'].IsChecked
        breadth = [bool]$e['SetAlertBreadth'].IsChecked
      }
      hotkeys = $hk
      autoStart = [bool]$e['SetAutoStart'].IsChecked
      autoHide = [bool]$e['SetAutoHide'].IsChecked
      opacity = $opacity
      scale = $scale
      lockPos = [bool]$e['SetLockPos'].IsChecked
      loginUser = [string]$script:cfg.loginUser
      indexes = $idx
    }
    $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    $src = [string]$script:acct.source
    if($src -ne 'platform'){ $src = 'local' }
    $acct = @{ user = $user; source = $src; updatedAt = $now; watchlist = $wl; holdings = $hold; cash = [double]$script:acct.cash }
    if(-not (Write-SettingsFile $script:settingsPath $cfg)){ Show-SetMsg '写入 settings.json 失败，请检查数据目录权限' -Err; return }
    if(-not (Write-AccountFile $script:accountPath $acct)){ Show-SetMsg '写入 account.json 失败，请检查数据目录权限' -Err; return }
    # 仅登录账户才写入快照，避免本机改名覆盖同名账户数据
    if($loggedIn){ Save-ActiveSnapshot $acct }
    $script:cfg = Read-SettingsFile $script:settingsPath
    $script:acct = Read-AccountFile $script:accountPath
    try { $script:acctMtime = (Get-Item $script:accountPath).LastWriteTimeUtc } catch {}
    $script:acctSig = ''
    Apply-AccountData $script:acct -Silent
    Build-IndexCells
    if($script:lastData){ Apply-Data $script:lastData }
    Register-AllHotkeys
    Update-MenuLabels
    Apply-WindowAppearance
    Update-TrayMenu
    $autoOk = Set-AutoStart ([bool]$script:cfg.autoStart)
    if(-not $autoOk){ Show-SetMsg '开机自启设置失败' -Err; Write-PetLog 'autostart failed'; return }
    Update-TradingVisibility
    Write-PetLog ('settings saved: interval={0} watch={1} holdings={2}' -f $script:cfg.interval, @($wl).Count, @($hold.Keys).Count)
    if($script:hotkeyFailures.Count -gt 0){
      Populate-SettingsUI
      $fails = @()
      foreach($k in @('togglePet','togglePanel','refresh','settings','openApp')){
        if($script:hotkeyFailures.ContainsKey($k)){
          $fails += ([string]$script:hotkeyActionNames[$k] + '：' + [string]$script:hotkeyFailures[$k])
        }
      }
      Show-SetMsg ('已保存，但以下快捷键未生效：' + ($fails -join '，') + '，请更换后重新保存') -Err
      return
    }
    try { $script:setWin.Close() } catch {}
    Show-Bubble '已保存' 2 -Calm
  } catch {
    Show-SetMsg ('保存失败：' + $_.Exception.Message) -Err
    Write-PetLog ('settings save error: ' + $_.Exception.Message)
  }
}

# ==================== 账户登录 ====================
$script:loginXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="账户登录" Width="380" SizeToContent="Height"
        WindowStartupLocation="CenterScreen" Background="#F2F5FA"
        FontFamily="Microsoft YaHei UI" TextOptions.TextFormattingMode="Display"
        Topmost="True" ShowInTaskbar="True" ResizeMode="NoResize">
  <Window.Resources>
    <Style TargetType="Button">
      <Setter Property="Height" Value="30"/>
      <Setter Property="Padding" Value="12,0"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="BorderBrush" Value="#D8E0EC"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Foreground" Value="#334155"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Cursor" Value="Hand"/>
    </Style>
  </Window.Resources>
  <StackPanel>
    <Border Background="#0F1B2D" Padding="18,12">
      <StackPanel>
        <TextBlock Text="账户登录" Foreground="#FFFFFF" FontSize="15" FontWeight="Bold"/>
        <TextBlock Text="桌宠本机账户" Foreground="#9FB0C8" FontSize="10.5" Margin="0,3,0,0"/>
      </StackPanel>
    </Border>
    <Border Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8" Margin="16,14,16,0" Padding="14,12">
      <StackPanel>
        <StackPanel Orientation="Horizontal" Margin="0,0,0,10">
          <Button x:Name="LoginModeLogin" Content="登录" Width="62" Height="26" Padding="0" BorderThickness="0"/>
          <Button x:Name="LoginModeReg" Content="注册" Width="62" Height="26" Padding="0" BorderThickness="0" Margin="8,0,0,0"/>
        </StackPanel>
        <TextBlock Text="账号" Foreground="#475569" FontSize="11" Margin="0,0,0,4"/>
        <ComboBox x:Name="LoginUser" Height="30" FontSize="12" IsEditable="True"/>
        <TextBlock Text="密码" Foreground="#475569" FontSize="11" Margin="0,10,0,4"/>
        <PasswordBox x:Name="LoginPwd" Height="30" FontSize="12" Padding="6,4"/>
        <StackPanel x:Name="LoginPwd2Wrap" Visibility="Collapsed">
          <TextBlock Text="确认密码" Foreground="#475569" FontSize="11" Margin="0,10,0,4"/>
          <PasswordBox x:Name="LoginPwd2" Height="30" FontSize="12" Padding="6,4"/>
        </StackPanel>
        <TextBlock x:Name="LoginMsg" Foreground="#D97706" FontSize="11" Margin="0,8,0,0" TextWrapping="Wrap" MinHeight="16"/>
      </StackPanel>
    </Border>
    <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" Margin="16,12,16,14">
      <Button x:Name="LoginCancel" Content="取消" Width="74" IsCancel="True"/>
      <Button x:Name="LoginSubmit" Content="登录" Width="86" IsDefault="True" Background="#2563EB" Foreground="White" BorderBrush="#2563EB" FontWeight="SemiBold" Margin="8,0,0,0"/>
    </StackPanel>
  </StackPanel>
</Window>
'@

function Activate-PetUser([string]$key){
  try {
    $cfg = Read-SettingsFile $script:settingsPath
    $cfg.loginUser = $key
    [void](Write-SettingsFile $script:settingsPath $cfg)
    $script:cfg = $cfg
    $store = Read-UsersFile $script:usersPath
    $acct = Build-AccountFromSnapshot $key $store
    if(-not $acct){ return $false }
    $script:acctSig = ''
    [void](Write-AccountFile $script:accountPath $acct)
    try { $script:acctMtime = (Get-Item $script:accountPath).LastWriteTimeUtc } catch {}
    Apply-AccountData $acct -Silent
    Update-MenuLabels
    return $true
  } catch { return $false }
}

function Invoke-PetLogin([string]$userName, [string]$password, [switch]$Silent){
  $name = ([string]$userName).Trim()
  if(-not $name -or -not $password){ return @{ ok = $false; error = '请输入账号和密码' } }
  $store = Read-UsersFile $script:usersPath
  if($store.users.Count -le 0){ return @{ ok = $false; error = '暂无账户，请先注册' } }
  $key = ConvertTo-UserKey $name
  $entry = $null
  if($store.users.ContainsKey($key)){
    $entry = $store.users[$key]
  } else {
    foreach($k in @($store.users.Keys)){
      if(([string]$store.users[$k].name) -ieq $name){ $key = [string]$k; $entry = $store.users[$k]; break }
    }
  }
  if(-not $entry){ return @{ ok = $false; error = '账户不存在' } }
  if(-not (Test-UserPassword $entry $password)){ return @{ ok = $false; error = '密码不正确' } }
  if(-not (Activate-PetUser $key)){ return @{ ok = $false; error = '账户数据读取失败' } }
  Write-PetLog ('login: ' + $key)
  if(-not $Silent){ Show-Bubble ('已登录：' + [string]$entry.name) 2.5 -Calm }
  return @{ ok = $true; name = [string]$entry.name }
}

function Invoke-PetRegister([string]$userName, [string]$password, [string]$password2, [switch]$Silent){
  $name = ([string]$userName).Trim()
  if($name.Length -lt 2 -or $name.Length -gt 20){ return @{ ok = $false; error = '账号需 2-20 个字符' } }
  if(-not $password -or $password.Length -lt 6){ return @{ ok = $false; error = '密码至少 6 位' } }
  if($password -ne $password2){ return @{ ok = $false; error = '两次密码不一致' } }
  $store = Read-UsersFile $script:usersPath
  $key = ConvertTo-UserKey $name
  if($store.users.ContainsKey($key)){ return @{ ok = $false; error = '账号已存在' } }
  $salt = ''
  try {
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    $bytes = New-Object byte[] 16
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $salt = ([BitConverter]::ToString($bytes) -replace '-', '').ToLower()
  } catch {}
  if(-not $salt){ return @{ ok = $false; error = '生成密码盐失败' } }
  $hash = Get-Pbkdf2Hex $password $salt
  if(-not $hash){ return @{ ok = $false; error = '密码加密失败' } }
  $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  $store.users[$key] = @{ name = $name; salt = $salt; hash = $hash; created = $now }
  $def = Get-DefaultAccount
  $store.snapshots[$key] = @{ watchlist = $def.watchlist; holdings = @{}; cash = [double]$def.cash; updatedAt = $now; source = 'local' }
  $store.updatedAt = $now
  if(-not (Write-UsersFile $script:usersPath $store)){ return @{ ok = $false; error = '写入账户失败' } }
  if(-not (Activate-PetUser $key)){ return @{ ok = $false; error = '账户激活失败' } }
  Write-PetLog ('register: ' + $key)
  if(-not $Silent){ Show-Bubble ('已注册并登录：' + $name) 2.5 -Calm }
  return @{ ok = $true; name = $name }
}

function Invoke-PetLogout {
  try {
    $cfg = Read-SettingsFile $script:settingsPath
    $cfg.loginUser = ''
    [void](Write-SettingsFile $script:settingsPath $cfg)
    $script:cfg = $cfg
    $def = Get-DefaultAccount
    $script:acctSig = ''
    [void](Write-AccountFile $script:accountPath $def)
    try { $script:acctMtime = (Get-Item $script:accountPath).LastWriteTimeUtc } catch {}
    Apply-AccountData $def -Silent
    Update-MenuLabels
    Write-PetLog 'logout'
    Show-Bubble '已退出登录' 2 -Calm
  } catch {}
}

function Set-LoginMode([string]$mode){
  try {
    if($mode -ne 'reg'){ $mode = 'login' }
    $script:loginMode = $mode
    $e = $script:loginEls
    if($e['Pwd2Wrap']){
      if($mode -eq 'reg'){ $e['Pwd2Wrap'].Visibility = [System.Windows.Visibility]::Visible }
      else { $e['Pwd2Wrap'].Visibility = [System.Windows.Visibility]::Collapsed }
    }
    if($e['Submit']){
      if($mode -eq 'reg'){ $e['Submit'].Content = '注册并登录' }
      else { $e['Submit'].Content = '登录' }
    }
    $activeBg = New-Brush '#2563EB'
    $activeFg = New-Brush '#FFFFFF'
    $idleBg = New-Brush '#F1F5F9'
    $idleFg = New-Brush '#64748B'
    if($e['ModeLogin']){
      if($mode -eq 'login'){ $e['ModeLogin'].Background = $activeBg; $e['ModeLogin'].Foreground = $activeFg }
      else { $e['ModeLogin'].Background = $idleBg; $e['ModeLogin'].Foreground = $idleFg }
    }
    if($e['ModeReg']){
      if($mode -eq 'reg'){ $e['ModeReg'].Background = $activeBg; $e['ModeReg'].Foreground = $activeFg }
      else { $e['ModeReg'].Background = $idleBg; $e['ModeReg'].Foreground = $idleFg }
    }
    if($e['Msg']){ $e['Msg'].Text = '' }
  } catch {}
}

function Submit-PetLoginDialog {
  try {
    $cb = $script:loginEls['User']
    $pwd = $script:loginEls['Pwd']
    $pwd2 = $script:loginEls['Pwd2']
    $msg = $script:loginEls['Msg']
    $u = ''
    if($cb){ $u = ([string]$cb.Text).Trim() }
    $p = ''
    if($pwd){ $p = [string]$pwd.Password }
    $p2 = ''
    if($pwd2){ $p2 = [string]$pwd2.Password }
    if($script:loginMode -eq 'reg'){
      $res = Invoke-PetRegister $u $p $p2
    } else {
      $res = Invoke-PetLogin $u $p
    }
    if($res.ok){ try { $script:loginWin.Close() } catch {} }
    elseif($msg){ $msg.Text = [string]$res.error }
  } catch {}
}

function Open-Login {
  if($script:loginOpen){
    try { if($script:loginWin){ $script:loginWin.Activate() } } catch {}
    return
  }
  try {
    $script:cfg = Read-SettingsFile $script:settingsPath
    $store = Read-UsersFile $script:usersPath
    $x = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader ([xml]$script:loginXaml)))
    $script:loginWin = $x
    $script:loginEls = @{
      User = $x.FindName('LoginUser')
      Pwd = $x.FindName('LoginPwd')
      Pwd2 = $x.FindName('LoginPwd2')
      Pwd2Wrap = $x.FindName('LoginPwd2Wrap')
      Msg = $x.FindName('LoginMsg')
      ModeLogin = $x.FindName('LoginModeLogin')
      ModeReg = $x.FindName('LoginModeReg')
      Submit = $x.FindName('LoginSubmit')
    }
    $cb = $script:loginEls['User']
    $msg = $script:loginEls['Msg']
    $names = @()
    foreach($k in @($store.users.Keys | Sort-Object)){ $names += [string]$store.users[$k].name }
    if($cb){
      foreach($n in $names){ [void]$cb.Items.Add($n) }
      $curKey = ConvertTo-UserKey ([string]$script:cfg.loginUser)
      if($curKey -and $store.users.ContainsKey($curKey)){ $cb.Text = [string]$store.users[$curKey].name }
      elseif($names.Count -gt 0){ $cb.SelectedIndex = 0 }
    }
    $script:loginOpen = $true
    if($names.Count -le 0){
      Set-LoginMode 'reg'
      if($msg){ $msg.Text = '首次使用请注册账户' }
    } else {
      Set-LoginMode 'login'
    }
    $btn = $script:loginEls['ModeLogin']
    if($btn){ $btn.Add_Click({ Set-LoginMode 'login' }) }
    $btn = $script:loginEls['ModeReg']
    if($btn){ $btn.Add_Click({ Set-LoginMode 'reg' }) }
    $btn = $script:loginEls['Submit']
    if($btn){ $btn.Add_Click({ Submit-PetLoginDialog }) }
    $btn = $x.FindName('LoginCancel')
    if($btn){ $btn.Add_Click({ try { $script:loginWin.Close() } catch {} }) }
    foreach($pk in @('Pwd', 'Pwd2')){
      $pe = $script:loginEls[$pk]
      if($pe){
        $pe.Add_KeyDown({
          param($s, $e)
          if($e.Key -eq [System.Windows.Input.Key]::Return){ Submit-PetLoginDialog; $e.Handled = $true }
        })
      }
    }
    $x.Add_Closed({ $script:loginOpen = $false; $script:loginWin = $null; $script:loginEls = @{} })
    Write-PetLog 'login dialog opened'
    [void]$x.ShowDialog()
  } catch {
    $script:loginOpen = $false
    Write-PetLog ('login open error: ' + $_.Exception.Message)
  }
}

$script:historyXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="提醒记录" Width="420" Height="520" MinWidth="380" MinHeight="360"
        WindowStartupLocation="CenterScreen" Background="#F2F5FA"
        FontFamily="Microsoft YaHei UI" TextOptions.TextFormattingMode="Display"
        Topmost="True" ShowInTaskbar="True">
  <Window.Resources>
    <Style TargetType="Button">
      <Setter Property="Height" Value="28"/>
      <Setter Property="Padding" Value="12,0"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="BorderBrush" Value="#D8E0EC"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Foreground" Value="#334155"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Cursor" Value="Hand"/>
    </Style>
  </Window.Resources>
  <Grid>
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
      <RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>
    <Border Grid.Row="0" Background="#0F1B2D" Padding="18,12">
      <StackPanel>
        <TextBlock Text="提醒记录" Foreground="#FFFFFF" FontSize="15" FontWeight="Bold"/>
        <TextBlock x:Name="HistSub" Foreground="#9FB0C8" FontSize="10.5" Margin="0,3,0,0" Text="最近 20 条"/>
      </StackPanel>
    </Border>
    <Border Grid.Row="1" Background="White" BorderBrush="#E2E8F0" BorderThickness="1" CornerRadius="8" Margin="14,12,14,6">
      <ScrollViewer VerticalScrollBarVisibility="Auto">
        <StackPanel x:Name="HistList" Margin="10,8"/>
      </ScrollViewer>
    </Border>
    <Grid Grid.Row="2" Margin="14,4,14,12">
      <TextBlock Text="非交易时段不提醒；节假日不触发" VerticalAlignment="Center" Foreground="#94A3B8" FontSize="11"/>
      <StackPanel Orientation="Horizontal" HorizontalAlignment="Right">
        <Button x:Name="HistClear" Content="清空记录" Width="82" Margin="0"/>
        <Button x:Name="HistClose" Content="关闭" Width="70" Margin="8,0,0,0" Background="#2563EB" Foreground="White" BorderBrush="#2563EB" FontWeight="SemiBold"/>
      </StackPanel>
    </Grid>
  </Grid>
</Window>
'@

function Show-AlertHistoryRows {
  try {
    $list = $script:histEls['List']
    if(-not $list){ return }
    $list.Children.Clear()
    $sub = $script:histEls['Sub']
    if($sub){ $sub.Text = ('最近 ' + $script:alertHistory.Count + ' 条（最多保留 20 条）') }
    if($script:alertHistory.Count -le 0){
      $tv = New-Object System.Windows.Controls.TextBlock
      $tv.Text = '暂无提醒记录'
      $tv.FontSize = 11
      $tv.Foreground = $script:mutedBrush
      $tv.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
      $tv.Margin = New-Object System.Windows.Thickness(0,24,0,24)
      [void]$list.Children.Add($tv)
      return
    }
    for($i = $script:alertHistory.Count - 1; $i -ge 0; $i--){
      $h = $script:alertHistory[$i]
      if(-not $h){ continue }
      $kind = [string]$h.kind
      $st = Get-BubbleStyle $kind
      $card = New-Object System.Windows.Controls.Border
      $card.Background = New-Brush '#F8FAFC'
      $card.BorderBrush = New-Brush '#E2E8F0'
      $card.BorderThickness = New-Object System.Windows.Thickness(1)
      $card.CornerRadius = New-Object System.Windows.CornerRadius(8)
      $card.Padding = New-Object System.Windows.Thickness(10,7,10,7)
      $card.Margin = New-Object System.Windows.Thickness(0,0,0,6)
      $sp = New-Object System.Windows.Controls.StackPanel
      $head = New-Object System.Windows.Controls.StackPanel
      $head.Orientation = [System.Windows.Controls.Orientation]::Horizontal
      if($st.tag){
        $tagBg = New-Object System.Windows.Controls.Border
        $tagBg.CornerRadius = New-Object System.Windows.CornerRadius(4)
        $tagBg.Padding = New-Object System.Windows.Thickness(5,0,5,1)
        $tagBg.Margin = New-Object System.Windows.Thickness(0,0,6,0)
        $tagBg.Background = New-Brush $st.tagBg
        $tagBg.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
        $tagTb = New-Object System.Windows.Controls.TextBlock
        $tagTb.Text = $st.tag
        $tagTb.FontSize = 9.5
        $tagTb.FontWeight = [System.Windows.FontWeights]::Bold
        $tagTb.Foreground = New-Brush $st.fg
        $tagBg.Child = $tagTb
        [void]$head.Children.Add($tagBg)
      }
      $tbTitle = New-Object System.Windows.Controls.TextBlock
      $tbTitle.Text = [string]$h.title
      $tbTitle.FontSize = 12
      $tbTitle.FontWeight = [System.Windows.FontWeights]::SemiBold
      $tbTitle.Foreground = $script:inkBrush
      $tbTitle.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
      $tbTitle.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
      [void]$head.Children.Add($tbTitle)
      $tbTime = New-Object System.Windows.Controls.TextBlock
      $tbTime.FontSize = 10
      $tbTime.Foreground = $script:mutedBrush
      $tbTime.Margin = New-Object System.Windows.Thickness(0,2,0,0)
      try {
        $at = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$h.at).LocalDateTime
        $tbTime.Text = $at.ToString('MM-dd HH:mm:ss')
      } catch { $tbTime.Text = '' }
      $tbText = New-Object System.Windows.Controls.TextBlock
      $tbText.Text = [string]$h.text
      $tbText.FontSize = 11
      $tbText.Foreground = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.ColorConverter]::ConvertFromString('#334155'))
      $tbText.TextWrapping = [System.Windows.TextWrapping]::Wrap
      $tbText.Margin = New-Object System.Windows.Thickness(0,3,0,0)
      [void]$sp.Children.Add($head)
      [void]$sp.Children.Add($tbTime)
      [void]$sp.Children.Add($tbText)
      $card.Child = $sp
      [void]$list.Children.Add($card)
    }
  } catch {}
}

function Open-AlertHistory {
  if($script:historyOpen){
    try { if($script:historyWin){ $script:historyWin.Activate() } } catch {}
    return
  }
  try {
    $x = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader ([xml]$script:historyXaml)))
    $script:historyWin = $x
    $script:histEls = @{
      List = $x.FindName('HistList')
      Sub = $x.FindName('HistSub')
      Clear = $x.FindName('HistClear')
      Close = $x.FindName('HistClose')
    }
    $script:historyOpen = $true
    Show-AlertHistoryRows
    $btn = $script:histEls['Clear']
    if($btn){
      $btn.Add_Click({
        try {
          $r = [System.Windows.MessageBox]::Show($script:historyWin, '确定清空所有提醒记录？', '提醒记录', [System.Windows.MessageBoxButton]::YesNo, [System.Windows.MessageBoxImage]::Question)
          if($r -eq [System.Windows.MessageBoxResult]::Yes){
            $script:alertHistory.Clear()
            Save-AlertState
            Show-AlertHistoryRows
          }
        } catch {}
      })
    }
    $btn = $script:histEls['Close']
    if($btn){ $btn.Add_Click({ try { $script:historyWin.Close() } catch {} }) }
    $x.Add_Closed({ $script:historyOpen = $false; $script:historyWin = $null; $script:histEls = @{} })
    Write-PetLog 'alert history opened'
    [void]$x.ShowDialog()
  } catch {
    $script:historyOpen = $false
    Write-PetLog ('alert history open error: ' + $_.Exception.Message)
  }
}

function Start-FetchProcess {
  try {
    $argStr = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -FetchLoop -DataDir "{1}"' -f $PSCommandPath, $script:DataDir
    $script:fetcher = Start-Process -FilePath 'powershell.exe' -ArgumentList $argStr -WindowStyle Hidden -PassThru
    Write-PetLog ('fetcher started pid=' + $script:fetcher.Id)
  } catch { Write-PetLog ('fetcher start error: ' + $_.Exception.Message) }
}

function Start-BridgeProcess {
  try {
    $bridgeArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -BridgeLoop -DataDir "{1}" -Port {2}' -f $PSCommandPath, $script:DataDir, $Port
    $script:bridge = Start-Process -FilePath 'powershell.exe' -ArgumentList $bridgeArgs -WindowStyle Hidden -PassThru
    Write-PetLog ('bridge started pid=' + $script:bridge.Id)
  } catch { Write-PetLog ('bridge start error: ' + $_.Exception.Message) }
}

function Ensure-SubProcesses {
  try {
    $now = Get-Date
    if($now -lt $script:nextProcCheck){ return }
    $script:nextProcCheck = $now.AddSeconds(5)
    if(-not $script:fetcher -or $script:fetcher.HasExited){
      Write-PetLog 'fetcher not running, restart'
      Start-FetchProcess
    }
    if(-not $script:bridge -or $script:bridge.HasExited){
      Write-PetLog 'bridge not running, restart'
      Start-BridgeProcess
    }
  } catch {}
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
    foreach($n in @('SetSyncLine','SetAccountUser','SetWatchRows','SetAddCode','SetAddBtn','SetAddHint','SetAlertPrice','SetAlertLimit','SetAlertSwing','SetAlertBreadth','SetAlertSound','SetAlertPct','SetBreadthUp','SetBreadthDown','SetCdPrice','SetCdLimit','SetCdSwing','SetCdBreath','SetInterval','SetSentEvery','SetIdxRows','SetHkTogglePet','SetHkTogglePanel','SetHkRefresh','SetHkSettings','SetHkOpenApp','SetAutoStart','SetAutoHide','SetOpacity','SetScale','SetLockPos','SetHotkeyHint','SetOpenDir','SetResetDefault','SetDataPath','SetMsg','SetCancel','SetSave')){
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
      try { Cancel-AddStockQuery } catch {}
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
Read-AlertState
Apply-WindowAppearance
Build-WatchRows
Build-IndexCells
Update-WatchHeader
Apply-Face
Initialize-Tray
Update-TrayMenu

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

# 标题：点击登录 / 切换账户
$titleEl = $script:els['WatchTitle']
if($titleEl){
  $titleEl.Cursor = [System.Windows.Input.Cursors]::Hand
  $titleEl.Add_MouseLeftButtonDown({ param($s, $e); $e.Handled = $true })
  $titleEl.Add_MouseLeftButtonUp({ param($s, $e); $e.Handled = $true; Open-Login })
}

# 左键：拖动或点击（未移动则说话）；锁定位置后只能点击说话
$script:win.Add_MouseLeftButtonDown({
  param($s, $e)
  if($script:cfg.lockPos){
    Show-Summary
    return
  }
  $sx = [System.Windows.Forms.Cursor]::Position.X
  $sy = [System.Windows.Forms.Cursor]::Position.Y
  try { $script:win.DragMove() } catch {}
  $ex = [System.Windows.Forms.Cursor]::Position.X
  $ey = [System.Windows.Forms.Cursor]::Position.Y
  if(([Math]::Abs($ex - $sx) + [Math]::Abs($ey - $sy)) -le 4){
    Show-Summary
  } else {
    Clamp-WindowToScreen
    $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
    Save-State
  }
})

$script:win.Add_Loaded({
  try {
    Apply-WindowAppearance
    Load-State
    if(-not $script:placed){
      $wa = [System.Windows.SystemParameters]::WorkArea
      $script:win.Left = $wa.Right - $script:win.ActualWidth - 16
      $script:win.Top = $wa.Bottom - $script:win.ActualHeight - 16
    }
    Clamp-WindowToScreen
    $script:anchorBottomEdge = [double]$script:win.Top + [double]$script:win.ActualHeight
    $script:anchorBottom = $true
    Start-Breathe
    if($script:hwnd -eq [IntPtr]::Zero){ Initialize-Hotkeys }
    if($script:cfg.autoHide -and -not (Test-IsTradingTime) -and -not $script:debugKeepVisible){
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
    if($script:anchorBottom -and $script:anchorBottomEdge -gt 0 -and $e.PreviousSize.Height -gt 0){
      $dh = $e.NewSize.Height - $e.PreviousSize.Height
      if([Math]::Abs($dh) -gt 0.5){
        $script:win.Top = $script:anchorBottomEdge - [double]$e.NewSize.Height
        Clamp-WindowToScreen
      }
    }
  } catch {}
})

$script:win.Add_Closing({
  try { Save-State } catch {}
  try { Unregister-AllHotkeys } catch {}
  try { Stop-Tray } catch {}
  try { if($script:settingsOpen -and $script:setWin){ $script:setWin.Close() } } catch {}
  try { if($script:historyOpen -and $script:historyWin){ $script:historyWin.Close() } } catch {}
  try { if($script:loginOpen -and $script:loginWin){ $script:loginWin.Close() } } catch {}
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
  if($mi){ $mi.Add_Click({ Set-Collapsed (-not $script:collapsed); Save-State; Update-TrayMenu }) }
  $mi = $script:win.FindName('MenuItemRefresh')
  if($mi){ $mi.Add_Click({ Invoke-Refresh }) }
  $mi = $script:win.FindName('MenuItemSettings')
  if($mi){ $mi.Add_Click({ Open-Settings }) }
  $mi = $script:win.FindName('MenuItemHistory')
  if($mi){ $mi.Add_Click({ Open-AlertHistory }) }
  $mi = $script:win.FindName('MenuItemLogin')
  if($mi){ $mi.Add_Click({ Open-Login }) }
  $mi = $script:win.FindName('MenuItemLogout')
  if($mi){ $mi.Add_Click({ Invoke-PetLogout }) }
  $mi = $script:win.FindName('MenuItemOpenApp')
  if($mi){ $mi.Add_Click({ Open-PlatformPage }) }
  $mi = $script:win.FindName('MenuItemHide')
  if($mi){ $mi.Add_Click({ Hide-PetWindow }) }
  $mi = $script:win.FindName('MenuItemExit')
  if($mi){ $mi.Add_Click({ try { $script:win.Close() } catch {} }) }
} catch {}

# 启动数据子进程与本机账户桥接子进程（隐藏窗口；Tick-All 中保活）
Start-FetchProcess
Start-BridgeProcess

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
    try { if($script:historyOpen -and $script:historyWin){ $script:historyWin.Close() } } catch {}
    try { if($script:loginOpen -and $script:loginWin){ $script:loginWin.Close() } } catch {}
    try { $script:win.Close() } catch {}
  })
  $closeTimer.Start()
}
if($AutoLoginUser){
  $autoLoginTimer = New-Object System.Windows.Threading.DispatcherTimer
  $autoLoginTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $autoLoginTimer.Add_Tick({
    $autoLoginTimer.Stop()
    try { $r = Invoke-PetLogin $AutoLoginUser $AutoLoginPass -Silent; if($r.ok){ Write-PetLog 'autologin: ok' } else { Write-PetLog ('autologin: fail ' + [string]$r.error) } } catch { Write-PetLog ('autologin: error ' + $_.Exception.Message) }
  })
  $autoLoginTimer.Start()
}
if($AutoRegisterUser){
  $autoRegTimer = New-Object System.Windows.Threading.DispatcherTimer
  $autoRegTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $autoRegTimer.Add_Tick({
    $autoRegTimer.Stop()
    try { $r = Invoke-PetRegister $AutoRegisterUser $AutoRegisterPass $AutoRegisterPass -Silent; if($r.ok){ Write-PetLog 'autoregister: ok' } else { Write-PetLog ('autoregister: fail ' + [string]$r.error) } } catch { Write-PetLog ('autoregister: error ' + $_.Exception.Message) }
  })
  $autoRegTimer.Start()
}
if($AutoLogout){
  $autoLogoutTimer = New-Object System.Windows.Threading.DispatcherTimer
  $autoLogoutTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $autoLogoutTimer.Add_Tick({
    $autoLogoutTimer.Stop()
    try { Invoke-PetLogout; Write-PetLog 'autologout: done' } catch {}
  })
  $autoLogoutTimer.Start()
}
if($TestAlert){
  $testAlertTimer = New-Object System.Windows.Threading.DispatcherTimer
  $testAlertTimer.Interval = [TimeSpan]::FromMilliseconds(3400)
  $testAlertTimer.Add_Tick({
    $testAlertTimer.Stop()
    try {
      $kind = [string]$TestAlert
      $title = '贵州茅台'
      $text = "触及到价上限 1520.00`n现价 1531.00（+0.07%）"
      $row = $false
      if($kind -eq 'price'){ $row = $true }
      elseif($kind -eq 'zt'){ $text = '封板 +10.00% · 现价 12.34'; $row = $true }
      elseif($kind -eq 'dt'){ $text = '跌停 -10.00% · 现价 12.34'; $row = $true }
      elseif($kind -eq 'squ'){ $text = '3 分钟急拉 +2.4% · 现价 12.34（+1.2%）'; $row = $true }
      elseif($kind -eq 'dmp'){ $text = '3 分钟急跌 -2.1% · 现价 12.34（-1.2%）'; $row = $true }
      elseif($kind -eq 'breadthUp'){ $title = '两市'; $text = '上涨 4200 家 · 上涨占比 82%' }
      elseif($kind -eq 'breadthDown'){ $title = '两市'; $text = '下跌 4150 家 · 上涨占比 16%' }
      if($row -and $script:watchRefs.Count -gt 0){
        foreach($k in @($script:watchRefs.Keys)){
          $title = [string]$script:watchRefs[$k].Item.name
          Set-RowAlert $k $kind
          break
        }
      }
      if($kind -eq 'breadthUp' -or $kind -eq 'breadthDown'){ Set-MarketAlert $kind }
      Push-Alert $kind $title $text
      Write-PetLog ('testalert: ' + $kind)
    } catch { Write-PetLog ('testalert error: ' + $_.Exception.Message) }
  })
  $testAlertTimer.Start()
}
if($AutoOpenHistory){
  $histOpenTimer = New-Object System.Windows.Threading.DispatcherTimer
  $histOpenTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $histOpenTimer.Add_Tick({
    $histOpenTimer.Stop()
    try { Open-AlertHistory } catch {}
  })
  $histOpenTimer.Start()
}
if($AutoOpenLogin){
  $loginOpenTimer = New-Object System.Windows.Threading.DispatcherTimer
  $loginOpenTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $loginOpenTimer.Add_Tick({
    $loginOpenTimer.Stop()
    try { Open-Login } catch {}
  })
  $loginOpenTimer.Start()
}
if($AutoOpenSettings){
  $setOpenTimer = New-Object System.Windows.Threading.DispatcherTimer
  $setOpenTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
  $setOpenTimer.Add_Tick({
    $setOpenTimer.Stop()
    try {
      if($AutoAddStock){
        $addTimer = New-Object System.Windows.Threading.DispatcherTimer
        $addTimer.Interval = [TimeSpan]::FromMilliseconds(1100)
        $addTimer.Add_Tick({
          $addTimer.Stop()
          try {
            $tbAdd = Get-SetEl 'SetAddCode'
            if($tbAdd){ $tbAdd.Text = $AutoAddStock }
            Add-SettingsStock
          } catch {}
        })
        $addTimer.Start()
      }
      if($AutoSaveSettings){
        $saveDelay = 900
        if($AutoAddStock){ $saveDelay = 2500 }
        $saveTimer = New-Object System.Windows.Threading.DispatcherTimer
        $saveTimer.Interval = [TimeSpan]::FromMilliseconds($saveDelay)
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

$script:win.Add_Closed({
  try { if($script:mainFrame){ $script:mainFrame.Continue = $false } } catch {}
})
try {
  # 主窗口用非模态显示 + DispatcherFrame，避免 Hide() 结束 ShowDialog 导致托盘隐藏/非交易时段自动隐藏时程序直接退出
  $script:mainFrame = New-Object System.Windows.Threading.DispatcherFrame
  $script:win.Show()
  [System.Windows.Threading.Dispatcher]::PushFrame($script:mainFrame)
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
