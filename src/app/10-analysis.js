/* ==================== 技术指标计算 ==================== */
function calcEMA(vals, n){
  var k = 2 / (n + 1), out = new Array(vals.length), prev = 0;
  for(var i = 0; i < vals.length; i++){
    prev = i === 0 ? vals[0] : vals[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}
function calcMACD(closes, fast, slow, sig){
  fast = fast || 12; slow = slow || 26; sig = sig || 9;
  var ef = calcEMA(closes, fast), es = calcEMA(closes, slow);
  var dif = new Array(closes.length), macd = new Array(closes.length);
  for(var i = 0; i < closes.length; i++) dif[i] = ef[i] - es[i];
  var dea = calcEMA(dif, sig);
  for(var j = 0; j < closes.length; j++) macd[j] = (dif[j] - dea[j]) * 2;
  return { dif:dif, dea:dea, macd:macd };
}
function calcRSI(closes, n){
  n = n || 6;
  var out = new Array(closes.length);
  for(var z = 0; z < closes.length; z++) out[z] = null;
  if(closes.length <= n) return out;
  var g = 0, l = 0, i;
  for(i = 1; i <= n; i++){
    var ch = closes[i] - closes[i - 1];
    g += Math.max(ch, 0); l += Math.max(-ch, 0);
  }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for(var k = n + 1; k < closes.length; k++){
    var c2 = closes[k] - closes[k - 1];
    g = (g * (n - 1) + Math.max(c2, 0)) / n;
    l = (l * (n - 1) + Math.max(-c2, 0)) / n;
    out[k] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
/* KDJ(9,3,3)：RSV 的平滑，J 可越界，副图按动态范围绘制 */
function calcKDJ(bars, n, k1, d1){
  n = n || 9; k1 = k1 || 3; d1 = d1 || 3;
  var K = new Array(bars.length), D = new Array(bars.length), J = new Array(bars.length);
  var pk = 50, pd = 50;
  for(var i = 0; i < bars.length; i++){
    if(i < n - 1){ K[i] = D[i] = J[i] = null; continue; }
    var hh = -Infinity, ll = Infinity;
    for(var j = i - n + 1; j <= i; j++){
      if(bars[j].h > hh) hh = bars[j].h;
      if(bars[j].l < ll) ll = bars[j].l;
    }
    var rsv = hh === ll ? 50 : (bars[i].c - ll) / (hh - ll) * 100;
    pk = (pk * (k1 - 1) + rsv) / k1;
    pd = (pd * (d1 - 1) + pk) / d1;
    K[i] = pk; D[i] = pd; J[i] = 3 * pk - 2 * pd;
  }
  return { k:K, d:D, j:J };
}
/* WR(n)：0-100，数值越大越接近区间低点（超卖） */
function calcWR(bars, n){
  n = n || 14;
  var out = new Array(bars.length);
  for(var i = 0; i < bars.length; i++){
    if(i < n - 1){ out[i] = null; continue; }
    var hh = -Infinity, ll = Infinity;
    for(var j = i - n + 1; j <= i; j++){
      if(bars[j].h > hh) hh = bars[j].h;
      if(bars[j].l < ll) ll = bars[j].l;
    }
    out[i] = hh === ll ? 50 : (hh - bars[i].c) / (hh - ll) * 100;
  }
  return out;
}
/* CCI(n)：典型价偏离度 */
function calcCCI(bars, n){
  n = n || 14;
  var tp = bars.map(function(b){ return (b.h + b.l + b.c) / 3; });
  var ma = calcMA(tp, n);
  var out = new Array(bars.length);
  for(var i = 0; i < bars.length; i++){
    if(i < n - 1 || ma[i] === null){ out[i] = null; continue; }
    var md = 0;
    for(var j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - ma[i]);
    md /= n;
    out[i] = md === 0 ? 0 : (tp[i] - ma[i]) / (0.015 * md);
  }
  return out;
}
/* BIAS(n)：收盘价相对均线的乖离率 */
function calcBIAS(closes, n){
  n = n || 6;
  var ma = calcMA(closes, n);
  var out = new Array(closes.length);
  for(var i = 0; i < closes.length; i++){
    out[i] = (ma[i] === null || !ma[i]) ? null : (closes[i] - ma[i]) / ma[i] * 100;
  }
  return out;
}
/* ATR(n)：真实波幅的 Wilder 平滑 */
function calcATR(bars, n){
  n = n || 14;
  var out = new Array(bars.length), tr = new Array(bars.length);
  for(var i = 0; i < bars.length; i++){
    if(i === 0){ tr[i] = bars[i].h - bars[i].l; }
    else {
      var pc = bars[i - 1].c;
      tr[i] = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc));
    }
    if(i < n - 1) out[i] = null;
    else if(i === n - 1){
      var s = 0;
      for(var j = 0; j <= i; j++) s += tr[j];
      out[i] = s / n;
    } else out[i] = (out[i - 1] * (n - 1) + tr[i]) / n;
  }
  return out;
}
/* OBV：能量潮，涨日加量、跌日减量 */
function calcOBV(bars){
  var out = new Array(bars.length);
  out[0] = 0;
  for(var i = 1; i < bars.length; i++){
    var v = bars[i].v || 0;
    out[i] = out[i - 1] + (bars[i].c > bars[i - 1].c ? v : (bars[i].c < bars[i - 1].c ? -v : 0));
  }
  return out;
}
/* ==================== 信号引擎：超卖 / 中性 / 超买（多周期） ====================
   纯技术面「超买超卖」读数，不含任何买卖建议。
   综合 RSI(6/14)、乖离率(BIAS)、均线位置、MACD 打分 →
   分数越高越超卖，越低越超买；多周期（分时/分钟/日/周）各自独立计算后取"最极端"方向。
   纯技术面读数，不构成投资建议。 */
var SIG_META = {
  oversold:   { label:'超卖', cls:'sig-oversold' },
  neutral:    { label:'中性', cls:'sig-hold' },
  overbought: { label:'超买', cls:'sig-overbought' }
};
/* 各周期参数：阈值随周期放大（周线用更宽的乖离带） */
var SIG_PARAM = {
  trend: { n:14, biasN:20, biasLimit:1.2, rsiOS:25, rsiOB:78, maN:20, minBars:30 },
  m1:    { n:14, biasN:20, biasLimit:1.5, rsiOS:25, rsiOB:78, maN:20, minBars:60 },
  m5:    { n:14, biasN:20, biasLimit:2.5, rsiOS:25, rsiOB:78, maN:20, minBars:60 },
  m15:   { n:14, biasN:20, biasLimit:3.5, rsiOS:24, rsiOB:80, maN:20, minBars:60 },
  m30:   { n:14, biasN:20, biasLimit:4.5, rsiOS:24, rsiOB:80, maN:20, minBars:60 },
  m60:   { n:14, biasN:20, biasLimit:6,   rsiOS:24, rsiOB:80, maN:20, minBars:60 },
  day:   { n:14, biasN:20, biasLimit:12,  rsiOS:22, rsiOB:80, maN:20, minBars:62 },
  week:  { n:14, biasN:10, biasLimit:16,  rsiOS:25, rsiOB:78, maN:10, minBars:30 }
};
/* 通用打分：输入收盘价序列 → {score, level, label, cls, rsi6, rsi14, bias, why}
   score > 0 偏超卖，score < 0 偏超买 */
function scoreSeries(closes, P){
  if(!closes || closes.length < P.minBars) return null;
  var L = closes.length - 1;
  var px = closes[L];
  if(!px) return null;
  var rsi14 = calcRSI(closes, P.n)[L];
  var rsi6  = calcRSI(closes, 6)[L];
  var mN    = calcMA(closes, P.biasN)[L];
  var maN   = calcMA(closes, P.maN)[L];
  if(rsi14 === null || rsi14 === undefined || !mN || !maN) return null;
  var bias = (px - mN) / mN * 100;
  var macd = calcMACD(closes, 12, 26, 9);
  var dif = macd.dif[L], dea = macd.dea[L], hist = macd.macd[L], phist = macd.macd[L - 1];

  var score = 0, why = [];
  if(rsi6  <= P.rsiOS) score += 26; else if(rsi6  >= P.rsiOB) score -= 26;
  if(rsi14 <= P.rsiOS) score += 22; else if(rsi14 >= P.rsiOB) score -= 22;
  var bl = P.biasLimit;
  if(bias <= -bl) score += 26; else if(bias >= bl) score -= 26;
  score += (px > maN) ? -10 : 10;
  score += (dif > dea) ? -10 : 10;
  if(hist > 0 && hist > phist) score -= 8; else if(hist < 0 && hist < phist) score += 8;

  var level;
  if(score >= 34) level = 'oversold';
  else if(score <= -34) level = 'overbought';
  else level = 'neutral';

  if(rsi6 <= P.rsiOS || rsi6 >= P.rsiOB) why.push('RSI6 ' + rsi6.toFixed(1));
  if(Math.abs(bias) >= bl) why.push('乖离 ' + (bias > 0 ? '+' : '') + bias.toFixed(1) + '%');
  if(px > maN && mN > maN) why.push('多头排列');
  else if(px < maN && mN < maN) why.push('空头排列');
  if(dif > dea) why.push('MACD金叉'); else why.push('MACD死叉');
  if(!why.length) why.push('RSI14 ' + rsi14.toFixed(1));

  return {
    level: level, label: SIG_META[level].label, cls: SIG_META[level].cls,
    score: score, rsi6: rsi6, rsi14: rsi14, bias: bias,
    why: why.slice(0, 3),
    detail: 'RSI14 ' + rsi14.toFixed(1) + ' · RSI6 ' + rsi6.toFixed(1) + ' · ' + why.slice(0, 2).join(' · ')
  };
}
/* 单周期信号（由 kCache 提供 closes） */
function calcSignalOn(st, klt){
  var P = SIG_PARAM[klt];
  if(!P) return null;
  var arr = st && st.kCache && st.kCache[klt];
  if(!arr || !arr.length) return null;
  var closes = arr.map(function(x){ return x.c; });
  return scoreSeries(closes, P);
}
/* 分时信号：用当日分时点序列（分钟级）算 RSI/乖离/均价线偏离 */
function calcTrendSignal(st){
  var pts = st && st.trends && st.trends.points;
  if(!pts || !pts.length) return null;
  var closes = pts.map(function(p){ return p.price; }).filter(function(v){ return v !== null && v > 0; });
  var P = SIG_PARAM.trend;
  if(closes.length < P.minBars) return null;
  var L = closes.length - 1;
  var px = closes[L];
  var rsi14 = calcRSI(closes, P.n)[L];
  var rsi6  = calcRSI(closes, 6)[L];
  var maN   = calcMA(closes, P.maN)[L];
  if(rsi14 === null || rsi14 === undefined || !maN) return null;
  var bias = (px - maN) / maN * 100;
  var macd = calcMACD(closes, 12, 26, 9);
  var dif = macd.dif[L], dea = macd.dea[L], hist = macd.macd[L], phist = macd.macd[L - 1];
  /* 相对当日均价的偏离（分时最直观的超买超卖） */
  var lastPt = pts[pts.length - 1];
  var avgPx = lastPt && lastPt.avg ? lastPt.avg : null;
  var devAvg = avgPx ? (px - avgPx) / avgPx * 100 : null;

  var score = 0, why = [];
  if(rsi6  <= P.rsiOS) score += 26; else if(rsi6  >= P.rsiOB) score -= 26;
  if(rsi14 <= P.rsiOS) score += 22; else if(rsi14 >= P.rsiOB) score -= 22;
  if(devAvg !== null){
    if(devAvg <= -P.biasLimit) score += 26; else if(devAvg >= P.biasLimit) score -= 26;
  }
  score += (px > maN) ? -10 : 10;
  score += (dif > dea) ? -10 : 10;
  if(hist > 0 && hist > phist) score -= 8; else if(hist < 0 && hist < phist) score += 8;

  var level;
  if(score >= 34) level = 'oversold';
  else if(score <= -34) level = 'overbought';
  else level = 'neutral';

  if(rsi6 <= P.rsiOS || rsi6 >= P.rsiOB) why.push('RSI6 ' + rsi6.toFixed(1));
  if(devAvg !== null && Math.abs(devAvg) >= P.biasLimit) why.push('偏离均价 ' + (devAvg > 0 ? '+' : '') + devAvg.toFixed(2) + '%');
  if(px > maN) why.push('站上MA20'); else why.push('跌破MA20');
  if(dif > dea) why.push('MACD金叉'); else why.push('MACD死叉');
  if(!why.length) why.push('RSI14 ' + rsi14.toFixed(1));

  return {
    level: level, label: SIG_META[level].label, cls: SIG_META[level].cls,
    score: score, rsi6: rsi6, rsi14: rsi14, bias: bias, devAvg: devAvg,
    why: why.slice(0, 3),
    detail: 'RSI14 ' + rsi14.toFixed(1) + ' · RSI6 ' + rsi6.toFixed(1) + ' · ' + why.slice(0, 2).join(' · ')
  };
}
/* ==================== 账户总览：现金 + 持仓市值 + 距目标 ====================
   现金为手动维护（券商出入金 / 分红到账后手动同步），本地持久化。
   目标总资产可点击修改，默认 20 万。 */
var CASH_KEY = 'dp_cash_v1';
var TARGET_KEY = 'dp_target_v1';
var DEFAULT_CASH = APP_DEFAULTS.cash;
var DEFAULT_TARGET = APP_DEFAULTS.target;
function loadNum(key, def){
  try{
    var v = parseFloat(localStorage.getItem(key));
    return isNaN(v) ? def : v;
  }catch(e){ return def; }
}
var accountCash = loadNum(CASH_KEY, DEFAULT_CASH);
var accountTarget = loadNum(TARGET_KEY, DEFAULT_TARGET);
function saveCash(){
  try{ localStorage.setItem(CASH_KEY, String(accountCash)); }catch(e){}
  markDirty('acct');
}
function saveTarget(){
  try{ localStorage.setItem(TARGET_KEY, String(accountTarget)); }catch(e){}
  markDirty('acct');
}
/* 汇总持仓市值 / 浮动盈亏（成本 × 数量），已剔除现金
   今日盈亏 = Σ (现价 − 昨收) × 数量，即持仓股当日贡献 */
function accountSnapshot(){
  var mv = 0, cost = 0, pnl = 0, dayPnl = 0, dayMv = 0, n = 0;
  var topMv = 0, topCode = '';
  for(var code in holdings){
    var h = holdings[code];
    if(!h || !h.qty || h.qty <= 0) continue;
    var st = state.stocks[code];
    var q = st && st.quote ? st.quote : null;
    if(!q) q = state.extraQuotes[code] || null;
    var px = q ? num(q.f43) : null;
    if(px === null) continue;
    var pre = q ? num(q.f60) : null;
    var v = px * h.qty;
    mv += v;
    if(v > topMv){ topMv = v; topCode = code; }
    cost += h.cost * h.qty;
    pnl += (px - h.cost) * h.qty;
    if(pre !== null && pre > 0){
      dayMv += pre * h.qty;
      dayPnl += (px - pre) * h.qty;
    }
    n++;
  }
  var total = mv + accountCash;
  var prevTotal = dayMv + accountCash;
  return {
    mv:mv, cost:cost, pnl:pnl, n:n, total:total, topCode:topCode,
    topShare: total > 0 ? topMv / total * 100 : null,
    dayPnl:dayPnl, prevTotal:prevTotal,
    dayPct: prevTotal > 0 ? (total - prevTotal) / prevTotal * 100 : null
  };
}
function updateAccountPanel(){
  var e = $('#acctCash'), t = $('#acctTotal'), mvEl = $('#acctMv'), pnlEl = $('#acctPnl');
  var gapEl = $('#acctGap'), gapRow = $('#acctGapRow'), gapLabel = $('#acctGapLabel');
  var barEl = $('#acctBar');
  var posEl = $('#acctPos');
  var dayEl = $('#acctDay'), dayPctEl = $('#acctDayPct');
  if(!e || !t) return;
  setText(e, '¥' + accountCash.toFixed(2));
  var s = accountSnapshot();
  setText(t, '¥' + Math.round(s.total).toLocaleString('zh-CN'));
  setText(mvEl, '¥' + Math.round(s.mv).toLocaleString('zh-CN'));
  var concEl = $('#acctConc');
  if(concEl){
    var topName = '';
    if(s.topCode){
      var ts = spotOf(s.topCode);
      topName = ts ? ts.name : s.topCode;
    }
    var concTxt = s.n ? ('持仓 ' + s.n + ' 只' + (topName ? ' · 最大 ' + topName + ' ' + fmt(s.topShare, 0) + '%' : '')) : '暂无持仓';
    setText(concEl, concTxt);
    concEl.className = (s.topShare !== null && s.topShare >= 50) ? 'warn' : '';
    concEl.title = '单一标的市值 / 总资产';
  }
  if(posEl){
    var posPct = s.total > 0 ? s.mv / s.total * 100 : null;
    setText(posEl, posPct === null ? '--' : posPct.toFixed(1) + '%');
    posEl.className = posPct === null ? '' : 'acct-pos';
    posEl.title = '持仓市值 / 总资产';
  }
  var pnlTxt = (s.pnl >= 0 ? '+' : '-') + '¥' + Math.abs(Math.round(s.pnl)).toLocaleString('zh-CN');
  if(setText(pnlEl, pnlTxt)) setCls(pnlEl, s.pnl >= 0 ? 'up' : 'down');
  /* 今日盈亏：持仓股当日贡献（现价 − 昨收）× 数量 */
  if(dayEl){
    var dayTxt = (s.dayPnl >= 0 ? '+' : '-') + '¥' + Math.abs(Math.round(s.dayPnl)).toLocaleString('zh-CN');
    if(setText(dayEl, dayTxt)) setCls(dayEl, s.dayPnl >= 0 ? 'up' : 'down');
    if(dayPctEl){
      var dp = s.dayPct;
      if(setText(dayPctEl, dp === null ? '' : (dp >= 0 ? '+' : '') + dp.toFixed(2) + '%')){
        setCls(dayPctEl, dp === null ? 'flat' : (dp >= 0 ? 'up' : 'down'));
      }
    }
  }
  var gap = accountTarget - s.total;
  setText(gapLabel, '距 ' + (accountTarget/10000).toFixed(0) + ' 万');
  if(setText(gapEl, (gap > 0 ? '-' : '+') + '¥' + Math.abs(Math.round(gap)).toLocaleString('zh-CN'))){
    setCls(gapEl, gap > 0 ? 'down' : 'up');
  }
  if(barEl){
    var pct = accountTarget > 0 ? Math.max(0, Math.min(100, s.total / accountTarget * 100)) : 0;
    barEl.style.width = pct.toFixed(1) + '%';
  }
}
/* 点击现金 → 修改；点击距目标 → 修改目标总资产 */
function bindAccountPanel(){
  var cashEl = $('#acctCash'), gapRow = $('#acctGapRow');
  if(cashEl){
    cashEl.addEventListener('click', function(){
      var s = prompt('修改可用现金（元）\n包含买卖出入金、分红到账、手续费等',
        accountCash.toFixed(2));
      if(s === null) return;
      var v = parseFloat(s);
      if(isNaN(v)) return;
      accountCash = v;
      saveCash();
      updateAccountPanel();
    });
  }
  if(gapRow){
    gapRow.addEventListener('click', function(){
      var s = prompt('修改目标总资产（元）', String(accountTarget));
      if(s === null) return;
      var v = parseFloat(s);
      if(isNaN(v) || v <= 0) return;
      accountTarget = v;
      saveTarget();
      updateAccountPanel();
    });
  }
  bindPositions();
}