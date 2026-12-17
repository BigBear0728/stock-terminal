/* ==================== 状态 ==================== */
var REFRESH_MS = 1000;   /* 固定 1 秒刷新 */
var state = {
  tradePhase: 'connecting',
  lastTick: 0,
  lastOkAt: 0,
  failure: 0,
  srcMode: 'tx',
  stocks: {},
  extraQuotes: {},   /* 持仓但不在自选股的标的行情 */
  indexes: {}
};
/* 持仓中、但已不在自选列表里的代码（需要一并拉价算账户市值） */
function extraQuoteCodes(){
  var out = [];
  for(var code in holdings){
    if(!holdings[code] || !holdings[code].qty) continue;
    if(spotOf(code)) continue;
    out.push(code);
  }
  return out;
}
/* 单票工作区：UI 状态全局（view/sub2/chipOn/hover/pane），数据状态存在每股的 state.stocks[code] */
var KLT_LABEL = { m1:'1分K', m5:'5分K', m15:'15分K', m30:'30分K', m60:'60分K', day:'日K', week:'周K', month:'月K' };
var ui = { view:'trend', sub2:'macd', sub3:null, chipOn:false, hover:null, pane:'dt',
           klt:'day', kbars:null, koff:0, maOn:true, bollOn:false };   /* klt=周期 kbars=显示根数(null自适应) koff=距最新平移根数 */
var KLT_KEY = 'dp_klt_cfg_v1';
(function(){   /* 恢复 K 线偏好（周期/缩放/指标开关） */
  try{
    var v = JSON.parse(localStorage.getItem(KLT_KEY));
    if(!v) return;
    if(v.klt && KLT_LABEL[v.klt]) ui.klt = v.klt;
    if(v.kbars >= 20) ui.kbars = v.kbars;
    if(v.maOn !== undefined) ui.maOn = !!v.maOn;
    if(v.bollOn !== undefined) ui.bollOn = !!v.bollOn;
  }catch(e){}
})();
function kSave(){
  try{ localStorage.setItem(KLT_KEY, JSON.stringify({ klt:ui.klt, kbars:ui.kbars, maOn:ui.maOn, bollOn:ui.bollOn })); }catch(e){}
}
/* 当前周期 K 线数据（各周期缓存于 st.kCache） */
function klOf(st){ return st && st.kCache && st.kCache[ui.klt] ? st.kCache[ui.klt] : null; }
var cardEls = null, bidRefs = null, bidSep = null;
var LAST_CODE_KEY = 'dp_active_v1';
var activeCode = (function(){
  try{
    var c = localStorage.getItem(LAST_CODE_KEY);
    for(var i = 0; i < watchlist.length; i++){
      if(watchlist[i].code === c) return c;
    }
  }catch(e){}
  return watchlist[0].code;
})();
function activeSt(){ return state.stocks[activeCode]; }
/* 为每只自选股创建（或复用）数据状态 */
function ensureState(s){
  var st = state.stocks[s.code];
  if(!st){
    st = state.stocks[s.code] = {
      cfg:s, quote:null, trends:null, kCache:null, chips:null, details:null, fflow:null, fflowSeries:null, bid:null,
      lastQuoteAt:0, alertUnread:0, renderedKeys:[], seenDetail:null, detailInit:false,
      flowInit:false, mainCool:{}, chartSig:''
    };
  }
  st.cfg = s;
  return st;
}
watchlist.forEach(ensureState);
INDEXES.forEach(function(ix){ state.indexes[ix.secid] = { cfg:ix, data:null }; });

/* ==================== 交易时段 ==================== */
function tradePhase(){
  var now = new Date();
  var day = now.getDay();
  if(day === 0 || day === 6) return 'closed';
  var m = now.getHours() * 60 + now.getMinutes();
  if(m >= 9*60 + 15 && m < 9*60 + 30) return 'auction';
  if(m >= 9*60 + 30 && m <= 11*60 + 30) return 'trading';
  if(m > 11*60 + 30 && m < 13*60) return 'break';
  if(m >= 13*60 && m <= 15*60) return 'trading';
  return 'closed';
}
function phaseText(p){
  return { trading:'交易中', auction:'集合竞价', break:'午间休市', closed:'已收盘', connecting:'连接中…' }[p] || '--';
}

/* ==================== 热度视图（9 年日频成交额强度） ====================
   热度 = 当日成交额 ÷ 前 240 个交易日均额（1.0 = 常态）
   · 数据：东财日 K 全历史（fqt=0 展示价 / fqt=2 后复权价算收益）
   · 缓存：localStorage 按自然日落库 → 每天首次打开自动重算一次
   · 今日成交额用实时行情 f48 覆盖 → 盘中随量能实时变化
   ============================================================ */
var HEAT_LS = 'dp_heat_v1';
var HEAT_MAX = 8;
var heatStore = null;
var HEAT = { code:'', ser:null, stat:null, ts:'', loading:false, loadingCode:'', seq:0, win:2176, geo:null };
var heatHov = -1, heatRaf = null;
try{ var _hw = parseInt(localStorage.getItem('dp_heat_win'), 10); if(_hw > 0) HEAT.win = _hw; }catch(e){}

function heatToday(){
  var d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function heatLoadStore(){
  if(heatStore) return heatStore;
  try{ heatStore = JSON.parse(localStorage.getItem(HEAT_LS) || '{}') || {}; }catch(e){ heatStore = {}; }
  return heatStore;
}
function heatSaveStore(){
  try{
    var keys = Object.keys(heatStore);
    if(keys.length > HEAT_MAX){
      keys.sort(function(a, b){ return (heatStore[a].ts || '') < (heatStore[b].ts || '') ? -1 : 1; });
      keys.slice(0, keys.length - HEAT_MAX).forEach(function(k){ delete heatStore[k]; });
    }
    localStorage.setItem(HEAT_LS, JSON.stringify(heatStore));
  }catch(e){}
}
/* 串行队列：同一时刻只放行一个热度请求，避免多票轮转时并发撞限流 */
var heatQ = Promise.resolve();
function heatEnqueue(fn){
  var p = heatQ.then(fn, fn);
  heatQ = p.then(function(){ return null; }, function(){ return null; });
  return p;
}
/* 拉日K → [日期, 不复权收, 涨跌幅%, 成交额(亿)]
   复权序列在 buildHeat 里用涨跌幅连乘重建（涨跌幅本身已含除权），
   所以只需一份 fqt=0 数据，且支持增量合并。 */
function fetchHeatRows(secid, full){
  var url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid
    + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=101'
    + '&beg=' + (full ? '20160101' : '0') + '&end=20500101&lmt=' + (full ? 3000 : 40)
    + '&fqt=0&ut=' + EM_UT;
  return heatEnqueue(function(){
    return jsonp(url, 0, 6000).then(function(r){
      var a = r && r.data && r.data.klines;
      if(!a || !a.length) return null;
      var rows = [];
      for(var i = 0; i < a.length; i++){
        var q = a[i].split(','), amt = num(q[6]), pc = num(q[8]);
        if(!q[0] || !(amt > 0)) continue;
        rows.push([q[0], num(q[2]), pc || 0, Math.round(amt / 1e5) / 1000]);
      }
      return rows.length ? rows : null;
    }).catch(function(){
      return fetchHeatRowsTX(secid, full);
    });
  });
}
/* 东财历史接口不可用时的备用源：腾讯日K（最多 641 根）
   成交额用 成交量 × 当日均价 估算，用于"热度"比值仍然有效 */
function fetchHeatRowsTX(secid, full){
  var p = String(secid).split('.'), tx = (p[0] === '1' ? 'sh' : 'sz') + p[1];
  var url = 'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + tx + ',day,,,' + (full ? 1000 : 60) + ',qfq&_var=__VAR__';
  return fetchTX(url).then(function(txData){
    var d = txData && txData.data && txData.data[tx];
    var rows = d && (d.qfqday || d.day);
    if(!rows || !rows.length) return null;
    var out = [], prev = null;
    for(var i = 0; i < rows.length; i++){
      var r = rows[i];
      if(!r || r.length < 6) continue;
      var o = num(r[1]), c = num(r[2]), h = num(r[3]), l = num(r[4]), v = num(r[5]);
      if(c === null || !(v > 0)) continue;
      var pct = prev ? (c / prev - 1) * 100 : 0;
      var avg = (o + c + h + l) / 4;
      out.push([r[0], c, Math.round(pct * 100) / 100, Math.round(v * 100 * avg / 1e8 * 10000) / 10000]);
      prev = c;
    }
    return out.length ? out : null;
  }).catch(function(){ return null; });
}
/* 合并：按日期去重排序，保留最近 3200 根 */
function mergeHeatRows(oldRows, newRows){
  var map = {};
  (oldRows || []).forEach(function(r){ map[r[0]] = r; });
  (newRows || []).forEach(function(r){ map[r[0]] = r; });
  var keys = Object.keys(map).sort();
  if(keys.length > 3200) keys = keys.slice(keys.length - 3200);
  var out = [];
  for(var i = 0; i < keys.length; i++) out.push(map[keys[i]]);
  return out;
}
/* 逐日热度：需要至少 120 个历史交易日才起算 */
function buildHeat(rows){
  var n = rows.length, ser = { d:[], c:[], p:[], a:[], h:[], mp:[] };
  var adj = new Array(n), acc = 1;
  for(var t = 0; t < n; t++){ acc *= (1 + (rows[t][2] || 0) / 100); adj[t] = acc; }
  for(var i = 0; i < n; i++){
    var s = i - 240; if(s < 0) s = 0;
    var cnt = i - s;
    if(cnt < 120) continue;
    var sum = 0;
    for(var j = s; j < i; j++) sum += rows[j][3];
    var mp = sum / cnt;
    if(!(mp > 0)) continue;
    ser.d.push(rows[i][0]);
    ser.c.push(rows[i][1]);
    ser.p.push(adj[i]);
    ser.a.push(rows[i][3]);
    ser.mp.push(mp);
    ser.h.push(Math.round(rows[i][3] / mp * 1000) / 1000);
  }
  return ser;
}
function heatStat(ser){
  var n = ser.h.length, i, k;
  var sorted = ser.h.slice().sort(function(x, y){ return x - y; });
  var ma = new Array(n), sum = 0;
  for(i = 0; i < n; i++){
    sum += ser.h[i];
    if(i >= 20) sum -= ser.h[i - 20];
    ma[i] = sum / Math.min(i + 1, 20);
  }
  ser.ma = ma;
  var defs = [[0.6, '冷清'], [1, '常态'], [1.5, '偏热'], [99, '沸腾']];
  var groups = [], prev = 0;
  for(i = 0; i < defs.length; i++){
    var lo = prev, hi = defs[i][0], idx = [];
    for(k = 0; k < n; k++){ if(ser.h[k] >= lo && ser.h[k] < hi) idx.push(k); }
    var r65 = [], r130 = [], t = 0, z, win = 0;
    for(z = 0; z < idx.length; z++){
      var j = idx[z];
      if(j + 65 < n) r65.push((ser.p[j + 65] / ser.p[j] - 1) * 100);
      if(j + 130 < n) r130.push((ser.p[j + 130] / ser.p[j] - 1) * 100);
    }
    for(z = 0; z < r65.length; z++) t += r65[z];
    var m65 = r65.length ? t / r65.length : 0;
    t = 0;
    for(z = 0; z < r130.length; z++){ t += r130[z]; if(r130[z] > 0) win++; }
    var m130 = r130.length ? t / r130.length : 0;
    groups.push({ name:defs[i][1], n:idx.length, m65:m65, m130:m130, win:r130.length ? win / r130.length * 100 : 0 });
    prev = hi;
  }
  return { sorted:sorted, groups:groups, ma:ma };
}
/* 今日热度（盘中用实时成交额覆盖末点） */
function heatLive(st){
  var ser = HEAT.ser, i = ser.d.length - 1;
  var amt = ser.a[i], h = ser.h[i], live = false;
  if(st && st.quote && ser.d[i] === heatToday()){
    var la = num(st.quote.f48);
    if(la > 0){ amt = Math.round(la / 1e5) / 1000; h = amt / ser.mp[i]; live = true; }
  }
  return { i:i, amt:amt, h:h, live:live };
}
function ensureHeat(st){
  if(!st) return;
  var code = st.cfg.code, store = heatLoadStore(), rec = store[code];
  if(HEAT.ser && HEAT.code === code && HEAT.ts === heatToday()) return;
  if(HEAT.loading && HEAT.loadingCode === code) return;
  if(HEAT.failCode === code && Date.now() - (HEAT.failAt || 0) < 60000) return;   /* 失败 1 分钟内不重试 */
  var cached = !!(rec && rec.rows && rec.rows.length);
  var fresh = cached && rec.ts === heatToday();
  if(fresh){                                   /* 今日已缓存：直接算，不发请求 */
    HEAT.code = code; HEAT.ts = rec.ts;
    HEAT.ser = buildHeat(rec.rows);
    HEAT.stat = heatStat(HEAT.ser);
    HEAT.seq++;
    heatHov = -1;
    markDirty('charts:' + code);
    return;
  }
  HEAT.loading = true; HEAT.loadingCode = code;
  /* 有缓存且缺口不大 → 只拉最近 40 根做增量；否则全量 */
  var gapDays = 999;
  if(cached){
    var last = Date.parse(rec.rows[rec.rows.length - 1][0] + 'T00:00:00');
    gapDays = (Date.now() - last) / 86400000;
  }
  var job = fetchHeatRows(st.cfg.secid, !cached || gapDays > 25).then(function(rows){
    var all = mergeHeatRows(rec && rec.rows, rows);
    if(all && all.length){ store[code] = { ts:heatToday(), rows:all }; heatSaveStore(); }
    return all.length ? all : null;
  });
  job.then(function(rows){
    HEAT.loading = false; HEAT.loadingCode = '';
    if(!rows || !rows.length){ markDirty('charts:' + code); return; }
    HEAT.code = code;
    HEAT.ts = (store[code] && store[code].ts) || heatToday();
    HEAT.ser = buildHeat(rows);
    HEAT.stat = heatStat(HEAT.ser);
    HEAT.seq++;
    heatHov = -1;
    markDirty('charts:' + code);
  }).catch(function(){
    HEAT.loading = false; HEAT.loadingCode = '';
    HEAT.failCode = code; HEAT.failAt = Date.now();
    HEAT.preFailAt = Date.now();
    markDirty('charts:' + code);
  });
}
var LOGH = function(v){ return Math.log(Math.max(v, 0.12)) / Math.LN10; };

/* 后台预取：轮转为每只自选股补齐当日热度（只落缓存，不动当前视图）
   串行 + 单票一次，避免并发触发东财限流 */
var heatPreIdx = 0;
function prefetchHeat(){
  if(!watchlist.length || HEAT.loading) return;
  if(Date.now() - (HEAT.preFailAt || 0) < 180000) return;   /* 源异常时停 3 分钟，别把限流越撞越死 */
  var cfg = watchlist[heatPreIdx % watchlist.length];
  heatPreIdx++;
  if(!cfg || cfg.code === HEAT.code) return;
  var store = heatLoadStore(), rec = store[cfg.code];
  if(rec && rec.ts === heatToday() && rec.rows && rec.rows.length) return;
  if(HEAT.failCode === cfg.code && Date.now() - (HEAT.failAt || 0) < 300000) return;
  var gapDays = 999;
  if(rec && rec.rows && rec.rows.length){
    var last = Date.parse(rec.rows[rec.rows.length - 1][0] + 'T00:00:00');
    gapDays = (Date.now() - last) / 86400000;
  }
  fetchHeatRows(cfg.secid, !rec || !rec.rows || gapDays > 25).then(function(rows){
    var all = mergeHeatRows(rec && rec.rows, rows);
    if(all && all.length){ store[cfg.code] = { ts:heatToday(), rows:all }; heatSaveStore(); }
  }).catch(function(){ HEAT.preFailAt = Date.now(); });
}

function drawHeat(st){
  var e = cardEls;
  if(!e || !e.cvHeat) return;
  if(st && HEAT.code !== st.cfg.code && !HEAT.loading) ensureHeat(st);   /* 切股自动拉取 */
  var sc = setupCanvas(e.cvHeat);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var ser = HEAT.ser;
  if(!ser || HEAT.code !== st.cfg.code || !ser.d.length){
    var failed = !HEAT.loading && HEAT.failCode === (st && st.cfg.code);
    ctx.fillStyle = failed ? '#c25a3a' : '#9aa3b0';
    ctx.font = '12px "Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(HEAT.loading ? '热度数据加载中…' : (failed ? '热度数据拉取失败 · 点此重试' : '暂无热度数据'), W / 2, H / 2);
    ctx.textAlign = 'left';
    return;
  }
  if(W < 160 || H < 110) return;
  var n = ser.d.length, lv = heatLive(st), stat = HEAT.stat;
  var end = n - 1, start = Math.max(0, end - HEAT.win + 1), m = end - start + 1;
  var padL = 25, padR = 30, padT = 7, padB = 14;
  var cw = W - padL - padR, totalH = H - padT - padB;
  var pxH = Math.max(24, Math.round(totalH * 0.22)), gap = 8;
  var heatH = Math.max(40, totalH - pxH - gap);
  var ymin = LOGH(0.12), ymax = LOGH(12);
  var Y = function(v){ return padT + (1 - (LOGH(v) - ymin) / (ymax - ymin)) * heatH; };
  var X = function(i){ return padL + ((i - start) / Math.max(1, m - 1)) * cw; };
  HEAT.geo = { padL:padL, padR:padR, cw:cw, start:start, end:end, m:m, X:X, Y:Y, heatH:heatH, W:W, H:H };

  /* 分区底色 */
  ctx.fillStyle = 'rgba(229,67,45,.045)'; ctx.fillRect(padL, padT, cw, Y(1.5) - padT);
  ctx.fillStyle = 'rgba(43,108,176,.05)'; ctx.fillRect(padL, Y(0.6), cw, padT + heatH - Y(0.6));
  /* 网格 */
  ctx.font = '9px -apple-system,sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  var ticks = [[0.2, '0.2'], [0.4, '0.4'], [0.6, '0.6'], [1, '1.0'], [2, '2'], [4, '4'], [8, '8']];
  for(var i = 0; i < ticks.length; i++){
    var v = ticks[i][0], y = Y(v);
    ctx.strokeStyle = (v === 0.6 || v === 1.5) ? '#e6e9ee' : '#f1f3f6';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y + .5); ctx.lineTo(W - padR, y + .5); ctx.stroke();
    ctx.fillStyle = (v === 0.6) ? '#2b6cb0' : (v === 1 ? '#9aa3b0' : '#c2c8d0');
    ctx.fillText(ticks[i][1], padL - 4, y);
  }
  /* 阈值虚线 */
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(229,67,45,.5)';
  ctx.beginPath(); ctx.moveTo(padL, Y(1.5)); ctx.lineTo(W - padR, Y(1.5)); ctx.stroke();
  ctx.strokeStyle = 'rgba(43,108,176,.5)';
  ctx.beginPath(); ctx.moveTo(padL, Y(0.6)); ctx.lineTo(W - padR, Y(0.6)); ctx.stroke();
  ctx.setLineDash([]);
  /* 每日热度：点数 > 每像素 4 天时按像素列画"区间带"（最小值→最大值），否则直接连线 */
  var thin = m > 600;
  var dense = m >= 420;
  if(dense){
    var cols = Math.max(1, Math.round(cw));
    for(var px = 0; px < cols; px++){
      var i0 = start + Math.floor(px * m / cols);
      var i1 = start + Math.floor((px + 1) * m / cols) - 1;
      if(i1 < i0) i1 = i0;
      if(i1 > end) i1 = end;
      var vlo = 1e9, vhi = -1e9, vv;
      for(i = i0; i <= i1; i++){
        vv = (i === end && lv.live) ? lv.h : ser.h[i];
        if(vv < vlo) vlo = vv;
        if(vv > vhi) vhi = vv;
      }
      var x0 = padL + px + 0.5;
      var midv = Math.min(vhi, 1.5);
      if(vlo < midv){
        ctx.strokeStyle = 'rgba(43,108,176,.38)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x0, Y(midv)); ctx.lineTo(x0, Y(vlo) + .5); ctx.stroke();
      }
      if(vhi > 1.5){
        ctx.strokeStyle = 'rgba(229,67,45,.72)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x0, Y(vhi)); ctx.lineTo(x0, Y(Math.max(vlo, 1.5)) + .5); ctx.stroke();
      }
    }
  } else {
    ctx.beginPath();
    for(i = start; i <= end; i++){
      var hh = (i === end && lv.live) ? lv.h : ser.h[i];
      var yy = Y(hh);
      if(i === start) ctx.moveTo(X(i), yy); else ctx.lineTo(X(i), yy);
    }
    ctx.strokeStyle = 'rgba(43,108,176,.5)';
    ctx.lineWidth = .95;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.save();
    ctx.beginPath(); ctx.rect(padL, padT, cw, Y(1.5) - padT + .5); ctx.clip();
    ctx.beginPath();
    for(i = start; i <= end; i++){
      var h2 = (i === end && lv.live) ? lv.h : ser.h[i];
      var y2 = Y(h2);
      if(i === start) ctx.moveTo(X(i), y2); else ctx.lineTo(X(i), y2);
    }
    ctx.strokeStyle = 'rgba(229,67,45,.9)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
  /* 20 日均热度 */
  var maArr = stat.ma, maLast = maArr[end];
  if(lv.live){
    var s20 = 0, c20 = 0;
    for(i = Math.max(0, end - 19); i < end; i++){ s20 += ser.h[i]; c20++; }
    maLast = (s20 + lv.h) / (c20 + 1);
  }
  ctx.beginPath();
  for(i = start; i <= end; i++){
    var mv = (i === end) ? maLast : maArr[i];
    if(i === start) ctx.moveTo(X(i), Y(mv)); else ctx.lineTo(X(i), Y(mv));
  }
  ctx.strokeStyle = '#1f4e79';
  ctx.lineWidth = thin ? 1.15 : 1.7;
  ctx.stroke();
  /* 末端 */
  var ex = X(end), ey = Y(lv.h);
  ctx.strokeStyle = 'rgba(31,78,121,.3)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(ex, padT); ctx.lineTo(ex, padT + heatH); ctx.stroke();
  ctx.fillStyle = '#1f4e79';
  ctx.beginPath(); ctx.arc(ex, ey, 2.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(ex, ey, 1.1, 0, 7); ctx.fill();
  var lab = lv.h.toFixed(2), lw2 = 6 + lab.length * 5.4;
  ctx.fillStyle = '#fff';
  ctx.fillRect(W - padR - lw2 + 1, ey - 7, lw2, 14);
  ctx.fillStyle = '#1f4e79'; ctx.font = 'bold 9.5px -apple-system,sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(lab, W - padR + 1, ey);

  /* 股价副图 */
  var pxTop = padT + heatH + gap, pxBot = padT + totalH;
  var pmin = Infinity, pmax = -Infinity;
  for(i = start; i <= end; i++){ var pv = ser.p[i]; if(pv < pmin) pmin = pv; if(pv > pmax) pmax = pv; }
  if(!(pmax > pmin)) pmax = pmin + 1;
  var pLo = LOGH(pmin), pHi = LOGH(pmax);          /* 对数坐标：长周期涨幅不压缩近期 */
  if(pHi - pLo < 0.02) pHi = pLo + 0.02;
  var PY = function(v){ return pxBot - (LOGH(v) - pLo) / (pHi - pLo) * pxH; };
  ctx.strokeStyle = '#eef0f3'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, pxTop + .5); ctx.lineTo(W - padR, pxTop + .5); ctx.stroke();
  var g2 = ctx.createLinearGradient(0, pxTop, 0, pxBot);
  g2.addColorStop(0, 'rgba(150,158,170,.20)');
  g2.addColorStop(1, 'rgba(150,158,170,.02)');
  ctx.beginPath(); ctx.moveTo(X(start), PY(ser.p[start]));
  for(i = start + 1; i <= end; i++) ctx.lineTo(X(i), PY(ser.p[i]));
  ctx.lineTo(X(end), pxBot); ctx.lineTo(X(start), pxBot); ctx.closePath();
  ctx.fillStyle = g2; ctx.fill();
  ctx.beginPath(); ctx.moveTo(X(start), PY(ser.p[start]));
  for(i = start + 1; i <= end; i++) ctx.lineTo(X(i), PY(ser.p[i]));
  ctx.strokeStyle = '#a7aeb9'; ctx.lineWidth = .95; ctx.stroke();
  ctx.font = '8.5px -apple-system,sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#c2c8d0';
  ctx.fillText(pmax.toFixed(0), W - padR + 3, pxTop + 5);
  ctx.fillText(pmin.toFixed(0), W - padR + 3, pxBot - 4);
  ctx.textAlign = 'left'; ctx.fillStyle = '#c2c8d0';
  ctx.fillText('股价', padL + 2, pxTop + 9);

  /* 时间轴（季度） */
  ctx.font = '9px -apple-system,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  var prevLbl = -99, lastQ = '';
  for(i = start; i <= end; i++){
    var ym = ser.d[i].slice(0, 7);
    var mth = +ym.slice(5, 7);
    if(mth === 1 || mth === 4 || mth === 7 || mth === 10){
      var qk = ym.slice(0, 4) + '-' + mth;
      if(qk === lastQ) continue;
      lastQ = qk;
      var xx = X(i);
      if(xx - prevLbl > 34){
        ctx.strokeStyle = '#f1f3f6'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + heatH); ctx.stroke();
        ctx.fillStyle = '#b0b7c1';
        ctx.fillText(ym.slice(2, 4) + '/' + ym.slice(5), xx, H - 4);
        prevLbl = xx;
      }
    }
  }

  /* ---- KPI ---- */
  var below = 0;
  for(i = 0; i < n; i++){ if(ser.h[i] < lv.h) below++; }
  var pctv = below / n * 100;
  if(e.heatVal){
    e.heatVal.textContent = lv.h.toFixed(2);
    e.heatVal.className = lv.h > 1.5 ? 'hot' : (lv.h < 0.6 ? 'cold' : '');
  }
  if(e.heatPct){
    e.heatPct.textContent = pctv.toFixed(0) + '%';
    e.heatPct.className = pctv < 20 ? 'cold' : '';
  }
  if(e.heatMa) e.heatMa.textContent = maLast.toFixed(2);
  if(e.heatAmt){
    e.heatAmt.textContent = lv.amt.toFixed(2) + ' 亿 · ' + Math.round(lv.h * 100) + '%';
  }
  if(e.heatNote && stat.groups.length){
    var gi = lv.h < 0.6 ? 0 : (lv.h < 1 ? 1 : (lv.h < 1.5 ? 2 : 3));
    var g0 = stat.groups[gi] || stat.groups[0];
    e.heatNote.textContent = '当前' + g0.name + '档 ' + g0.n + ' 天 · 半年后 ' + (g0.m130 > 0 ? '+' : '') + g0.m130.toFixed(1) + '% · 胜率 ' + g0.win.toFixed(0) + '%';
  }

  /* ---- 悬浮 ---- */
  var tip = e.heatTip;
  if(tip){
    if(heatHov >= start && heatHov <= end){
      var hi = heatHov, hv = (hi === end && lv.live) ? lv.h : ser.h[hi];
      tip.innerHTML = '<span class="t">' + ser.d[hi] + '</span><span>热度 <b>' + hv.toFixed(2) + '</b></span>' +
        '<span class="t">成交 ' + ser.a[hi].toFixed(2) + ' 亿</span><span class="t">收 ' + ser.c[hi].toFixed(2) + '</span>';
      tip.classList.add('show');
      ctx.strokeStyle = 'rgba(26,29,35,.25)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(X(hi), padT); ctx.lineTo(X(hi), padT + heatH); ctx.stroke();
      var hy = Y(hv);
      ctx.fillStyle = '#2563eb';
      ctx.beginPath(); ctx.arc(X(hi), hy, 3, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(X(hi), hy, 1.3, 0, 7); ctx.fill();
    } else {
      tip.classList.remove('show');
    }
  }
}
/* ==================== 筹码分布（独立视图：横轴固定刻度） ====================
   横轴为"该价位筹码占总筹码的百分比"，刻度固定为 0–20%（极端集中时升到 30%），
   跨股票、跨交易日可直接对比；纵轴为价格。
   ============================================================ */
/* ==================== 筹码：逐日分布序列（一次遍历算出每一天的快照） ==================== */
function chipSeries(kl, bins){
  bins = bins || 48;
  if(!kl || kl.length < 10) return null;
  /* 只看最近 120 个交易日：价格轴聚焦当前筹码区间，避免多年前的高价把图压扁 */
  var from = Math.max(0, kl.length - 120);
  var lo = Infinity, hi = -Infinity, i, b;
  for(i = from; i < kl.length; i++){
    b = kl[i];
    if(b.l !== null && b.l < lo) lo = b.l;
    if(b.h !== null && b.h > hi) hi = b.h;
  }
  if(!(hi > lo)) return null;
  var w = (hi - lo) / bins;
  var cur = new Float64Array(bins), out = [];
  var hasTurn = false;
  for(var t = from; t < kl.length; t++){
    var k = kl[t];
    var turn = (k.turn || 0) / 100;
    if(turn > 0){
      hasTurn = true;
      turn = Math.min(turn, 1);
      for(i = 0; i < bins; i++) cur[i] *= (1 - turn);
      var avgP = (k.h + k.l + 2 * k.c) / 4;
      var i1 = Math.max(0, Math.floor((k.l - lo) / w));
      var i2 = Math.min(bins - 1, Math.floor((k.h - lo) / w));
      var wsum = 0, ww = [], j;
      for(j = i1; j <= i2; j++){
        var pr = lo + (j + 0.5) * w, wp;
        if(pr <= avgP) wp = (avgP - k.l) > 1e-9 ? (pr - k.l) / (avgP - k.l) : 1;
        else wp = (k.h - avgP) > 1e-9 ? (k.h - pr) / (k.h - avgP) : 1;
        wp = Math.max(wp, 0.001);
        ww.push(wp); wsum += wp;
      }
      if(wsum > 0){
        for(j = i1; j <= i2; j++) cur[j] += turn * (ww[j - i1] / wsum);
      }
    }
    var tot = 0;
    for(i = 0; i < bins; i++) tot += cur[i];
    var snap = new Float64Array(bins);
    if(tot > 0){ for(i = 0; i < bins; i++) snap[i] = cur[i] / tot; }
    out.push({ d:k.d, c:k.c, h:k.h, l:k.l, chips:snap, n:tot });
  }
  if(!hasTurn) return null;   /* ETF 等无换手率数据：不画误导性的空分布 */
  return { lo:lo, hi:hi, width:w, bins:bins, days:out };
}
/* 某一天的筹码统计 */
function chipDayStats(ser, idx){
  var day = ser.days[idx], ch = day.chips, bins = ser.bins, w = ser.width, lo = ser.lo, i;
  var avg = 0, profit = 0, px = day.c;
  for(i = 0; i < bins; i++){
    var p = lo + (i + 0.5) * w;
    avg += p * ch[i];
    if(p <= px + 1e-9) profit += ch[i];
  }
  var acc = 0, p5 = null, p95 = null;
  for(i = 0; i < bins; i++){
    acc += ch[i];
    var p2 = lo + (i + 0.5) * w;
    if(p5 === null && acc >= 0.05) p5 = p2;
    if(acc >= 0.95){ p95 = p2; break; }
  }
  return {
    d:day.d, px:px, avg:avg, p5:p5, p95:p95, profit:profit,
    conc:(p5 !== null && p95 !== null) ? (p95 - p5) / (p95 + p5) * 100 : null
  };
}

/* ==================== 筹码视图（演变热力图 / 单日分布） ==================== */
var CHIP_MODE = 'evolve';
var chipSel = -1;                 /* -1 = 最新一天 */
var chipHmKey = '', chipHmCv = null;
var chipRaf = null;

function drawChips(st){
  var e = cardEls;
  if(!e || !e.cvChip) return;
  var sc = setupCanvas(e.cvChip);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var ser = st.chipSeries;
  if(!ser){
    if(st.kLoading !== 'day' && !(st.kCache && st.kCache.day)) ensureKlineData(st, 'day');
    ctx.fillStyle = '#9aa3b0';
    ctx.font = '12px "Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var msg = st.kLoading === 'day' ? '筹码计算中…'
      : (st.kCache && st.kCache.day ? '该标的换手率数据不足，暂不支持筹码分布' : '筹码数据不足（需日K）');
    ctx.fillText(msg, W / 2, H / 2);
    ctx.textAlign = 'left';
    return;
  }
  if(W < 160 || H < 140) return;
  var n = ser.days.length;
  var idx = chipSel < 0 ? n - 1 : Math.max(0, Math.min(n - 1, chipSel));
  var stt = chipDayStats(ser, idx);

  /* KPI 跟随游标 */
  if(e.chipProfit){
    e.chipProfit.textContent = (stt.profit * 100).toFixed(1) + '%';
    e.chipProfit.className = stt.profit >= 0.9 ? 'hot' : (stt.profit <= 0.1 ? 'cold' : '');
  }
  if(e.chipAvg) e.chipAvg.textContent = stt.avg.toFixed(2);
  if(e.chip90) e.chip90.textContent = (stt.p5 === null || stt.p95 === null) ? '--' : stt.p5.toFixed(2) + '~' + stt.p95.toFixed(2);
  if(e.chipConc) e.chipConc.textContent = stt.conc === null ? '--' : stt.conc.toFixed(1) + '%';
  if(e.chipNote){
    var tail = (idx === n - 1) ? '（最新）' : '';
    e.chipNote.textContent = CHIP_MODE === 'evolve'
      ? stt.d + tail + ' · 近120个交易日 · 颜色越深＝该价位筹码越集中'
      : stt.d + tail + ' · 红＝获利 蓝＝套牢 · 横轴为筹码占比';
  }
  if(CHIP_MODE === 'evolve') drawChipEvolve(ctx, W, H, ser, idx, st);
  else drawChipDist(ctx, W, H, ser, idx, st);
}

/* ---- 演变：日期 × 价格 的筹码热力图 + 价格线 ---- */
function drawChipEvolve(ctx, W, H, ser, idx, st){
  var padL = 42, padR = 56, padT = 10, padB = 18;
  var cw = W - padL - padR, chH = H - padT - padB;
  var n = ser.days.length;
  var t0 = Math.max(0, n - 120), cnt = n - t0;
  var lo = ser.lo, hi = ser.hi, bins = ser.bins;
  var X = function(t){ return padL + ((t - t0) / Math.max(1, cnt - 1)) * cw; };
  var Y = function(p){ return padT + (1 - (p - lo) / (hi - lo)) * chH; };
  var colW = Math.max(1, cw / Math.max(1, cnt));
  var binH = chH / bins;
  var DEN = 0.09;                       /* 固定色阶：单档占总筹码 7.5% 即最深 */

  var key = [ser.days.length, bins, W, H, t0].join('|');
  if(chipHmKey !== key || !chipHmCv){
    var cv = document.createElement('canvas');
    var dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    var c2 = cv.getContext('2d');
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    for(var t = t0; t < n; t++){
      var day = ser.days[t], x = X(t) - colW / 2;
      for(var i = 0; i < bins; i++){
        var v = day.chips[i];
        if(!(v > 0.0004)) continue;
        var a = Math.pow(Math.min(1, v / DEN), 1.55);
        if(a < 0.04) continue;
        c2.fillStyle = 'rgba(196,38,30,' + (a * 0.9).toFixed(3) + ')';
        c2.fillRect(x, padT + chH - (i + 1) * binH, colW + 0.4, binH + 0.4);
      }
    }
    chipHmKey = key; chipHmCv = cv;
  }
  ctx.drawImage(chipHmCv, 0, 0, W, H);

  /* 价格线 */
  ctx.beginPath();
  for(var t2 = t0; t2 < n; t2++){
    var y2 = Y(ser.days[t2].c);
    if(t2 === t0) ctx.moveTo(X(t2), y2); else ctx.lineTo(X(t2), y2);
  }
  ctx.strokeStyle = 'rgba(26,29,35,.72)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  /* 平均成本线（筹码重心随时间的漂移） */
  ctx.beginPath();
  for(var ta = t0; ta < n; ta++){
    var chs = ser.days[ta].chips, av = 0;
    for(var q = 0; q < bins; q++) av += (lo + (q + 0.5) * ser.width) * chs[q];
    var ya2 = Y(av);
    if(ta === t0) ctx.moveTo(X(ta), ya2); else ctx.lineTo(X(ta), ya2);
  }
  ctx.strokeStyle = 'rgba(214,158,20,.95)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  /* 价格轴 */
  ctx.font = '9px -apple-system,sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#b6bcc5';
  ctx.fillText(hi.toFixed(2), padL - 5, padT + 4);
  ctx.fillText(((hi + lo) / 2).toFixed(2), padL - 5, padT + chH / 2);
  ctx.fillText(lo.toFixed(2), padL - 5, padT + chH - 2);

  /* 时间轴 */
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  var prev = -99, lastQ3 = '';
  for(var t3 = t0; t3 < n; t3++){
    var ym = ser.days[t3].d.slice(0, 7);
    var mth3 = +ym.slice(5, 7);
    if(mth3 === 1 || mth3 === 4 || mth3 === 7 || mth3 === 10){
      var qk3 = ym.slice(0, 4) + '-' + mth3;
      if(qk3 === lastQ3) continue;
      lastQ3 = qk3;
      var x3 = X(t3);
      if(x3 - prev > 40){
        ctx.fillStyle = '#b0b7c1';
        ctx.fillText(ym.slice(2, 4) + '/' + ym.slice(5), x3, H - 5);
        prev = x3;
      }
    }
  }

  /* 游标 */
  var cx = X(idx);
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, padT + chH); ctx.stroke();
  ctx.strokeStyle = 'rgba(26,29,35,.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, padT + chH); ctx.stroke();
  var py = Y(ser.days[idx].c);
  ctx.fillStyle = '#1a1d23';
  ctx.beginPath(); ctx.arc(cx, py, 3, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(cx, py, 1.3, 0, 7); ctx.fill();

  /* 右侧标注 */
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '9px -apple-system,sans-serif';
  var up = py > padT + chH - 16;
  ctx.fillStyle = '#1a1d23';
  ctx.fillText('收', padL + cw + 4, py + (up ? -15 : -6));
  ctx.fillStyle = '#4a5260';
  ctx.fillText(ser.days[idx].c.toFixed(2), padL + cw + 4, py + (up ? -6 : 5));
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(214,158,20,.95)';
  ctx.fillRect(W - 58, padT + 7, 9, 2);
  ctx.fillStyle = '#9b7a10';
  ctx.fillText('平均成本', W - 6, padT + 8);
}

/* ---- 分布：单日横条（横轴固定刻度） ---- */
function drawChipDist(ctx, W, H, ser, idx, st){
  var day = ser.days[idx], bins = ser.bins, lo = ser.lo, hi = ser.hi, wd = ser.width, i;
  var px = (idx === ser.days.length - 1 && st.quote) ? num(st.quote.f43) : day.c;
  var mx = 0;
  for(i = 0; i < bins; i++) if(day.chips[i] > mx) mx = day.chips[i];
  var AX = mx > 0.20 ? 0.30 : 0.20;
  var padL = 42, padR = 54, padT = 9, padB = 20;
  var cw = W - padL - padR, chH = H - padT - padB, bw = chH / bins;
  var Y = function(p){ return padT + (1 - (p - lo) / (hi - lo)) * chH; };
  var Xv = function(v){ return padL + v / AX * cw; };

  var stt = chipDayStats(ser, idx);
  if(stt.p5 !== null && stt.p95 !== null){
    ctx.fillStyle = 'rgba(37,99,235,.055)';
    ctx.fillRect(padL, Y(stt.p95), cw, Y(stt.p5) - Y(stt.p95));
  }
  ctx.font = '9px -apple-system,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  var tv = 0;
  for(; tv <= AX + 1e-9; tv += 0.05){
    var gx = Xv(tv);
    ctx.strokeStyle = tv === 0 ? '#e3e7ec' : '#f1f3f6';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(gx + .5, padT); ctx.lineTo(gx + .5, padT + chH); ctx.stroke();
    ctx.fillStyle = '#c2c8d0';
    ctx.fillText(Math.round(tv * 100) + '%', gx, H - 6);
  }
  for(i = 0; i < bins; i++){
    var v = day.chips[i];
    if(!(v > 0)) continue;
    var len = v / AX * cw;
    var yTop = padT + (1 - (i + 1) / bins) * chH;
    var isProfit = (lo + (i + 0.5) * wd) <= px + 1e-9;
    ctx.fillStyle = isProfit ? 'rgba(229,67,45,.60)' : 'rgba(108,138,178,.52)';
    ctx.fillRect(padL, yTop, Math.max(1, len), Math.max(1, bw - 0.7));
    var pv0 = i > 0 ? day.chips[i - 1] : 0, pv1 = i < bins - 1 ? day.chips[i + 1] : 0;
    if(v >= pv0 && v > pv1 && len > 58 && bw > 2){
      ctx.fillStyle = isProfit ? '#a8311f' : '#55688a';
      ctx.font = 'bold 9px -apple-system,sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText((v * 100).toFixed(1) + '%', padL + len + 3, yTop + bw / 2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    }
  }
  /* 成本线 */
  var ya = Y(stt.avg);
  ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(217,164,4,.85)';
  ctx.beginPath(); ctx.moveTo(padL, ya); ctx.lineTo(padL + cw, ya); ctx.stroke();
  /* 参考价线 */
  var yp = Y(Math.max(lo, Math.min(hi, px)));
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(26,29,35,.55)';
  ctx.beginPath(); ctx.moveTo(padL, yp); ctx.lineTo(padL + cw, yp); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#1a1d23';
  ctx.beginPath(); ctx.arc(padL, yp, 2.4, 0, 7); ctx.fill();

  /* 图例 */
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = '9px -apple-system,sans-serif';
  var lgx = W - padR - 96, lgy = padT + 5;
  ctx.fillStyle = 'rgba(229,67,45,.60)'; ctx.fillRect(lgx, lgy - 3, 7, 7);
  ctx.fillStyle = '#8b939e'; ctx.fillText('获利', lgx + 10, lgy);
  ctx.fillStyle = 'rgba(108,138,178,.52)'; ctx.fillRect(lgx + 40, lgy - 3, 7, 7);
  ctx.fillStyle = '#8b939e'; ctx.fillText('套牢', lgx + 50, lgy);

  /* 右侧标注 */
  var upTag = yp > padT + chH - 16;
  ctx.fillStyle = '#1a1d23';
  ctx.fillText('收', padL + cw + 4, yp + (upTag ? -15 : -6));
  ctx.fillStyle = '#4a5260';
  ctx.fillText(px.toFixed(2), padL + cw + 4, yp + (upTag ? -6 : 5));
  ctx.fillStyle = '#b58a00';
  ctx.fillText('本', padL + cw + 4, ya - 6);
  ctx.fillStyle = '#9b7a10';
  ctx.fillText(stt.avg.toFixed(2), padL + cw + 4, ya + 5);

  /* 左侧价格刻度 */
  ctx.textAlign = 'right'; ctx.fillStyle = '#b6bcc5'; ctx.font = '9px -apple-system,sans-serif';
  ctx.fillText(hi.toFixed(2), padL - 5, padT + 4);
  ctx.fillText(((hi + lo) / 2).toFixed(2), padL - 5, padT + chH / 2);
  ctx.fillText(lo.toFixed(2), padL - 5, padT + chH - 2);
}

/* 游标交互 */
function chipBindHover(){
  var e = cardEls;
  if(!e || !e.chipBody || e.chipBody._cb) return;
  e.chipBody._cb = 1;
  function pick(ev){
    var st = activeSt();
    if(!st || !st.chipSeries) return;
    var ser = st.chipSeries;
    var r = e.cvChip.getBoundingClientRect();
    var mx = ev.clientX - r.left;
    var padL = 42, padR = 56;
    var cw = r.width - padL - padR;
    var n = ser.days.length, t0 = Math.max(0, n - 250), cnt = n - t0;
    var t = t0 + Math.round((mx - padL) / cw * (cnt - 1));
    t = Math.max(t0, Math.min(n - 1, t));
    chipSel = (t >= n - 1) ? -1 : t;
    if(!chipRaf) chipRaf = requestAnimationFrame(function(){ chipRaf = null; drawChips(activeSt()); });
  }
  e.chipBody.addEventListener('mousedown', function(ev){ e.chipBody._drag = 1; pick(ev); });
  e.chipBody.addEventListener('mousemove', function(ev){ if(e.chipBody._drag) pick(ev); });
  window.addEventListener('mouseup', function(){ e.chipBody._drag = 0; });
  e.chipBody.addEventListener('touchstart', function(ev){ pick(ev.touches[0]); }, {passive:true});
  e.chipBody.addEventListener('touchmove', function(ev){ pick(ev.touches[0]); }, {passive:true});
}


function heatBindHover(){
  var e = cardEls;
  if(!e || !e.heatBody || e.heatBody._hb) return;
  e.heatBody._hb = 1;
  e.heatBody.addEventListener('mousemove', function(ev){
    var g = HEAT.geo;
    if(!g) return;
    var r = e.cvHeat.getBoundingClientRect();
    var idx = Math.round(g.start + (ev.clientX - r.left - g.padL) / g.cw * (g.m - 1));
    idx = Math.max(g.start, Math.min(g.end, idx));
    if(idx === heatHov) return;
    heatHov = idx;
    if(!heatRaf) heatRaf = requestAnimationFrame(function(){ heatRaf = null; var s = activeSt(); if(s) drawHeat(s); });
  });
  e.heatBody.addEventListener('click', function(){
    var st = activeSt();
    if(!st || HEAT.loading) return;
    if(HEAT.ser && HEAT.code === st.cfg.code) return;
    HEAT.failCode = ''; HEAT.failAt = 0;
    ensureHeat(st);
  });
  e.heatBody.addEventListener('mouseleave', function(){
    if(heatHov === -1) return;
    heatHov = -1;
    if(e.heatTip) e.heatTip.classList.remove('show');
    var s = activeSt(); if(s) drawHeat(s);
  });
}
