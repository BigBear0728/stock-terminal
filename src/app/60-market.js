/* ==================== 指数顶栏（所有视图共用） ==================== */
function buildIndexBar(){
  var bar = $('#indexBar');
  bar.innerHTML = INDEXES.filter(function(ix){ return ix.top; }).map(function(ix){
    return '<div class="index-item" data-ix="' + ix.secid + '">' +
      '<span class="idx-name">' + ix.name + '</span>' +
      '<span class="idx-val flat">--</span>' +
      '<span class="idx-pct flat">--</span></div>';
  }).join('');
}
function updateIndexBar(){
  INDEXES.forEach(function(ix){
    var st = state.indexes[ix.secid];
    if(!st.data) return;
    var item = document.querySelector('[data-ix="' + ix.secid + '"]');
    if(!item) return;
    var now = num(st.data.f43), pct = num(st.data.f170);
    var c = clsOf(pct, 0);
    var arrow = pct > 0 ? '↑' : (pct < 0 ? '↓' : '');
    var vEl = item.querySelector('.idx-val'), pEl = item.querySelector('.idx-pct');
    vEl.textContent = fmt(now);
    vEl.className = 'idx-val ' + c;
    pEl.textContent = arrow + fmtPct(pct);
    pEl.className = 'idx-pct ' + c;
  });
}

/* ==================== 大盘概览 V2 ====================
   数据源：腾讯 / 新浪 / 东财公开接口
   · 指数分时：腾讯 minute；指数日K：东财 kline（含成交额）→ 腾讯 / 新浪兜底
   · 涨跌分布 / 涨停池 / 炸板池：东财 push2ex
   · 板块行情：新浪行业 / 概念板块脚本（稳定的 GBK 脚本，全量一次到位）
   · 板块 5日 / 20日 / 轮动：本地按交易日积累板块日快照 + 当日采样，随使用自动变全
   · 两市资金流：东财指数资金流日线（沪 + 深 合并）
   · 两融：东财数据中心 T-1
   ====================================================== */
var MK = {
  built:false, open:false, sel:'1.000001', mode:'trend',
  trends:{}, trendAt:0, trendBusy:false,
  klines:{}, klineAt:0, klineBusy:{}, trendRead:{},
  breadth:null, breadthAt:0, breadthBusy:false,
  pools:null, poolAt:0, poolBusy:false, poolFail:false, poolTab:'up',
  boards:null, boardAt:0, boardBusy:false, boardFail:false, boardKind:'ind', boardSort:'pct',
  boardHist:null, histAt:0,
  boardSnap:{ ind:{}, con:{} }, boardSnapDate:'', snapAt:0,
  rotKind:'ind', rotView:'scatter', rotPts:[], rotYKey:'delta', rotYLabel:'较采样起点',
  rotHover:-1, rotRects:[], heatRects:[], rotRaf:null,
  flow:null, flowAt:0, flowBusy:false, flowDays:5,
  pulse:[], pulseAt:0,
  margin:null, marginAt:0,
  turnoverPrev:null, turnoverPrevAt:0, turnoverLast:0, turnoverSaveAt:0,
  cacheAt:0, cacheSaveAt:0,
  hoverIdx:-1, raf:null
};
var BD = { open:false, code:'', name:'', kind:'', pct:null, count:0, list:null, sort:'up', filter:'', loading:false, d5:null, d20:null, delta:null };
var MK_SEL_KEY = 'dp_mk_sel_v2';
var MK_PREF_KEY = 'dp_mk_pref_v2';
var MK_CACHE_KEY = 'dp_mk_cache_v2';
var MK_HIST_KEY = 'dp_mk_board_hist_v1';
var MK_SNAP_KEY = 'dp_mk_board_snap_v1';
var MK_PULSE_KEY = 'dp_mk_pulse_v2';
var MK_TURN_KEY = 'dp_mk_turnover_v1';
var MK_FLOW_KEY = 'dp_mk_flow_v2';
var MK_MARGIN_KEY = 'dp_mk_margin_v2';
var MK_HIST_DAYS = 25;
var MK_CON_BAD = /(融资融券|沪股通|深股通|港股通|MSCI|标准普尔|富时罗素|标普|机构重仓|基金重仓|QFII|社保重仓|券商重仓|信托重仓|保险重仓|证金持股|汇金持股|昨日涨停|昨日连板|昨日触板|昨日首板|昨日炸板|次新股|注册制次新|百元股|低价股|破净股|高送转|预盈预增|预亏预减|送转预期|ST股|举牌|AB股|AH股|GDR|转债标的|沪深300|中证500|中证1000|中证A50|中证A500|A500|上证50|上证180|上证380|深成500|创业板综|深证100|深证成指|上证指数|创业板指|科创50|北证50|富时|标普|央视50|东方财富热股|热股|权重股|超级品牌|茅指数|宁组合)/;

/* ---------- 小工具 ---------- */
function mkSetHTML(el, html){
  if(!el) return false;
  if(el.__mkh === html) return false;
  el.__mkh = html; el.innerHTML = html; return true;
}
function mkLoad(key, def){
  try{ var v = JSON.parse(localStorage.getItem(key)); return v == null ? def : v; }catch(e){ return def; }
}
function mkSave(key, val){
  try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){}
}
function mkDateStr(d){
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function mkFetchTimeout(url, ms){
  var ctl = window.AbortController ? new AbortController() : null;
  var timer = 0;
  if(ctl) timer = setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, ms || 8000);
  return fetch(url, ctl ? { signal:ctl.signal } : undefined).then(function(r){
    if(timer) clearTimeout(timer);
    if(!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }, function(err){
    if(timer) clearTimeout(timer);
    throw err;
  });
}
function mkPulseIdx(hm){
  var p = String(hm || '').split(':');
  var h = parseInt(p[0], 10), m = parseInt(p[1], 10);
  if(isNaN(h) || isNaN(m)) return 0;
  var mins = h * 60 + m;
  if(mins <= 570) return 0;
  if(mins <= 690) return mins - 570;
  if(mins < 780) return 120;
  if(mins <= 900) return 120 + (mins - 780);
  return 240;
}

/* ---------- 偏好 / 初始状态 ---------- */
(function(){
  try{
    var s = localStorage.getItem(MK_SEL_KEY) || localStorage.getItem('dp_mk_sel');
    for(var i = 0; i < INDEXES.length; i++){ if(INDEXES[i].secid === s) MK.sel = s; }
    var d = JSON.parse(localStorage.getItem(MK_PREF_KEY) || '{}');
    if(d.boardKind === 'ind' || d.boardKind === 'con') MK.boardKind = d.boardKind;
    if(d.rotKind === 'ind' || d.rotKind === 'con') MK.rotKind = d.rotKind;
    if(d.rotView === 'scatter' || d.rotView === 'heat') MK.rotView = d.rotView;
    if(d.boardSort) MK.boardSort = d.boardSort;
    if(d.pool === 'up' || d.pool === 'down' || d.pool === 'broken') MK.poolTab = d.pool;
    if(d.flowDays === 10) MK.flowDays = 10;
  }catch(e){}
})();
function mkSavePref(){
  try{
    localStorage.setItem(MK_PREF_KEY, JSON.stringify({
      boardKind:MK.boardKind, rotKind:MK.rotKind, rotView:MK.rotView,
      boardSort:MK.boardSort, pool:MK.poolTab, flowDays:MK.flowDays
    }));
  }catch(e){}
}
function mkIndexOf(secid){
  for(var i = 0; i < INDEXES.length; i++){ if(INDEXES[i].secid === secid) return INDEXES[i]; }
  return INDEXES[0];
}

/* ==================== 区块一：指数卡片 ==================== */
function mkBuildCards(){
  if(MK.built) return;
  var box = $('#mkCards');
  if(!box) return;
  box.innerHTML = INDEXES.map(function(ix){
    return '<div class="mk-card' + (ix.secid === MK.sel ? ' active' : '') + '" data-mk="' + ix.secid + '" title="点击查看 ' + ix.name + ' 分时 / 日K">' +
      '<div class="mk-card-top"><span class="nm">' + ix.name + '</span><em class="pct flat">--</em></div>' +
      '<div class="mk-card-val"><b>--</b><i>--</i></div>' +
      '<canvas class="mk-spark"></canvas>' +
      '<div class="mk-card-foot"><span class="ft-amt">成交 --</span><span class="ft-amp">振幅 --</span></div>' +
    '</div>';
  }).join('');
  box.addEventListener('click', function(ev){
    var card = ev.target.closest ? ev.target.closest('.mk-card') : null;
    if(card) mkSelect(card.getAttribute('data-mk'));
  });
  MK.built = true;
}
function updateMkCards(){
  INDEXES.forEach(function(ix){
    var card = document.querySelector('#mkCards .mk-card[data-mk="' + ix.secid + '"]');
    if(!card) return;
    var q = state.indexes[ix.secid] && state.indexes[ix.secid].data;
    if(!q) return;
    var px = num(q.f43), pct = num(q.f170), chg = num(q.f169), pre = num(q.f60);
    var pctEl = card.querySelector('.pct');
    if(pctEl){
      setText(pctEl, fmtPct(pct));
      setCls(pctEl, 'pct ' + clsOf(pct, 0));
    }
    var valEl = card.querySelector('.mk-card-val b');
    var chgEl = card.querySelector('.mk-card-val i');
    if(valEl) setText(valEl, fmt(px));
    if(chgEl){ setText(chgEl, (chg > 0 ? '+' : '') + fmt(chg)); setCls(chgEl, clsOf(chg, 0)); }
    var amtEl = card.querySelector('.ft-amt');
    var ampEl = card.querySelector('.ft-amp');
    var hi = num(q.f44), lo = num(q.f45);
    var amp = (pre > 0 && hi !== null && lo !== null) ? (hi - lo) / pre * 100 : null;
    if(amtEl) setText(amtEl, '成交 ' + (num(q.f48) ? fmtMoney(num(q.f48)) : '--'));
    if(ampEl) setText(ampEl, '振幅 ' + (amp === null ? '--' : amp.toFixed(2) + '%'));
  });
  var q = state.indexes[MK.sel] && state.indexes[MK.sel].data;
  var qe = $('#mkQuote');
  if(q && qe){
    setText(qe, fmt(q.f43) + '  ' + fmtPct(q.f170));
    setCls(qe, 'mk-quote ' + clsOf(q.f170, 0));
  }
  var stats = $('#mkChartStats');
  if(stats){
    var html = q ? (
      '<span><i>今开</i><b class="' + clsOf(num(q.f46), num(q.f60)) + '">' + fmt(num(q.f46)) + '</b></span>' +
      '<span><i>最高</i><b class="' + clsOf(num(q.f44), num(q.f60)) + '">' + fmt(num(q.f44)) + '</b></span>' +
      '<span><i>最低</i><b class="' + clsOf(num(q.f45), num(q.f60)) + '">' + fmt(num(q.f45)) + '</b></span>' +
      '<span><i>成交额</i><b>' + (num(q.f48) ? fmtMoney(num(q.f48)) + '元' : '--') + '</b></span>' +
      '<span><i>振幅</i><b>' + (num(q.f171) ? fmt(num(q.f171)) + '%' : '--') + '</b></span>'
    ) : '';
    if(stats.__t !== html){ stats.__t = html; stats.innerHTML = html; }
  }
  var t = $('#mkTime');
  if(t) t.textContent = state.lastTick ? ('更新 ' + clockStr(new Date(state.lastTick))) : '--';
  var dot = $('#mkDot');
  if(dot) dot.className = 'status-dot' + (state.lastOkAt && Date.now() - state.lastOkAt < 6000 ? ' on' : '');
}

/* ==================== 区块二：指数分时 / 日K / 趋势解读 ==================== */
function mkSelect(secid){
  if(!secid) return;
  MK.sel = secid;
  try{ localStorage.setItem(MK_SEL_KEY, secid); }catch(e){}
  MK.hoverIdx = -1;
  document.querySelectorAll('#mkCards .mk-card').forEach(function(c){
    c.classList.toggle('active', c.getAttribute('data-mk') === secid);
  });
  var ix = mkIndexOf(secid);
  setText($('#mkChartTitle'), ix.name);
  setText($('#mkChartCode'), ix.secid.split('.')[1]);
  updateMkCards();
  if(!MK.trends[secid] || Date.now() - MK.trends[secid].at > 120000) mkLoadTrend(ix);
  mkFetchKlineSel(false);
  renderTrendRead();
  drawMkChart();
  mkTickTipHide();
}
function mkLoadTrend(ix){
  mkFetchTrend(ix).then(function(d){
    if(d) MK.trends[ix.secid] = d;
  }).catch(function(){}).then(function(){
    mkDrawSparks();
    if(MK.open) drawMkChart();
  });
}
function mkFetchTrend(ix){
  return fetchTX('https://ifzq.gtimg.cn/appstock/app/minute/query?code=' + ix.tx + '&_var=__VAR__').then(function(tx){
    if(!tx) throw new Error('bad trend');
    var pts = parseTencentTrends(tx, ix.tx);
    if(!pts) throw new Error('empty trend');
    var pre = null;
    try{ pre = parseFloat(tx.data[ix.tx].qt[ix.tx][4]); }catch(e){}
    return { points:pts, preClose:pre, at:Date.now() };
  });
}
function mkLoadTrendAll(){
  if(MK.trendBusy) return;
  MK.trendBusy = true;
  var jobs = INDEXES.map(function(ix, i){
    return new Promise(function(res){
      setTimeout(function(){
        mkFetchTrend(ix).then(function(d){
          if(d) MK.trends[ix.secid] = d;
        }).catch(function(){}).then(res);
      }, i * 160);   /* 错峰发出，避免 9 个脚本同时打满连接 */
    });
  });
  Promise.all(jobs).then(function(){
    MK.trendBusy = false;
    MK.trendAt = Date.now();
    mkDrawSparks();
    if(MK.open) drawMkChart();
  });
}
/* 指数日K：东财 kline（带成交额）→ 腾讯前复权 → 新浪 */
function mkFetchIndexKlineEM(ix){
  var url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + ix.secid
    + '&ut=' + EM_UT + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'
    + '&klt=101&fqt=1&end=20500101&lmt=250';
  return mkFetchTimeout(url, 8000).then(function(d){
    var kl = d && d.data && d.data.klines;
    if(!kl || kl.length < 20) throw new Error('em kline empty');
    var arr = [];
    for(var i = 0; i < kl.length; i++){
      var a = kl[i].split(',');
      if(a.length < 11) continue;
      var o = num(a[1]), c = num(a[2]), h = num(a[3]), l = num(a[4]);
      if(!(o > 0) || !(c > 0)) continue;
      arr.push({ d:a[0], o:o, c:c, h:h, l:l, v:num(a[5]) || 0, amt:num(a[6]) || 0,
        pct:num(a[8]), chg:num(a[9]), turn:num(a[10]) || 0 });
    }
    if(arr.length < 20) throw new Error('em kline short');
    attachIndicators(arr);
    return arr;
  });
}
function fetchSinaIndexKline(sym, count){
  return new Promise(function(resolve, reject){
    var cb = '__idxk' + (++seq);
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ finish(null); }, 8000);
    function finish(rows){
      if(settled) return;
      settled = true;
      clearTimeout(timer);
      try{ s.remove(); }catch(e){}
      try{ delete window[cb]; }catch(e2){ window[cb] = undefined; }
      if(!rows || !rows.length){ reject(new Error('sina kline')); return; }
      var arr = [];
      for(var i = 0; i < rows.length; i++){
        var r = rows[i];
        var o = parseFloat(r.open), c = parseFloat(r.close), h = parseFloat(r.high), l = parseFloat(r.low), v = parseFloat(r.volume);
        if(!(o > 0) || !(c > 0)) continue;
        arr.push({ d:r.day, o:o, c:c, h:h, l:l, v:v || 0, amt:c * (v || 0), pct:null, turn:0 });
      }
      if(!arr.length){ reject(new Error('sina kline empty')); return; }
      for(var j = 1; j < arr.length; j++) arr[j].pct = arr[j - 1].c ? (arr[j].c / arr[j - 1].c - 1) * 100 : null;
      attachIndicators(arr);
      resolve(arr);
    }
    s.onload = function(){ finish(window[cb]); };
    s.onerror = function(){ finish(null); };
    s.src = 'https://quotes.sina.cn/cn/api/jsonp_v2.php/var%20' + cb +
      '=/CN_MarketDataService.getKLineData?symbol=' + sym + '&scale=240&ma=no&datalen=' + (count || 250) +
      '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
function mkFetchKline(ix){
  return mkFetchIndexKlineEM(ix).catch(function(){
    return fetchTX('https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + ix.tx + ',day,,,250,qfq&_var=__VAR__').then(function(tx){
      var arr = tx ? parseTencentKline(tx, ix.tx, 0, 'day') : null;
      if(arr && arr.length >= 20) return arr;
      return fetchSinaIndexKline(ix.tx, 250).catch(function(){ return arr; });
    });
  });
}
function mkFetchKlineSel(force){
  var secid = MK.sel, now = Date.now();
  var c = MK.klines[secid];
  if(!force && c && now - c.at < 300000) return;
  if(MK.klineBusy[secid]) return;
  MK.klineBusy[secid] = true;
  mkFetchKline(mkIndexOf(secid)).then(function(arr){
    if(arr && arr.length){
      MK.klines[secid] = { arr:arr, at:Date.now() };
      MK.klineAt = Date.now();
    }
  }).catch(function(){}).then(function(){
    MK.klineBusy[secid] = false;
    if(MK.open && MK.sel === secid){
      renderTrendRead();
      if(MK.mode === 'day') drawMkChart();
    }
  });
}
/* 趋势解读：由指数日K计算均线排列 / MACD / RSI / 区间涨跌 / 支撑压力 */
function mkTrendReadOf(secid){
  var arr = MK.klines[secid] && MK.klines[secid].arr;
  if(!arr || arr.length < 30) return null;
  var q = state.indexes[secid] && state.indexes[secid].data;
  var L = arr.length - 1, last = arr[L];
  var closes = arr.map(function(k){ return k.c; });
  var close = (q && num(q.f43)) || last.c;
  var ma5 = last.ma5, ma10 = last.ma10, ma20 = last.ma20, ma60 = last.ma60;
  var macd = calcMACD(closes, 12, 26, 9);
  var rsi = calcRSI(closes, 14);
  var dif = macd.dif[L], dea = macd.dea[L], hist = macd.macd[L], prevHist = macd.macd[L - 1];
  var rsi14 = rsi[L];
  var p20 = L >= 20 ? (close / closes[L - 20] - 1) * 100 : null;
  var p60 = L >= 60 ? (close / closes[L - 60] - 1) * 100 : null;
  var score = 50, maState = '均线纠缠', maCls = 'flat';
  if(ma5 && ma10 && ma20){
    if(close > ma5 && ma5 > ma10 && ma10 > ma20 && (!ma60 || ma20 > ma60)){ maState = '多头排列'; maCls = 'up'; score += 18; }
    else if(close < ma5 && ma5 < ma10 && ma10 < ma20 && (!ma60 || ma20 < ma60)){ maState = '空头排列'; maCls = 'down'; score -= 18; }
    else {
      var above20 = close >= ma20;
      maState = above20 ? '站上 MA20' : '跌破 MA20';
      maCls = above20 ? 'up' : 'down';
      score += above20 ? 8 : -8;
    }
  }
  var macdState = dif > dea ? 'MACD 多头' : 'MACD 空头';
  var macdCls = dif > dea ? 'up' : 'down';
  score += dif > dea ? 10 : -10;
  score += hist > prevHist ? 4 : -4;
  var rsiState = 'RSI 中性', rsiCls = 'flat';
  if(rsi14 !== null && rsi14 !== undefined){
    if(rsi14 >= 70){ rsiState = 'RSI 超买'; rsiCls = 'down'; score -= 8; }
    else if(rsi14 <= 30){ rsiState = 'RSI 超卖'; rsiCls = 'up'; score += 8; }
    else if(rsi14 >= 55){ rsiState = 'RSI 偏强'; rsiCls = 'up'; }
    else if(rsi14 <= 45){ rsiState = 'RSI 偏弱'; rsiCls = 'down'; }
  }
  if(p20 !== null){ if(p20 > 3) score += 6; else if(p20 < -3) score -= 6; }
  score = Math.max(0, Math.min(100, Math.round(score)));
  var label = score >= 72 ? '强势上行' : (score >= 58 ? '震荡偏多' : (score >= 42 ? '震荡整理' : (score >= 28 ? '震荡偏空' : '弱势下行')));
  var cls = score >= 58 ? 'up' : (score <= 42 ? 'down' : 'flat');
  var hi20 = -Infinity, lo20 = Infinity;
  for(var i = Math.max(0, L - 19); i <= L; i++){
    if(arr[i].h > hi20) hi20 = arr[i].h;
    if(arr[i].l < lo20) lo20 = arr[i].l;
  }
  return { score:score, label:label, cls:cls, maState:maState, maCls:maCls, macdState:macdState, macdCls:macdCls,
    rsi14:rsi14, rsiState:rsiState, rsiCls:rsiCls, p20:p20, p60:p60, ma20:ma20, hi20:hi20, lo20:lo20, close:close };
}
function renderTrendRead(){
  var box = $('#mkTrendRead');
  if(!box) return;
  var r = mkTrendReadOf(MK.sel);
  if(!r){
    mkSetHTML(box, '<span class="tr-wait">趋势解读加载中…</span>');
    return;
  }
  var chip = function(cls, txt){
    return '<span class="tr-chip ' + cls + '">' + txt + '</span>';
  };
  var html =
    '<div class="tr-main"><span>趋势评分</span><b class="' + r.cls + '">' + r.score + '</b>' +
      '<em class="' + r.cls + '">' + r.label + '</em>' +
      '<i class="tr-bar"><u class="' + r.cls + '" style="width:' + r.score + '%"></u></i></div>' +
    '<div class="tr-chips">' +
      chip(r.maCls, r.maState) +
      chip(r.macdCls, r.macdState) +
      chip(r.rsiCls, r.rsiState + (r.rsi14 === null || r.rsi14 === undefined ? '' : ' ' + r.rsi14.toFixed(1))) +
      (r.p20 === null ? '' : chip(clsOf(r.p20, 0), '20日 ' + fmtPct(r.p20))) +
      (r.p60 === null ? '' : chip(clsOf(r.p60, 0), '60日 ' + fmtPct(r.p60))) +
      (r.lo20 > 0 ? '<span class="tr-chip plain">20日区间 ' + fmt(r.lo20) + ' ~ ' + fmt(r.hi20) + '</span>' : '') +
    '</div>';
  mkSetHTML(box, html);
}
function mkDrawSparks(){
  INDEXES.forEach(function(ix){
    var card = document.querySelector('#mkCards .mk-card[data-mk="' + ix.secid + '"]');
    if(!card) return;
    var cv = card.querySelector('.mk-spark');
    var d = MK.trends[ix.secid];
    if(!cv || !d || !d.points || !d.points.length) return;
    var sc = setupCanvas(cv);
    if(!sc) return;
    var ctx = sc.ctx, W = sc.W, H = sc.H, pts = d.points, pre = d.preClose;
    var vals = pts.map(function(p){ return p.price; });
    if(pre) vals.push(pre);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if(!(hi > lo)) hi = lo + 0.01;
    var pad = 2;
    var X = function(i){ return pad + i / Math.max(1, pts.length - 1) * (W - pad * 2); };
    var Y = function(v){ return pad + (1 - (v - lo) / (hi - lo)) * (H - pad * 2); };
    var last = pts[pts.length - 1].price;
    var up = pre === null || pre === undefined ? true : last >= pre;
    var col = up ? '#e23b2e' : '#0a9d63';
    ctx.beginPath();
    ctx.moveTo(X(0), H);
    pts.forEach(function(p, i){ ctx.lineTo(X(i), Y(p.price)); });
    ctx.lineTo(X(pts.length - 1), H);
    ctx.closePath();
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, up ? 'rgba(226,59,46,.20)' : 'rgba(10,157,99,.20)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    pts.forEach(function(p, i){ if(i === 0) ctx.moveTo(X(i), Y(p.price)); else ctx.lineTo(X(i), Y(p.price)); });
    ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.stroke();
    if(pre){
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(148,163,184,.55)';
      ctx.beginPath(); ctx.moveTo(0, Y(pre)); ctx.lineTo(W, Y(pre)); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(X(pts.length - 1), Y(last), 1.8, 0, 7); ctx.fill();
  });
}
function mkTickTipHide(){
  var tip = $('#mkTip');
  if(tip) tip.classList.remove('show');
}
function mkShowTip(x, y, html){
  var tip = $('#mkTip');
  if(!tip) return;
  tip.innerHTML = html;
  tip.style.right = 'auto';
  tip.style.left = Math.max(6, x) + 'px';
  tip.style.top = Math.max(4, y) + 'px';
  tip.classList.add('show');
}
function mkBindHover(){
  var cv = $('#mkCanvas');
  if(!cv || cv._mkBound) return;
  cv._mkBound = 1;
  cv.addEventListener('mousemove', function(ev){
    var r = cv.getBoundingClientRect();
    var mx = ev.clientX - r.left;
    if(MK.mode === 'trend'){
      var d = MK.trends[MK.sel];
      if(!d || !d.points || !d.points.length) return;
      var padL = 44, padR = 58, cw = Math.max(10, r.width - padL - padR);
      var idx = Math.round((mx - padL) / cw * 240);
      idx = Math.max(0, Math.min(240, idx));
      var found = -1;
      for(var i = 0; i < d.points.length; i++){ if(d.points[i].idx === idx){ found = idx; break; } }
      MK.hoverIdx = found;
    } else {
      var arr = MK.klines[MK.sel] && MK.klines[MK.sel].arr;
      if(!arr || !arr.length) return;
      var n = Math.min(arr.length, 120), from = arr.length - n;
      var pL = 10, pR = 58, cw2 = Math.max(10, r.width - pL - pR);
      var i2 = Math.floor((mx - pL) / (cw2 / n));
      MK.hoverIdx = from + Math.max(0, Math.min(n - 1, i2));
    }
    if(MK.raf === null) MK.raf = requestAnimationFrame(function(){ MK.raf = null; drawMkChart(); });
  });
  cv.addEventListener('mouseleave', function(){
    MK.hoverIdx = -1;
    mkTickTipHide();
    drawMkChart();
  });
}
function drawMkChart(){
  var cv = $('#mkCanvas');
  if(!cv) return;
  if(MK.mode === 'trend') drawMkTrend(cv); else drawMkKline(cv);
}
function drawMkTrend(cv){
  var sc = setupCanvas(cv);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var d = MK.trends[MK.sel];
  if(!d || !d.points || !d.points.length){
    emptyChart(cv, '分时数据加载中…');
    if(!MK.trends[MK.sel]) mkLoadTrend(mkIndexOf(MK.sel));
    return;
  }
  var pts = d.points, pre = d.preClose;
  var padL = 44, padR = 58, padT = 16, padB = 28;
  var volH = Math.max(28, Math.round(H * 0.17));
  var chH = Math.max(40, H - padT - padB - volH - 10);
  var cw = Math.max(20, W - padL - padR);
  var vals = pts.map(function(p){ return p.price; });
  if(pre) vals.push(pre);
  var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
  var pad = (max - min) * 0.1 || Math.max(0.01, max * 0.002);
  var lo = min - pad, hi = max + pad;
  var X = function(idx){ return padL + idx / 240 * cw; };
  var Y = function(v){ return padT + (1 - (v - lo) / (hi - lo)) * chH; };
  ctx.font = '9.5px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'middle';
  for(var i = 0; i <= 4; i++){
    var y = padT + chH * i / 4;
    ctx.strokeStyle = i === 4 ? '#e3e7ec' : '#f1f3f6';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y + 0.5); ctx.lineTo(W - padR, y + 0.5); ctx.stroke();
    var v = hi - (hi - lo) * i / 4;
    if(pre){
      ctx.fillStyle = v >= pre ? 'rgba(226,59,46,.85)' : 'rgba(10,157,99,.85)';
      ctx.textAlign = 'right';
      ctx.fillText(fmtPct((v - pre) / pre * 100), padL - 6, y);
    }
    ctx.fillStyle = '#7f8a9a';
    ctx.textAlign = 'left';
    ctx.fillText(v.toFixed(2), W - padR + 7, y);
  }
  if(pre){
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(148,163,184,.7)';
    ctx.beginPath(); ctx.moveTo(padL, Y(pre)); ctx.lineTo(W - padR, Y(pre)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText('昨收 ' + pre.toFixed(2), padL + 4, Y(pre) - 8);
  }
  var last = pts[pts.length - 1].price;
  var up = pre === null || pre === undefined ? true : last >= pre;
  var col = up ? '#e23b2e' : '#0a9d63';
  ctx.beginPath();
  ctx.moveTo(X(pts[0].idx), padT + chH);
  pts.forEach(function(p){ ctx.lineTo(X(p.idx), Y(p.price)); });
  ctx.lineTo(X(pts[pts.length - 1].idx), padT + chH);
  ctx.closePath();
  var g = ctx.createLinearGradient(0, padT, 0, padT + chH);
  g.addColorStop(0, up ? 'rgba(226,59,46,.16)' : 'rgba(10,157,99,.16)');
  g.addColorStop(1, 'rgba(255,255,255,0.01)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  pts.forEach(function(p, i){ if(i === 0) ctx.moveTo(X(p.idx), Y(p.price)); else ctx.lineTo(X(p.idx), Y(p.price)); });
  ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
  /* 均价线 */
  ctx.beginPath();
  var avgStarted = false;
  pts.forEach(function(p){
    if(p.avg === null || p.avg === undefined) return;
    if(!avgStarted){ ctx.moveTo(X(p.idx), Y(p.avg)); avgStarted = true; }
    else ctx.lineTo(X(p.idx), Y(p.avg));
  });
  if(avgStarted){ ctx.strokeStyle = 'rgba(217,164,4,.85)'; ctx.lineWidth = 1; ctx.stroke(); }
  /* 成交量 */
  var maxV = 1;
  pts.forEach(function(p){ if(p.vol > maxV) maxV = p.vol; });
  var vy = H - padB, vTop = padT + chH + 10;
  pts.forEach(function(p){
    var h = Math.max(1, p.vol / maxV * (vy - vTop));
    ctx.fillStyle = p.price >= (pre || p.price) ? 'rgba(226,59,46,.34)' : 'rgba(10,157,99,.34)';
    ctx.fillRect(X(p.idx) - 0.5, vy - h, 1.4, h);
  });
  /* 时间轴 */
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#b6bcc5';
  [[0,'9:30'],[60,'10:30'],[120,'11:30/13:00'],[180,'14:00'],[240,'15:00']].forEach(function(t){
    ctx.fillText(t[1], X(t[0]), H - 7);
  });
  /* 最新点 */
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.arc(X(pts[pts.length - 1].idx), Y(last), 2.6, 0, 7); ctx.fill();
  /* 游标 */
  if(MK.hoverIdx >= 0){
    var hp = null;
    for(var j = 0; j < pts.length; j++){ if(pts[j].idx === MK.hoverIdx){ hp = pts[j]; break; } }
    if(hp){
      var hx = X(hp.idx), hy = Y(hp.price);
      ctx.strokeStyle = 'rgba(15,23,42,.32)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB); ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(hx, hy, 3, 0, 7); ctx.fill();
      mkShowTip(Math.min(W - 210, hx + 12), 8,
        '<span class="t">' + hp.t + '</span><b class="' + clsOf(hp.price, pre) + '">' + hp.price.toFixed(2) + ' ' + fmtPct(pre ? (hp.price - pre) / pre * 100 : null) + '</b>' +
        '<span class="t">均</span><b>' + (hp.avg ? hp.avg.toFixed(2) : '--') + '</b>' +
        '<span class="t">量</span><b>' + fmtVolShort(hp.vol) + '手</b>');
    }
  } else mkTickTipHide();
}
function drawMkKline(cv){
  var sc = setupCanvas(cv);
  if(!sc) return;
  var arrAll = MK.klines[MK.sel] && MK.klines[MK.sel].arr;
  if(!arrAll || !arrAll.length){
    emptyChart(cv, '日K加载中…');
    if(!MK.klineBusy[MK.sel]) mkFetchKlineSel();
    return;
  }
  var n = Math.min(arrAll.length, 120), from = arrAll.length - n;
  var arr = arrAll.slice(from);
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var padL = 10, padR = 58, padT = 16, padB = 26;
  var volH = Math.max(26, Math.round(H * 0.17));
  var chH = Math.max(40, H - padT - padB - volH - 8);
  var cw = Math.max(20, W - padL - padR);
  var lo = Infinity, hi = -Infinity;
  arr.forEach(function(k){
    if(k.l < lo) lo = k.l;
    if(k.h > hi) hi = k.h;
    ['ma5','ma10','ma20','ma60'].forEach(function(m){
      if(k[m] !== null && k[m] !== undefined){
        if(k[m] < lo) lo = k[m];
        if(k[m] > hi) hi = k[m];
      }
    });
  });
  var pad = (hi - lo) * 0.06 || 0.01;
  lo -= pad; hi += pad;
  var Y = function(v){ return padT + (1 - (v - lo) / (hi - lo)) * chH; };
  var bw = cw / n;
  var X = function(i){ return padL + (i + 0.5) * bw; };
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for(var g = 0; g <= 4; g++){
    var y = padT + chH * g / 4;
    ctx.strokeStyle = g === 4 ? '#e3e7ec' : '#f1f3f6';
    ctx.beginPath(); ctx.moveTo(padL, y + 0.5); ctx.lineTo(W - padR, y + 0.5); ctx.stroke();
    ctx.fillStyle = '#b6bcc5';
    ctx.fillText((hi - (hi - lo) * g / 4).toFixed(2), W - padR + 7, y);
  }
  var bodyW = Math.max(1, Math.min(9, bw * 0.62));
  arr.forEach(function(k, i){
    var x = X(i), up = k.c >= k.o;
    var c = up ? '#e23b2e' : '#0a9d63';
    ctx.strokeStyle = c; ctx.fillStyle = c;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, Y(k.h)); ctx.lineTo(x, Y(k.l)); ctx.stroke();
    var yO = Y(k.o), yC = Y(k.c);
    var top = Math.min(yO, yC), hgt = Math.max(1, Math.abs(yC - yO));
    ctx.fillRect(x - bodyW / 2, top, bodyW, hgt);
  });
  var maStyles = [['ma5','#f0a02f'], ['ma10','#3b82f6'], ['ma20','#a855f7'], ['ma60','#14b8a6']];
  maStyles.forEach(function(ms){
    ctx.beginPath(); var started = false;
    arr.forEach(function(k, i){
      var v = k[ms[0]];
      if(v === null || v === undefined) return;
      var x = X(i), y = Y(v);
      if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    if(started){ ctx.strokeStyle = ms[1]; ctx.lineWidth = 1; ctx.stroke(); }
  });
  /* 成交量 + 量均线 */
  var maxV = 1;
  arr.forEach(function(k){ if(k.v > maxV) maxV = k.v; });
  var vy = H - padB, vTop = padT + chH + 8;
  var vols = arr.map(function(k){ return k.v; });
  var vma5 = calcMA(vols, 5), vma10 = calcMA(vols, 10);
  arr.forEach(function(k, i){
    var h = Math.max(1, k.v / maxV * (vy - vTop));
    ctx.fillStyle = k.c >= k.o ? 'rgba(226,59,46,.34)' : 'rgba(10,157,99,.34)';
    ctx.fillRect(X(i) - bodyW / 2, vy - h, bodyW, h);
  });
  [[vma5,'rgba(240,160,47,.85)'], [vma10,'rgba(59,130,246,.8)']].forEach(function(vm){
    ctx.beginPath(); var started = false;
    arr.forEach(function(k, i){
      var v = vm[0][i];
      if(v === null || v === undefined) return;
      var x = X(i), y = vy - v / maxV * (vy - vTop);
      if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    if(started){ ctx.strokeStyle = vm[1]; ctx.lineWidth = 1; ctx.stroke(); }
  });
  /* 时间轴 */
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#b6bcc5';
  for(var t = 0; t <= 4; t++){
    var bi = Math.min(n - 1, Math.round((n - 1) * t / 4));
    ctx.fillText(String(arr[bi].d).slice(5), X(bi), H - 7);
  }
  /* 图例 */
  var lastK = arr[n - 1];
  ctx.font = '9.5px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  var lx = padL + 2;
  maStyles.forEach(function(ms){
    var txt = ms[0].toUpperCase() + ' ' + (lastK[ms[0]] === null || lastK[ms[0]] === undefined ? '--' : fmt(lastK[ms[0]]));
    ctx.fillStyle = ms[1];
    ctx.fillText(txt, lx, 2);
    lx += ctx.measureText(txt).width + 11;
  });
  /* 最新收盘虚线 */
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(15,23,42,.28)';
  ctx.beginPath(); ctx.moveTo(padL, Y(lastK.c)); ctx.lineTo(W - padR, Y(lastK.c)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = lastK.c >= lastK.o ? '#e23b2e' : '#0a9d63';
  var lab = lastK.c.toFixed(2);
  var tw = ctx.measureText(lab).width + 8;
  ctx.fillRect(W - padR + 2, Y(lastK.c) - 7, tw, 14);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(lab, W - padR + 6, Y(lastK.c));
  /* 游标 */
  if(MK.hoverIdx >= 0){
    var idx = MK.hoverIdx - from;
    if(idx >= 0 && idx < n){
      var k = arr[idx], hx = X(idx);
      ctx.strokeStyle = 'rgba(15,23,42,.3)';
      ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB); ctx.stroke();
      var pct = k.pct;
      mkShowTip(Math.min(W - 260, hx + 12), 8,
        '<span class="t">' + k.d + '</span><b class="' + clsOf(pct, 0) + '">' + fmtPct(pct) + '</b>' +
        '<span class="t">开</span><b>' + k.o.toFixed(2) + '</b><span class="t">高</span><b>' + k.h.toFixed(2) + '</b>' +
        '<span class="t">低</span><b>' + k.l.toFixed(2) + '</b><span class="t">收</span><b>' + k.c.toFixed(2) + '</b>' +
        '<span class="t">额</span><b>' + (k.amt ? fmtMoney(k.amt) + '元' : '--') + '</b>');
    }
  } else mkTickTipHide();
}

/* ==================== 区块三：市场温度 / 涨跌分布 / 情绪走势 ==================== */
function mkFetchBreadth(){
  return jsonp('https://push2ex.eastmoney.com/getTopicZDFenBu?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt', 0, 6000).then(function(r){
    var fen = (r && r.data && r.data.fenbu) || [], up = 0, flat = 0, down = 0;
    var bins = [
      { lb:'≤ -7',   up:0, down:0, cls:'down' },
      { lb:'-7~-5',  up:0, down:0, cls:'down' },
      { lb:'-5~-3',  up:0, down:0, cls:'down' },
      { lb:'-3~-1',  up:0, down:0, cls:'down' },
      { lb:'平盘',   up:0, down:0, cls:'flat' },
      { lb:'1~3',    up:0, down:0, cls:'up' },
      { lb:'3~5',    up:0, down:0, cls:'up' },
      { lb:'5~7',    up:0, down:0, cls:'up' },
      { lb:'≥ 7',    up:0, down:0, cls:'up' }
    ];
    fen.forEach(function(o){
      for(var k in o){
        var n = parseInt(k, 10), c = num(o[k]) || 0;
        if(n > 0) up += c;
        else if(n < 0) down += c;
        else flat += c;
        var bi;
        if(n <= -7) bi = 0;
        else if(n <= -5) bi = 1;
        else if(n <= -3) bi = 2;
        else if(n < 0) bi = 3;
        else if(n === 0) bi = 4;
        else if(n < 3) bi = 5;
        else if(n < 5) bi = 6;
        else if(n < 7) bi = 7;
        else bi = 8;
        if(bi === 4) bins[bi].up = c;
        else bins[bi][n > 0 ? 'up' : 'down'] += c;
      }
    });
    return { up:up, flat:flat, down:down, bins:bins };
  });
}
/* 涨停 / 跌停 / 炸板 三池一次取回（同时得到家数，省掉两次计数请求） */
function mkFetchPools(){
  var d = todayStr().replace(/-/g, '');
  var base = 'https://push2ex.eastmoney.com/';
  var qs = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=120&date=' + d;
  function gp(name, sort){
    return jsonp(base + name + '?' + qs + '&sort=' + sort, 0, 6000).then(function(r){
      if(!r || !r.data) return null;
      return { tc: r.data.tc || 0, list: r.data.pool || [] };
    }).catch(function(){ return null; });
  }
  return Promise.all([gp('getTopicZTPool', 'fbt:asc'), gp('getTopicDTPool', 'fund:asc'), gp('getTopicZBPool', 'fbt:asc')])
    .then(function(a){
      return { up:a[0], down:a[1], broken:a[2], at:Date.now() };
    });
}
var MK_MARGIN_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_RZRQ_LSHJ'
  + '&columns=ALL&pageNumber=1&pageSize=2&sortColumns=DIM_DATE&sortTypes=-1&source=WEB&client=WEB';
function mkFetchMargin(){
  return mkFetchTimeout(MK_MARGIN_URL, 9000).then(function(d){
    var rows = d && d.result && d.result.data;
    if(!rows || !rows.length) throw new Error('margin empty');
    return { cur:rows[0], prev:rows[1] || null };
  });
}
/* 两市成交额对比昨日 */
function mkUpdateTurnover(amt, save){
  if(!(amt > 0)) return;
  MK.turnoverLast = amt;
  var now = Date.now();
  if(!save || (MK.turnoverSaveAt && now - MK.turnoverSaveAt < 15000)) return;
  MK.turnoverSaveAt = now;
  var day = mkDateStr();
  var store = mkLoad(MK_TURN_KEY, {}) || {};
  var cur = store[day] || 0;
  if(amt > cur) store[day] = Math.round(amt);
  var keys = Object.keys(store).sort();
  while(keys.length > 12) delete store[keys.shift()];
  mkSave(MK_TURN_KEY, store);
  var prevs = keys.filter(function(k){ return k < day; });
  if(prevs.length){ MK.turnoverPrev = store[prevs[prevs.length - 1]]; return; }
  if(MK.turnoverPrevAt && now - MK.turnoverPrevAt < 600000) return;
  MK.turnoverPrevAt = now;
  function one(secid){
    var url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid + '&ut=' + EM_UT
      + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=101&fqt=1&end=20500101&lmt=4';
    return mkFetchTimeout(url, 8000).then(function(d){
      var kl = (d && d.data && d.data.klines) || [];
      for(var i = kl.length - 1; i >= 0; i--){
        var a = kl[i].split(',');
        if(a[0] < day) return num(a[6]) || 0;
      }
      return 0;
    }).catch(function(){ return 0; });
  }
  Promise.all([one('1.000001'), one('0.399001')]).then(function(a){
    var sum = (a[0] || 0) + (a[1] || 0);
    if(sum > 0){ MK.turnoverPrev = sum; renderMkBreadth(); }
  });
}
function mkStyleRead(){
  function pct(secid){
    var q = state.indexes[secid] && state.indexes[secid].data;
    return q ? num(q.f170) : null;
  }
  var big = [pct('1.000300'), pct('1.000016')].filter(function(v){ return v !== null; });
  var small = [pct('0.399006'), pct('1.000852')].filter(function(v){ return v !== null; });
  if(!big.length || !small.length) return null;
  var b = big.reduce(function(s, v){ return s + v; }, 0) / big.length;
  var s = small.reduce(function(a, v){ return a + v; }, 0) / small.length;
  var diff = b - s;
  var label = diff > 0.35 ? '大盘占优' : (diff < -0.35 ? '小盘占优' : '大小均衡');
  return { label:label, diff:diff, big:b, small:s, cls: diff > 0.35 ? 'up' : (diff < -0.35 ? 'down' : 'flat') };
}
function renderMkBreadth(){
  var b = MK.breadth, p = MK.pools;
  var total = 0, ratioTxt = '--';
  if(b){
    total = Math.max(1, b.up + b.flat + b.down);
    setText($('#mkUp'), String(b.up));
    setText($('#mkFlat'), String(b.flat));
    setText($('#mkDown'), String(b.down));
    var ub = $('#mkUpBar'), fb = $('#mkFlatBar'), db = $('#mkDownBar');
    if(ub) ub.style.width = (b.up / total * 100).toFixed(1) + '%';
    if(fb) fb.style.width = (b.flat / total * 100).toFixed(1) + '%';
    if(db) db.style.width = (b.down / total * 100).toFixed(1) + '%';
    var ratio = b.down > 0 ? b.up / b.down : null;
    ratioTxt = ratio === null ? (b.up > 0 ? '∞' : '--') : ratio.toFixed(2);
    setText($('#mkRatio'), ratioTxt);
    setText($('#mkRatio2'), ratioTxt);
    var score = Math.round((b.up - b.down) / total * 50 + 50);
    score = Math.max(0, Math.min(100, score));
    var label = score >= 78 ? '亢奋' : (score >= 60 ? '偏暖' : (score >= 42 ? '中性' : (score >= 25 ? '偏弱' : '冰点')));
    var moodEl = $('#mkMood');
    setText(moodEl, label);
    if(moodEl) setCls(moodEl, score >= 60 ? 'up' : (score <= 40 ? 'down' : 'flat'));
    setText($('#mkMoodVal'), String(score));
    setText($('#mkMoodLabel'), label);
    var mb = $('#mkMoodBar');
    if(mb) mb.style.width = score + '%';
  }
  /* 涨停 / 跌停 / 炸板 / 封板率 / 连板 */
  var zt = p && p.up ? p.up.tc : null, dt = p && p.down ? p.down.tc : null, zb = p && p.broken ? p.broken.tc : null;
  setText($('#mkLimitUp'), zt === null ? '--' : String(zt));
  setText($('#mkLimitDown'), dt === null ? '--' : String(dt));
  setText($('#mkBroken'), zb === null ? '--' : String(zb));
  var seal = (zt !== null && zb !== null && zt + zb > 0) ? (zt / (zt + zb) * 100) : null;
  setText($('#mkSealRate'), seal === null ? '--' : seal.toFixed(0) + '%');
  var lb = 0, lb2 = 0;
  if(p && p.up && p.up.list){
    p.up.list.forEach(function(o){ var n = o.lbc || 1; if(n >= 2){ lb++; lb2 = Math.max(lb2, n); } });
  }
  setText($('#mkLianban'), p && p.up ? (lb ? lb + ' 家 · 最高 ' + lb2 + ' 板' : '0 家') : '--');
  /* 两市成交额（沪 + 深 + 北） */
  var sh = state.indexes['1.000001'] && state.indexes['1.000001'].data;
  var sz = state.indexes['0.399001'] && state.indexes['0.399001'].data;
  var bj = state.indexes['0.899050'] && state.indexes['0.899050'].data;
  var amt = (num(sh && sh.f48) || 0) + (num(sz && sz.f48) || 0) + (num(bj && bj.f48) || 0);
  mkUpdateTurnover(amt, true);
  setText($('#mkTurnover'), amt > 0 ? fmtMoney(amt) + '元' : '--');
  setText($('#mkHeadTurnover'), amt > 0 ? fmtMoney(amt) + '元' : '--');
  var prevEl = $('#mkTurnoverPrev');
  if(prevEl) prevEl.textContent = MK.turnoverPrev ? fmtMoney(MK.turnoverPrev) + '元' : '--';
  var vsEl = $('#mkTurnoverVs');
  if(vsEl){
    var vs = (amt > 0 && MK.turnoverPrev) ? (amt / MK.turnoverPrev - 1) * 100 : null;
    setText(vsEl, vs === null ? '--' : fmtPct(vs));
    setCls(vsEl, vs === null ? '' : clsOf(vs, 0));
    vsEl.title = '今日成交额相对上一交易日全天成交额（盘中为累计值，通常偏低）';
  }
  /* 两融（T-1） */
  var mg = MK.margin && MK.margin.cur;
  if(mg){
    setText($('#mkMargin'), mg.RZYE ? fmtMoney(mg.RZYE) + '元' : '--');
    var net = num(mg.RZJME), netEl = $('#mkMarginNet');
    if(netEl){
      setText(netEl, net === null ? '--' : (net > 0 ? '+' : (net < 0 ? '-' : '')) + fmtMoney(Math.abs(net)) + '元');
      setCls(netEl, net === null ? 'flat' : clsOf(net, 0));
    }
  }
  /* 市场风格 */
  var st = mkStyleRead(), stEl = $('#mkStyle');
  if(stEl){
    setText(stEl, st ? st.label : '--');
    setCls(stEl, st ? st.cls : '');
    stEl.title = st ? ('沪深300 ' + fmtPct(st.big) + ' · 中证1000/创业板均值 ' + fmtPct(st.small)) : '';
  }
  setText($('#mkBreadthHint'), '沪深京 · 更新 ' + clockStr());
}
function renderMkDist(failed){
  var box = $('#mkDist');
  if(!box) return;
  var b = MK.breadth;
  if(!b || !b.bins){
    box.innerHTML = '<div class="mk-empty">' + (failed ? '涨跌分布暂不可用 · 稍后自动重试' : '涨跌分布加载中…') + '</div>';
    return;
  }
  var maxC = 1;
  b.bins.forEach(function(x){ maxC = Math.max(maxC, x.up, x.down); });
  var upN = 0, downN = 0;
  b.bins.forEach(function(x){
    if(x.cls === 'up') upN += x.up;
    else if(x.cls === 'down') downN += x.down;
  });
  var sumEl = $('#mkDistSum');
  if(sumEl){
    var html = '<span>上涨 <b class="up">' + upN + '</b></span><span>下跌 <b class="down">' + downN + '</b></span>' +
      '<span>上涨占比 <b>' + (b.up + b.flat + b.down > 0 ? (b.up / (b.up + b.flat + b.down) * 100).toFixed(1) : '--') + '%</b></span>';
    mkSetHTML(sumEl, html);
  }
  var rows = b.bins.map(function(x){
    var c = x.cls === 'up' ? x.up : (x.cls === 'down' ? x.down : x.up);
    var w = Math.max(2, Math.min(100, c / maxC * 100));
    var hot = (x.lb === '≥ 7' || x.lb === '5~7') && c > 0;
    var cold = (x.lb === '≤ -7' || x.lb === '-7~-5') && c > 0;
    return '<div class="mk-dist-row' + (hot ? ' hot' : (cold ? ' cold' : '')) + '">' +
      '<span class="lb">' + x.lb + '</span>' +
      '<span class="bar"><i class="' + x.cls + '" style="width:' + w.toFixed(1) + '%"></i></span>' +
      '<span class="ct">' + c + '</span></div>';
  }).join('');
  mkSetHTML(box, rows);
  setText($('#mkDistTime'), '更新 ' + clockStr());
}
/* ---------- 情绪走势：按分钟采样上涨占比 + 涨停家数 ---------- */
function mkPulseLoad(){
  var o = mkLoad(MK_PULSE_KEY, null);
  if(o && o.date === mkDateStr() && o.rows && o.rows.length) MK.pulse = o.rows;
  else MK.pulse = [];
}
function mkPulseSave(){
  var now = Date.now();
  if(MK.pulseAt && now - MK.pulseAt < 5000) return;
  MK.pulseAt = now;
  mkSave(MK_PULSE_KEY, { date:mkDateStr(), rows:MK.pulse });
}
function mkSamplePulse(){
  var b = MK.breadth;
  if(!b) return;
  var now = new Date();
  var hm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
  var p = MK.pools;
  var row = {
    t: hm,
    up: b.up, flat: b.flat, down: b.down,
    zt: p && p.up ? p.up.tc : null,
    dt: p && p.down ? p.down.tc : null
  };
  var last = MK.pulse[MK.pulse.length - 1];
  if(last && last.t === hm) MK.pulse[MK.pulse.length - 1] = row;
  else MK.pulse.push(row);
  if(MK.pulse.length > 320) MK.pulse.shift();
  mkPulseSave();
  renderPulse();
}
function renderPulse(){
  var cv = $('#mkPulseCanvas');
  if(!cv) return;
  var sc = setupCanvas(cv);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var rows = MK.pulse;
  var foot = $('#mkPulseFoot');
  if(!rows.length){
    emptyChart(cv, '采样中…');
    if(foot) foot.textContent = '--';
    return;
  }
  var last = rows[rows.length - 1];
  var total = Math.max(1, (last.up || 0) + (last.flat || 0) + (last.down || 0));
  var lastPct = last.up / total * 100;
  var padL = 8, padR = 8, padT = 10, padB = 18;
  var cw = W - padL - padR, ch = H - padT - padB;
  /* 网格 */
  ctx.strokeStyle = '#f1f4f9'; ctx.lineWidth = 1;
  [0, 0.5, 1].forEach(function(f){
    var y = padT + ch * f;
    ctx.beginPath(); ctx.moveTo(padL, y + 0.5); ctx.lineTo(W - padR, y + 0.5); ctx.stroke();
  });
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#9aa6b6'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('100%', padL + 2, padT + 5);
  ctx.fillText('50%', padL + 2, padT + ch / 2);
  ctx.fillText('0%', padL + 2, padT + ch - 5);
  /* 50% 中轴 */
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(148,163,184,.55)';
  ctx.beginPath(); ctx.moveTo(padL, padT + ch / 2); ctx.lineTo(W - padR, padT + ch / 2); ctx.stroke();
  ctx.setLineDash([]);
  var X = function(idx){ return padL + Math.max(0, Math.min(240, idx)) / 240 * cw; };
  var Y = function(v){ return padT + (1 - Math.max(0, Math.min(100, v)) / 100) * ch; };
  ctx.beginPath();
  var started = false, firstX = 0, lastX = 0;
  rows.forEach(function(r){
    var tot = Math.max(1, (r.up || 0) + (r.flat || 0) + (r.down || 0));
    var v = (r.up || 0) / tot * 100;
    var x = X(mkPulseIdx(r.t)), y = Y(v);
    if(!started){ ctx.moveTo(x, y); started = true; firstX = x; }
    else ctx.lineTo(x, y);
    lastX = x;
  });
  if(rows.length > 1){
    ctx.lineTo(lastX, padT + ch); ctx.lineTo(firstX, padT + ch); ctx.closePath();
    var g = ctx.createLinearGradient(0, padT, 0, padT + ch);
    g.addColorStop(0, 'rgba(226,59,46,.18)'); g.addColorStop(1, 'rgba(226,59,46,.01)');
    ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); started = false;
    rows.forEach(function(r){
      var tot = Math.max(1, (r.up || 0) + (r.flat || 0) + (r.down || 0));
      var v = (r.up || 0) / tot * 100;
      var x = X(mkPulseIdx(r.t)), y = Y(v);
      if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = lastPct >= 50 ? '#e23b2e' : '#0a9d63'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  /* 最新点 */
  var ly = Y(lastPct), lx = X(mkPulseIdx(last.t));
  ctx.fillStyle = lastPct >= 50 ? '#e23b2e' : '#0a9d63';
  ctx.beginPath(); ctx.arc(lx, ly, 2.8, 0, 7); ctx.fill();
  /* 时间轴 */
  ctx.fillStyle = '#b6bcc5'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  [[0,'9:30'],[120,'11:30'],[240,'15:00']].forEach(function(t){ ctx.fillText(t[1], X(t[0]) + (t[0] === 0 ? 12 : (t[0] === 240 ? -12 : 0)), H - 5); });
  /* 脚注 */
  if(foot){
    var prev = rows.length > 1 ? rows[Math.max(0, rows.length - 31)] : null;
    var prevPct = null;
    if(prev){
      var pt = Math.max(1, (prev.up || 0) + (prev.flat || 0) + (prev.down || 0));
      prevPct = prev.up / pt * 100;
    }
    var delta = prevPct === null ? null : lastPct - prevPct;
    var html = '上涨占比 <b class="' + (lastPct >= 50 ? 'up' : 'down') + '">' + lastPct.toFixed(1) + '%</b>';
    if(delta !== null) html += ' · 较30分钟前 <b class="' + (delta >= 0 ? 'up' : 'down') + '">' + (delta >= 0 ? '+' : '') + delta.toFixed(1) + '%</b>';
    html += ' · 涨停 <b class="up">' + (last.zt === null || last.zt === undefined ? '--' : last.zt) + '</b>' +
      ' · 跌停 <b class="down">' + (last.dt === null || last.dt === undefined ? '--' : last.dt) + '</b>' +
      ' · 采样 ' + rows.length + ' 次';
    mkSetHTML(foot, html);
  }
}

/* ==================== 区块四：两市资金流向 ==================== */
function mkFetchFlowIndex(secid){
  var url = 'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=12&klt=101&secid=' + secid
    + '&ut=' + FFLOW_UT + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56';
  return mkFetchTimeout(url, 9000).then(function(d){
    var kl = d && d.data && d.data.klines;
    if(!kl || !kl.length) throw new Error('flow empty');
    return kl.map(function(row){
      var a = row.split(',');
      return { d:a[0], main:num(a[1]), small:num(a[2]), mid:num(a[3]), big:num(a[4]), huge:num(a[5]) };
    });
  });
}
function mkFetchFlow(){
  return Promise.all([mkFetchFlowIndex('1.000001'), mkFetchFlowIndex('0.399001')]).then(function(a){
    var map = {};
    a[0].concat(a[1]).forEach(function(r){
      var o = map[r.d] || (map[r.d] = { d:r.d, main:0, small:0, mid:0, big:0, huge:0 });
      ['main','small','mid','big','huge'].forEach(function(k){ o[k] += (r[k] || 0); });
    });
    var days = Object.keys(map).sort().slice(-12);
    return days.map(function(d){ return map[d]; });
  });
}
function renderFlow(){
  var sumEl = $('#mkFlowSum'), subEl = $('#mkFlowSub'), detEl = $('#mkFlowDetail');
  var cv = $('#mkFlowCanvas');
  var rows = MK.flow;
  if(!rows || !rows.length){
    if(sumEl) sumEl.textContent = '--';
    if(subEl) subEl.textContent = '--';
    if(detEl) detEl.innerHTML = '';
    if(cv) emptyChart(cv, MK.flowFail ? '资金流暂不可用 · 自动重试中…' : '资金流加载中…');
    return;
  }
  var last = rows[rows.length - 1];
  var todayIsNow = last.d === todayStr();
  var labEl = document.querySelector('.mk-flow-label');
  if(labEl) setText(labEl, (todayIsNow ? '今日主力净流入' : '最新主力净流入（' + last.d.slice(5) + '）'));
  var n = Math.min(rows.length, MK.flowDays);
  var show = rows.slice(-n);
  var sumN = 0;
  show.forEach(function(r){ sumN += r.main || 0; });
  var cls = clsOf(last.main, 0);
  if(sumEl){
    setText(sumEl, (last.main > 0 ? '+' : (last.main < 0 ? '-' : '')) + fmtMoney(Math.abs(last.main)) + '元');
    setCls(sumEl, 'mk-flow-sum ' + cls);
  }
  if(subEl){
    var sign = sumN > 0 ? '+' : (sumN < 0 ? '-' : '');
    subEl.textContent = (todayIsNow ? '今日' : last.d.slice(5)) + ' · ' + MK.flowDays + '日累计 ' +
      sign + fmtMoney(Math.abs(sumN)) + '元';
  }
  if(detEl){
    var items = [['超大单', last.huge], ['大单', last.big], ['中单', last.mid], ['小单', last.small]];
    detEl.innerHTML = items.map(function(it){
      var v = it[1];
      var c = clsOf(v, 0);
      return '<div class="fd-item"><span>' + it[0] + '</span><b class="' + c + '">' +
        (v > 0 ? '+' : (v < 0 ? '-' : '')) + fmtMoney(Math.abs(v || 0)) + '</b></div>';
    }).join('');
  }
  if(!cv) return;
  var sc = setupCanvas(cv);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  cv.setAttribute('data-days', String(show.length));
  var padL = 8, padR = 8, padT = 14, padB = 20;
  var cw = W - padL - padR, ch = H - padT - padB;
  var maxAbs = 1;
  show.forEach(function(r){ maxAbs = Math.max(maxAbs, Math.abs(r.main || 0)); });
  var zeroY = padT + ch / 2;
  var scale = (ch / 2 - 4) / maxAbs;
  var slot = cw / show.length;
  var bw = Math.max(6, Math.min(34, slot * 0.56));
  ctx.strokeStyle = '#e8edf4'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, zeroY + 0.5); ctx.lineTo(W - padR, zeroY + 0.5); ctx.stroke();
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  show.forEach(function(r, i){
    var v = r.main || 0;
    var cx = padL + slot * (i + 0.5);
    var h = Math.max(1.5, Math.abs(v) * scale);
    var up = v >= 0;
    var isLast = i === show.length - 1;
    ctx.fillStyle = up ? (isLast ? 'rgba(226,59,46,.9)' : 'rgba(226,59,46,.62)') : (isLast ? 'rgba(10,157,99,.9)' : 'rgba(10,157,99,.55)');
    ctx.fillRect(cx - bw / 2, up ? zeroY - h : zeroY, bw, h);
    /* 数值 */
    var txt = (v > 0 ? '+' : (v < 0 ? '-' : '')) + Math.abs(v / 1e8).toFixed(Math.abs(v) >= 1e10 ? 0 : 1);
    ctx.fillStyle = up ? '#b93227' : '#0b7a4d';
    ctx.textAlign = 'center';
    ctx.fillText(txt, cx, up ? Math.max(padT + 4, zeroY - h - 7) : Math.min(H - padB - 4, zeroY + h + 7));
    /* 日期 */
    ctx.fillStyle = isLast ? '#3b4759' : '#9aa6b6';
    ctx.fillText(String(r.d).slice(5), cx, H - 8);
  });
  ctx.fillStyle = '#9aa6b6'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText('单位：亿元', padL + 2, 2);
}

/* ==================== 区块五：板块（排行 / 轮动图 / 热力图） ==================== */
function mkLoadSinaBoard(kind){
  var src = SINA_BOARD_SRC[kind];
  return new Promise(function(resolve, reject){
    if(!src){ reject(new Error('board kind')); return; }
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ finish(null); }, 9000);
    function finish(list){
      if(settled) return;
      settled = true;
      clearTimeout(timer);
      try{ s.remove(); }catch(e){}
      try{ delete window[src.v]; }catch(e2){ window[src.v] = undefined; }
      if(!list || !list.length){ reject(new Error('sina board')); return; }
      resolve(list);
    }
    s.onload = function(){
      var raw = window[src.v];
      if(!raw){ finish(null); return; }
      var list = [];
      for(var k in raw){
        var a = String(raw[k]).split(',');
        if(a.length < 13) continue;
        var pct = parseFloat(a[5]);
        if(!isFinite(pct)) continue;
        list.push({
          code:String(a[0]),
          name:String(a[1]),
          count:parseInt(a[2], 10) || 0,
          pct:pct,
          amt:parseFloat(a[7]) || 0,
          leadCode:a[8] || '',
          leadPct:parseFloat(a[9]) || 0,
          leadName:a[12] || ''
        });
      }
      finish(list);
    };
    s.onerror = function(){ finish(null); };
    try{ window[src.v] = undefined; }catch(e){}
    s.charset = 'gbk';
    s.setAttribute('charset', 'gbk');
    s.src = src.url + (src.url.indexOf('?') < 0 ? '?' : '&') + '_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
var SINA_BOARD_SRC = {
  ind: { url:'https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php', v:'S_Finance_bankuai_sinaindustry' },
  con: { url:'https://vip.stock.finance.sina.com.cn/q/view/newFLJK.php?param=class', v:'S_Finance_bankuai_class' }
};
/* ---------- 板块历史（按交易日积累）与日内快照 ---------- */
function mkHistDates(){
  return Object.keys(MK.boardHist || {}).sort();
}
function mkPrevDates(n){
  var today = mkDateStr();
  var dates = mkHistDates().filter(function(d){ return d < today; });
  return dates.slice(-n);
}
function mkBoardPctN(kind, name, days, todayPct){
  if(todayPct === null || todayPct === undefined || isNaN(todayPct)) return null;
  var prev = mkPrevDates(days - 1);
  if(prev.length < days - 1) return null;
  var v = 1 + todayPct / 100;
  for(var i = 0; i < prev.length; i++){
    var day = MK.boardHist[prev[i]] && MK.boardHist[prev[i]][kind];
    if(!day || day[name] === undefined || day[name] === null) return null;
    v *= (1 + day[name] / 100);
  }
  return (v - 1) * 100;
}
function mkSaveBoardHist(force){
  if(!MK.boards) return;
  var now = Date.now();
  if(!force && MK.histAt && now - MK.histAt < 300000) return;
  MK.histAt = now;
  if(!MK.boardHist) MK.boardHist = {};
  var day = mkDateStr();
  var rec = MK.boardHist[day] || {};
  ['ind','con'].forEach(function(kind){
    var list = MK.boards && MK.boards[kind];
    if(!list || !list.length) return;
    var m = rec[kind] || {};
    list.forEach(function(b){ m[b.name] = Math.round(b.pct * 1000) / 1000; });
    rec[kind] = m;
  });
  MK.boardHist[day] = rec;
  var dates = mkHistDates();
  while(dates.length > MK_HIST_DAYS) delete MK.boardHist[dates.shift()];
  mkSave(MK_HIST_KEY, MK.boardHist);
}
function mkSnapInit(){
  var today = mkDateStr();
  if(MK.boardSnapDate !== today){
    MK.boardSnapDate = today;
    MK.boardSnap = { ind:{}, con:{} };
    var saved = mkLoad(MK_SNAP_KEY, null);
    if(saved && saved.date === today && saved.snap){
      MK.boardSnap = { ind: saved.snap.ind || {}, con: saved.snap.con || {} };
    }
  }
}
function mkSnapUpdate(){
  mkSnapInit();
  var changed = false;
  ['ind','con'].forEach(function(kind){
    var list = MK.boards && MK.boards[kind];
    if(!list) return;
    list.forEach(function(b){
      if(MK.boardSnap[kind][b.name] === undefined){
        MK.boardSnap[kind][b.name] = Math.round(b.pct * 1000) / 1000;
        changed = true;
      }
    });
  });
  if(changed || !MK.snapAt){
    var now = Date.now();
    if(!MK.snapAt || now - MK.snapAt > 60000){
      MK.snapAt = now;
      mkSave(MK_SNAP_KEY, { date: MK.boardSnapDate, snap: MK.boardSnap });
    }
  }
}
function mkDeriveBoards(kind){
  var list = (MK.boards && MK.boards[kind]) || [];
  var snap = (MK.boardSnap && MK.boardSnap[kind]) || {};
  list.forEach(function(b){
    b.d5 = mkBoardPctN(kind, b.name, 5, b.pct);
    b.d20 = mkBoardPctN(kind, b.name, 20, b.pct);
    b.delta = (snap[b.name] !== undefined && snap[b.name] !== null) ? (b.pct - snap[b.name]) : null;
  });
}
function mkFetchBoards(){
  if(MK.boardBusy) return;
  MK.boardBusy = true;
  Promise.all([
    mkLoadSinaBoard('ind').catch(function(){ return null; }),
    mkLoadSinaBoard('con').catch(function(){ return null; })
  ]).then(function(a){
    var got = false;
    if(!MK.boards) MK.boards = { ind:[], con:[] };
    if(a[0] && a[0].length){ MK.boards.ind = a[0]; got = true; }
    if(a[1] && a[1].length){ MK.boards.con = a[1]; got = true; }
    MK.boardFail = !got && !((MK.boards.ind && MK.boards.ind.length) || (MK.boards.con && MK.boards.con.length));
    if(got){
      MK.boardAt = Date.now();
      mkSnapUpdate();
      mkDeriveBoards('ind'); mkDeriveBoards('con');
      mkSaveBoardHist();
      mkSaveCache();
    }
  }).catch(function(){
    MK.boardFail = !(MK.boards && ((MK.boards.ind && MK.boards.ind.length) || (MK.boards.con && MK.boards.con.length)));
  }).then(function(){
    MK.boardBusy = false;
    renderBoardTable();
    renderRotation();
  });
}
function mkBoardList(kind){
  var list = (MK.boards && MK.boards[kind]) || [];
  if(kind === 'con') list = list.filter(function(b){ return !MK_CON_BAD.test(b.name); });
  return list;
}
function mkBoardSortList(kind){
  var list = mkBoardList(kind).slice();
  var s = MK.boardSort;
  if(s === 'pctAsc') list.sort(function(a, b){ return a.pct - b.pct; });
  else if(s === 'amt') list.sort(function(a, b){ return b.amt - a.amt; });
  else if(s === 'd5') list.sort(function(a, b){
    var x = (a.d5 === null || a.d5 === undefined) ? -1e9 : a.d5;
    var y = (b.d5 === null || b.d5 === undefined) ? -1e9 : b.d5;
    return y - x;
  });
  else list.sort(function(a, b){ return b.pct - a.pct; });
  return list;
}
function renderBoardTable(){
  var box = $('#mkBoardRows');
  if(!box) return;
  var kind = MK.boardKind;
  var list = mkBoardSortList(kind);
  setText($('#mkBoardTitle'), kind === 'ind' ? '行业板块' : '概念板块');
  document.querySelectorAll('#mkKindTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-kind') === kind);
  });
  document.querySelectorAll('#mkSortTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-sort') === MK.boardSort);
  });
  if(!list.length){
    mkSetHTML(box, '<div class="mk-empty">' + (MK.boardFail ? '板块数据暂不可用 · 稍后自动重试' : '板块加载中…') + '</div>');
    setText($('#mkBoardFoot'), '--');
    return;
  }
  var rows = list.slice(0, 30);
  var maxAbs = 1;
  rows.forEach(function(b){ maxAbs = Math.max(maxAbs, Math.abs(b.pct)); });
  var d5cnt = 0;
  var html = rows.map(function(b, i){
    var c = clsOf(b.pct, 0);
    var w = Math.max(3, Math.min(100, Math.abs(b.pct) / maxAbs * 100));
    var bg = b.pct >= 0 ? 'rgba(226,59,46,.10)' : 'rgba(10,157,99,.10)';
    var d5 = (b.d5 === null || b.d5 === undefined) ? '<span class="b5 flat">--</span>' : '<span class="b5 ' + clsOf(b.d5, 0) + '">' + fmtPct(b.d5) + '</span>';
    var d20 = (b.d20 === null || b.d20 === undefined) ? '<span class="b20 flat">--</span>' : '<span class="b20 ' + clsOf(b.d20, 0) + '">' + fmtPct(b.d20) + '</span>';
    if(b.d5 !== null && b.d5 !== undefined) d5cnt++;
    var lc = clsOf(b.leadPct, 0);
    return '<div class="mk-brow" data-kind="' + kind + '" data-code="' + esc(b.code) + '" data-name="' + esc(b.name) + '"' +
        ' data-pct="' + b.pct.toFixed(2) + '" data-count="' + b.count + '"' +
        ' title="点击查看 ' + esc(b.name) + ' 成分股">' +
      '<span class="rk">' + (i + 1) + '</span>' +
      '<span class="bn"><b>' + esc(b.name) + '</b><i>' + b.count + '只' +
        (b.leadName ? ' · 领涨 <b class="' + lc + '">' + esc(b.leadName) + '</b><em class="' + lc + '">' + fmtPct(b.leadPct) + '</em>' : '') +
        '</i></span>' +
      '<span class="bp ' + c + '">' + fmtPct(b.pct) + '</span>' +
      d5 + d20 +
      '<span class="ba">' + fmtMoney(b.amt) + '</span>' +
      '<span class="bar" style="width:' + w.toFixed(1) + '%;background:' + bg + '"></span>' +
    '</div>';
  }).join('');
  mkSetHTML(box, html);
  var sorted = mkBoardList(kind).slice().sort(function(a, b){ return b.amt - a.amt; });
  var top3 = sorted.slice(0, 3).map(function(b){ return b.name; }).join(' / ');
  setText($('#mkBoardFoot'), (kind === 'ind' ? '行业 ' : '概念 ') + mkBoardList(kind).length + ' 个 · 成交前三 ' + top3 +
    ' · ' + (d5cnt ? '5日/20日为自积累交易日数据' : '5日/20日随交易日自动积累'));
}
/* ---------- 轮动图：今日涨跌 × 5日涨跌（历史不足时用较采样起点） ---------- */
function mkRotPoints(kind){
  var list = mkBoardList(kind);
  if(!list.length) return { pts:[], yKey:'delta', yLabel:'较采样起点' };
  var byAmt = list.slice().sort(function(a, b){ return b.amt - a.amt; }).slice(0, 20);
  var byUp = list.slice().sort(function(a, b){ return b.pct - a.pct; }).slice(0, 6);
  var byDn = list.slice().sort(function(a, b){ return a.pct - b.pct; }).slice(0, 6);
  var seen = {}, out = [];
  [byAmt, byUp, byDn].forEach(function(arr){
    arr.forEach(function(b){ if(!seen[b.name]){ seen[b.name] = 1; out.push(b); } });
  });
  var cntD5 = 0, cntDelta = 0;
  out.forEach(function(b){
    if(b.d5 !== null && b.d5 !== undefined) cntD5++;
    if(b.delta !== null && b.delta !== undefined) cntDelta++;
  });
  var yKey = 'delta', yLabel = '较采样起点';
  if(cntD5 >= Math.max(3, out.length * 0.4)){ yKey = 'd5'; yLabel = '5日涨跌'; }
  else if(cntDelta >= Math.max(3, out.length * 0.4)){ yKey = 'delta'; yLabel = '较采样起点'; }
  else if(cntD5 > 0){ yKey = 'd5'; yLabel = '5日涨跌'; }
  return { pts:out, yKey:yKey, yLabel:yLabel };
}
function mkRotShowTip(x, y, html){
  var tip = $('#mkRotTip');
  if(!tip) return;
  tip.innerHTML = html;
  tip.style.right = 'auto';
  tip.style.left = Math.max(6, x) + 'px';
  tip.style.top = Math.max(6, y) + 'px';
  tip.classList.add('show');
}
function mkRotHideTip(){
  var tip = $('#mkRotTip');
  if(tip) tip.classList.remove('show');
}
function mkRotTipHTML(b, yLabel, yVal){
  var c = clsOf(b.pct, 0);
  return '<span class="t">' + esc(b.name) + '</span><b class="' + c + '">' + fmtPct(b.pct) + '</b>' +
    '<span class="t">' + yLabel + '</span><b class="' + clsOf(yVal, 0) + '">' + (yVal === null || yVal === undefined ? '--' : fmtPct(yVal)) + '</b>' +
    '<span class="t">额</span><b>' + fmtMoney(b.amt) + '</b>' +
    '<span class="t">' + b.count + '只</span>' +
    (b.leadName ? '<span class="t">领涨</span><b>' + esc(b.leadName) + ' ' + fmtPct(b.leadPct) + '</b>' : '');
}
function renderRotation(){
  drawRotation();
}
function drawRotation(){
  var cv = $('#mkRotCanvas');
  if(!cv) return;
  if(MK.rotView === 'heat'){ drawHeatmap(); return; }
  var sc = setupCanvas(cv);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var info = mkRotPoints(MK.rotKind);
  var pts = info.pts, yKey = info.yKey, yLabel = info.yLabel;
  MK.rotPts = pts; MK.rotYKey = yKey; MK.rotYLabel = yLabel;
  cv.setAttribute('data-points', String(pts.length));
  cv.setAttribute('data-y', yKey);
  cv.setAttribute('data-view', 'scatter');
  var hint = $('#mkRotHint');
  if(hint){
    setText(hint, MK.rotKind === 'ind' ? '行业 ' + pts.length + ' 个 · 气泡=成交额' : '概念 ' + pts.length + ' 个 · 气泡=成交额');
  }
  if(!pts.length){ emptyChart(cv, '板块数据加载中…'); renderRotSide(); renderRotLegend(); return; }
  var padL = 44, padR = 16, padT = 18, padB = 28;
  var cw = W - padL - padR, ch = H - padT - padB;
  var maxX = 0.4, maxY = 0.4, maxAmt = 1;
  pts.forEach(function(b){
    maxX = Math.max(maxX, Math.abs(b.pct || 0));
    var yv = b[yKey];
    if(yv !== null && yv !== undefined) maxY = Math.max(maxY, Math.abs(yv));
    maxAmt = Math.max(maxAmt, b.amt || 0);
  });
  maxX = Math.ceil(maxX * 1.2 * 10) / 10;
  maxY = Math.ceil(maxY * 1.2 * 10) / 10;
  var midX = padL + cw / 2, midY = padT + ch / 2;
  var px = function(v){ return midX + (v / maxX) * (cw / 2); };
  var py = function(v){ return midY - (v / maxY) * (ch / 2); };
  /* 象限底色 */
  ctx.fillStyle = 'rgba(226,59,46,.045)'; ctx.fillRect(midX, padT, cw / 2, ch / 2);         /* 右上：强势延续 */
  ctx.fillStyle = 'rgba(37,99,235,.04)'; ctx.fillRect(padL, padT, cw / 2, ch / 2);          /* 左上：超跌反弹 */
  ctx.fillStyle = 'rgba(245,158,11,.05)'; ctx.fillRect(midX, midY, cw / 2, ch / 2);         /* 右下：高位回落 */
  ctx.fillStyle = 'rgba(10,157,99,.045)'; ctx.fillRect(padL, midY, cw / 2, ch / 2);         /* 左下：弱势延续 */
  /* 网格 */
  ctx.strokeStyle = '#eef2f7'; ctx.lineWidth = 1;
  [-maxX / 2, maxX / 2].forEach(function(v){
    var x = px(v); ctx.beginPath(); ctx.moveTo(x + 0.5, padT); ctx.lineTo(x + 0.5, padT + ch); ctx.stroke();
  });
  [-maxY / 2, maxY / 2].forEach(function(v){
    var y = py(v); ctx.beginPath(); ctx.moveTo(padL, y + 0.5); ctx.lineTo(padL + cw, y + 0.5); ctx.stroke();
  });
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath(); ctx.moveTo(px(0) + 0.5, padT); ctx.lineTo(px(0) + 0.5, padT + ch); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(padL, py(0) + 0.5); ctx.lineTo(padL + cw, py(0) + 0.5); ctx.stroke();
  /* 刻度 */
  ctx.font = '9px "Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#9aa6b6';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  [-maxX, -maxX / 2, 0, maxX / 2, maxX].forEach(function(v){
    ctx.fillText((v > 0 ? '+' : '') + v.toFixed(1) + '%', px(v), padT + ch + 6);
  });
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  [-maxY, -maxY / 2, 0, maxY / 2, maxY].forEach(function(v){
    ctx.fillText((v > 0 ? '+' : '') + v.toFixed(1) + '%', padL - 5, py(v));
  });
  /* 象限标签 */
  ctx.font = '9.5px "Microsoft YaHei",sans-serif';
  ctx.fillStyle = 'rgba(226,59,46,.55)'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
  ctx.fillText('强势延续', padL + cw - 5, padT + 4);
  ctx.fillStyle = 'rgba(37,99,235,.55)'; ctx.textAlign = 'left';
  ctx.fillText('超跌反弹', padL + 5, padT + 4);
  ctx.fillStyle = 'rgba(196,124,10,.62)'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
  ctx.fillText('高位回落', padL + cw - 5, padT + ch - 4);
  ctx.fillStyle = 'rgba(10,157,99,.55)'; ctx.textAlign = 'left';
  ctx.fillText('弱势延续', padL + 5, padT + ch - 4);
  /* 气泡 */
  var labelBoxes = [];
  function bubbleRadius(b){ return 4 + 10 * Math.sqrt(Math.max(0, b.amt || 0) / maxAmt); }
  pts.forEach(function(b, i){
    var yv = b[yKey];
    if(yv === null || yv === undefined) return;
    var x = px(b.pct || 0), y = py(yv);
    var r = bubbleRadius(b);
    var up = (b.pct || 0) > 0, dn = (b.pct || 0) < 0;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = up ? 'rgba(226,59,46,.58)' : (dn ? 'rgba(10,157,99,.58)' : 'rgba(100,116,139,.5)');
    ctx.fill();
    ctx.lineWidth = i === MK.rotHover ? 2 : 1;
    ctx.strokeStyle = i === MK.rotHover ? '#0f172a' : 'rgba(255,255,255,.9)';
    ctx.stroke();
  });
  /* 气泡名称：按成交额取前 10，加简单避让 */
  var labeled = pts.map(function(b, i){ return { b:b, i:i }; })
    .filter(function(o){ return o.b[yKey] !== null && o.b[yKey] !== undefined; })
    .sort(function(a, c){ return (c.b.amt || 0) - (a.b.amt || 0); });
  var placed = 0;
  labeled.forEach(function(o){
    var b = o.b, hov = o.i === MK.rotHover;
    if(placed >= 10 && !hov) return;
    if(!hov) placed++;
    var x = px(b.pct || 0), y = py(b[yKey]);
    var r = bubbleRadius(b);
    ctx.font = (hov ? 'bold ' : '') + '9.5px "Microsoft YaHei",sans-serif';
    var txt = b.name;
    var tw = ctx.measureText(txt).width;
    var tx = x, ty = y - r - 8;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    if(tx - tw / 2 < padL) tx = padL + tw / 2 + 1;
    if(tx + tw / 2 > padL + cw) tx = padL + cw - tw / 2 - 1;
    if(ty < padT + 1) ty = y + r + 15;
    var box = { x:tx - tw / 2 - 2, y:ty - 11, w:tw + 4, h:12 };
    if(!hov){
      for(var k = 0; k < labelBoxes.length; k++){
        var q = labelBoxes[k];
        if(box.x < q.x + q.w && box.x + box.w > q.x && box.y < q.y + q.h && box.y + box.h > q.y) return;
      }
    }
    labelBoxes.push(box);
    ctx.fillStyle = hov ? '#0f172a' : '#41506a';
    ctx.fillText(txt, tx, ty);
  });
  /* 悬停提示 */
  if(MK.rotHover >= 0 && pts[MK.rotHover]){
    var hb = pts[MK.rotHover];
    var hx = px(hb.pct || 0), hy = py(hb[yKey]);
    mkRotShowTip(Math.min(W - 250, hx + 14), Math.max(6, hy - 34), mkRotTipHTML(hb, yLabel, hb[yKey]));
  } else mkRotHideTip();
  renderRotSide();
  renderRotLegend();
}
/* ---------- 热力图（Squarified Treemap，面积=成交额，颜色=涨跌幅） ---------- */
function mkSquarify(items, x, y, w, h){
  var total = 0;
  items.forEach(function(it){ total += it.v; });
  if(!(total > 0) || w <= 0 || h <= 0) return [];
  var scale = (w * h) / total;
  var rects = [], row = [], rowSum = 0;
  function worst(arr, sum, side){
    if(!arr.length || sum <= 0 || side <= 0) return Infinity;
    var mx = 0, mn = Infinity;
    arr.forEach(function(it){ var a = it.v * scale; if(a > mx) mx = a; if(a < mn) mn = a; });
    var s2 = sum * scale * (sum * scale), side2 = side * side;
    if(mn <= 0) return Infinity;
    return Math.max(side2 * mx / s2, s2 / (side2 * mn));
  }
  function layout(){
    var sum = rowSum * scale;
    if(sum <= 0){ row = []; rowSum = 0; return; }
    if(w >= h){
      var rw = sum / h, yy = y;
      row.forEach(function(it){
        var rh = (it.v * scale) / rw;
        rects.push({ item:it.item, x:x, y:yy, w:rw, h:rh });
        yy += rh;
      });
      x += rw; w -= rw;
    } else {
      var rh2 = sum / w, xx = x;
      row.forEach(function(it){
        var rw2 = (it.v * scale) / rh2;
        rects.push({ item:it.item, x:xx, y:y, w:rw2, h:rh2 });
        xx += rw2;
      });
      y += rh2; h -= rh2;
    }
    row = []; rowSum = 0;
  }
  for(var i = 0; i < items.length; i++){
    var it = items[i];
    var side = Math.min(w, h);
    if(!row.length || worst(row.concat([it]), rowSum + it.v, side) <= worst(row, rowSum, side)){
      row.push(it); rowSum += it.v;
    } else {
      layout();
      row.push(it); rowSum += it.v;
    }
  }
  if(row.length) layout();
  return rects;
}
function drawHeatmap(){
  var cv = $('#mkRotCanvas');
  if(!cv) return;
  var sc = setupCanvas(cv);
  if(!sc) return;
  var ctx = sc.ctx, W = sc.W, H = sc.H;
  var list = mkBoardList(MK.rotKind);
  cv.setAttribute('data-view', 'heat');
  var hint = $('#mkRotHint');
  if(!list.length){
    cv.setAttribute('data-points', '0');
    emptyChart(cv, '板块数据加载中…');
    renderRotSide(); renderRotLegend();
    return;
  }
  var top = list.slice().sort(function(a, b){ return b.amt - a.amt; }).slice(0, 40);
  var items = top.map(function(b){ return { item:b, v:Math.max(1, b.amt) }; });
  var rects = mkSquarify(items, 0, 0, W, H);
  MK.heatRects = rects;
  cv.setAttribute('data-points', String(rects.length));
  if(hint) setText(hint, (MK.rotKind === 'ind' ? '行业 ' : '概念 ') + rects.length + ' 个 · 面积=成交额 · 颜色=涨跌幅');
  rects.forEach(function(r, i){
    var b = r.item;
    var pct = b.pct || 0;
    var a = Math.min(1, Math.abs(pct) / 4);
    var fill;
    if(pct > 0) fill = 'rgba(226,59,46,' + (0.14 + a * 0.70).toFixed(3) + ')';
    else if(pct < 0) fill = 'rgba(10,157,99,' + (0.14 + a * 0.70).toFixed(3) + ')';
    else fill = 'rgba(148,163,184,.35)';
    ctx.fillStyle = fill;
    ctx.fillRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, r.h - 1));
    if(i === MK.heatHover){
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2;
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));
    }
    if(r.w > 34 && r.h > 16){
      var dark = Math.abs(pct) < 1.6;
      ctx.fillStyle = dark ? '#233044' : '#ffffff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var fs = r.w > 92 && r.h > 44 ? 12 : (r.w > 62 && r.h > 28 ? 10.5 : 9);
      ctx.font = '700 ' + fs + 'px "Microsoft YaHei",sans-serif';
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x + 2, r.y + 1, r.w - 4, r.h - 2); ctx.clip();
      if(r.h > 34){
        ctx.fillText(b.name, r.x + r.w / 2, r.y + r.h / 2 - fs * 0.55);
        ctx.font = '600 ' + (fs - 1) + 'px "Microsoft YaHei",sans-serif';
        ctx.fillText(fmtPct(pct), r.x + r.w / 2, r.y + r.h / 2 + fs * 0.72);
      } else {
        ctx.fillText(b.name, r.x + r.w / 2, r.y + r.h / 2 - (r.h > 24 ? 5 : 0));
        if(r.h > 24){
          ctx.font = '600 ' + (fs - 1) + 'px "Microsoft YaHei",sans-serif';
          ctx.fillText(fmtPct(pct), r.x + r.w / 2, r.y + r.h / 2 + 6);
        }
      }
      ctx.restore();
    }
  });
  if(MK.heatHover >= 0 && rects[MK.heatHover]){
    var hr = rects[MK.heatHover], hb = hr.item;
    mkRotShowTip(Math.min(W - 250, hr.x + Math.min(hr.w / 2, 80)), Math.min(H - 48, Math.max(6, hr.y + hr.h / 2 - 20)),
      mkRotTipHTML(hb, '5日', hb.d5));
  } else mkRotHideTip();
  renderRotSide();
  renderRotLegend();
}
function renderRotSide(){
  var box = $('#mkRotSide');
  if(!box) return;
  if(MK.rotView === 'heat'){
    var list = mkBoardList(MK.rotKind);
    var ups = list.slice().sort(function(a, b){ return b.pct - a.pct; }).slice(0, 5);
    var dns = list.slice().sort(function(a, b){ return a.pct - b.pct; }).slice(0, 5);
    function rows(arr){
      return arr.map(function(b){
        return '<div class="rot-item" data-rot-name="' + esc(b.name) + '"><span>' + esc(b.name) + '</span><b class="' + clsOf(b.pct, 0) + '">' + fmtPct(b.pct) + '</b></div>';
      }).join('') || '<div class="rot-empty">--</div>';
    }
    mkSetHTML(box,
      '<div class="rot-group"><div class="rot-head up">领涨板块</div>' + rows(ups) + '</div>' +
      '<div class="rot-group"><div class="rot-head down">领跌板块</div>' + rows(dns) + '</div>');
    return;
  }
  var pts = MK.rotPts || [], yKey = MK.rotYKey || 'delta';
  var groups = [
    { cls:'up',     label:'强势延续', test:function(x, y){ return x > 0 && y > 0; } },
    { cls:'accent', label:'超跌反弹', test:function(x, y){ return x > 0 && y <= 0; } },
    { cls:'warn',   label:'高位回落', test:function(x, y){ return x <= 0 && y > 0; } },
    { cls:'down',   label:'弱势延续', test:function(x, y){ return x <= 0 && y <= 0; } }
  ];
  var html = '';
  groups.forEach(function(g){
    var arr = pts.filter(function(b){
      var yv = b[yKey];
      if(yv === null || yv === undefined) return false;
      return g.test(b.pct || 0, yv);
    }).sort(function(a, b){ return (b.amt || 0) - (a.amt || 0); });
    var items = arr.slice(0, 3).map(function(b){
      var yv = b[yKey];
      return '<div class="rot-item" data-rot-name="' + esc(b.name) + '"><span>' + esc(b.name) + '</span>' +
        '<b class="' + clsOf(b.pct, 0) + '">' + fmtPct(b.pct) + '</b><i>' + (yv > 0 ? '+' : '') + yv.toFixed(1) + '%</i></div>';
    }).join('') || '<div class="rot-empty">暂无</div>';
    html += '<div class="rot-group"><div class="rot-head ' + g.cls + '">' + g.label + '<em>' + arr.length + '</em></div>' + items + '</div>';
  });
  mkSetHTML(box, html);
}
function renderRotLegend(){
  var box = $('#mkRotLegend');
  if(!box) return;
  if(MK.rotView === 'heat'){
    mkSetHTML(box, '<span class="lg-dot up"></span>上涨 <span class="lg-dot down"></span>下跌 · 面积=成交额 · 最多显示成交额前 40 个板块 · 点击方块查看成分股');
    return;
  }
  var yLabel = MK.rotYLabel || '较采样起点';
  var note = MK.rotYKey === 'd5'
    ? '纵轴为 5 日涨跌幅（由本地按交易日积累）'
    : '纵轴为较采样起点涨跌（本地持续采样，5 日历史积累后自动切换）';
  mkSetHTML(box, '<span>横轴 今日涨跌幅</span><span>纵轴 ' + yLabel + '</span><span>气泡大小 = 成交额</span><span>' + note + '</span><span>点击气泡查看成分股</span>');
  if(MK.rotYKey === 'd5') box.setAttribute('data-y', 'd5'); else box.setAttribute('data-y', 'delta');
}

/* ==================== 区块六：涨跌停池 / 涨停强度 ==================== */
function mkPoolTime(v){
  var s = String(v || '').replace(/\D/g, '');
  if(s.length === 5) s = '0' + s;
  if(s.length === 6) return s.slice(0, 2) + ':' + s.slice(2, 4);
  if(s.length === 4) return s.slice(0, 2) + ':' + s.slice(2);
  return '--';
}
function renderMkPools(){
  var box = $('#mkPoolList');
  if(!box) return;
  var p = MK.pools;
  if(!p || (!p.up && !p.down && !p.broken)){
    mkSetHTML(box, '<div class="mk-empty">' + (MK.poolFail ? '涨跌停池暂不可用 · 稍后自动重试' : '涨跌停池加载中…') + '</div>');
    setText($('#mkPoolHint'), '--');
    renderPoolStats();
    return;
  }
  var upTc = p.up ? p.up.tc : '--', dtTc = p.down ? p.down.tc : '--', brTc = p.broken ? p.broken.tc : '--';
  var seal = (p.up && p.broken && (p.up.tc + p.broken.tc) > 0) ? Math.round(p.up.tc / (p.up.tc + p.broken.tc) * 100) + '%' : '--';
  setText($('#mkPoolHint'), '涨停 ' + upTc + ' · 跌停 ' + dtTc + ' · 炸板 ' + brTc + ' · 封板率 ' + seal);
  /* 连板梯队 */
  var ladder = $('#mkLadder');
  if(ladder){
    if(p.up && p.up.list && p.up.list.length){
      var groups = {};
      p.up.list.forEach(function(o){
        var n = o.lbc || 1;
        if(n >= 5) n = 5;
        groups[n] = (groups[n] || 0) + 1;
      });
      var keys = Object.keys(groups).map(Number).sort(function(a, b){ return b - a; });
      var html = '<span class="ladder-k">连板梯队</span>';
      keys.forEach(function(n){
        var label = n >= 5 ? '5板+' : (n === 1 ? '首板' : n + '板');
        html += '<span class="ladder-i' + (n >= 3 ? ' hot' : '') + '">' + label + '<b>' + groups[n] + '</b></span>';
      });
      if(ladder.__t !== html){ ladder.__t = html; ladder.innerHTML = html; }
    } else if(ladder.innerHTML){
      ladder.innerHTML = '';
      ladder.__t = '';
    }
  }
  document.querySelectorAll('#mkPoolTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-pool') === MK.poolTab);
  });
  var cur = p[MK.poolTab];
  if(!cur || !cur.list || !cur.list.length){
    mkSetHTML(box, '<div class="mk-empty">' + (MK.poolFail ? '暂不可用 · 稍后自动重试' : '暂无数据') + '</div>');
    renderPoolStats();
    return;
  }
  var tab = MK.poolTab;
  var rowsHtml = cur.list.slice(0, 40).map(function(o){
    var pre = (o.m === 1) ? 'sh' : (/^(4|8|92)/.test(String(o.c)) ? 'bj' : 'sz');
    var price = (parseFloat(o.p) || 0) / 1000;
    var tag, fund, tm;
    if(tab === 'up'){
      tag = (o.lbc || 1) > 1 ? (o.lbc + '连板') : '首板';
      fund = o.fund !== undefined && o.fund !== null ? fmtMoney(o.fund) + '元' : '--';
      tm = mkPoolTime(o.fbt);
    } else if(tab === 'down'){
      tag = (o.days || 1) > 1 ? (o.days + '连跌') : '跌停';
      fund = o.fund !== undefined && o.fund !== null ? fmtMoney(o.fund) + '元' : '--';
      tm = mkPoolTime(o.lbt);
    } else {
      tag = (o.zbc || 1) + '次炸板';
      fund = o.zf !== undefined && o.zf !== null ? '振幅 ' + o.zf.toFixed(1) + '%' : '--';
      tm = mkPoolTime(o.fbt);
    }
    return '<div class="mk-prow" data-tx="' + pre + o.c + '" title="' + esc(o.n) + ' ' + o.c + ' · 点击打开行情页">' +
      '<span class="pn"><b>' + esc(o.n) + '</b><i>' + o.c + ' · ' + price.toFixed(2) + ' · ' + esc(o.hybk || '') + '</i></span>' +
      '<span class="lbc' + (tab === 'down' ? ' dn' : '') + '">' + tag + '</span>' +
      '<span class="fd">' + fund + '</span>' +
      '<span class="ft">' + tm + '</span>' +
    '</div>';
  }).join('');
  mkSetHTML(box, rowsHtml);
  renderPoolStats();
}
function renderPoolStats(){
  var box = $('#mkPoolStats');
  if(!box) return;
  var p = MK.pools;
  if(!p || (!p.up && !p.down && !p.broken)){
    mkSetHTML(box, '<div class="mk-empty">等待涨跌停数据…</div>');
    setText($('#mkPoolStatsNote'), '--');
    return;
  }
  var up = p.up ? p.up.tc : null, dn = p.down ? p.down.tc : null, br = p.broken ? p.broken.tc : null;
  var lbCount = 0, maxLb = 0, lb2 = 0, lb3 = 0;
  var fundSum = 0, fundCnt = 0, early = 0;
  if(p.up && p.up.list){
    p.up.list.forEach(function(o){
      var n = o.lbc || 1;
      if(n >= 2){ lbCount++; maxLb = Math.max(maxLb, n); }
      if(n === 2) lb2++;
      if(n >= 3) lb3++;
      if(o.fund){ fundSum += o.fund; fundCnt++; }
      if(o.fbt && o.fbt <= 100000) early++;
    });
  }
  var seal = (up !== null && br !== null && up + br > 0) ? Math.round(up / (up + br) * 100) : null;
  var avgFund = fundCnt ? fundSum / fundCnt : null;
  var cells = [
    ['涨停', up === null ? '--' : up + ' 家', 'up'],
    ['跌停', dn === null ? '--' : dn + ' 家', 'down'],
    ['炸板', br === null ? '--' : br + ' 家', 'warn'],
    ['封板率', seal === null ? '--' : seal + '%', seal === null ? '' : (seal >= 70 ? 'up' : (seal < 50 ? 'down' : ''))],
    ['连板', lbCount ? lbCount + ' 家' : '0 家', lbCount ? 'up' : ''],
    ['最高连板', maxLb ? maxLb + ' 板' : '--', maxLb >= 3 ? 'up' : ''],
    ['2板 / 3板+', (lb2 || lb3) ? ('2板 ' + lb2 + ' · 3板+ ' + lb3) : '--', ''],
    ['10点前封板', p.up ? early + ' 家' : '--', ''],
    ['平均封单', avgFund === null ? '--' : fmtMoney(avgFund) + '元', '']
  ];
  var html = cells.map(function(c){
    return '<div class="ps-cell"><span>' + c[0] + '</span><b class="' + c[2] + '">' + c[1] + '</b></div>';
  }).join('');
  mkSetHTML(box, html);
  var note = '炸板率 ' + (up !== null && br !== null && up + br > 0 ? Math.round(br / (up + br) * 100) + '%' : '--') +
    ' · 数据来源：东财涨停 / 跌停 / 炸板池（沪深京）';
  setText($('#mkPoolStatsNote'), note);
}

/* ==================== 缓存与热启动 ==================== */
function mkSaveCache(){
  var now = Date.now();
  if(MK.cacheSaveAt && now - MK.cacheSaveAt < 30000) return;
  MK.cacheSaveAt = now;
  MK.cacheAt = now;
  mkSave(MK_CACHE_KEY, {
    at: now,
    breadth: MK.breadth,
    pools: MK.pools,
    boards: MK.boards,
    flow: MK.flow,
    margin: MK.margin
  });
}
function mkHydrate(){
  /* 板块历史 / 情绪走势 / 采样快照：按日期恢复 */
  MK.boardHist = mkLoad(MK_HIST_KEY, null) || {};
  mkPulseLoad();
  mkSnapInit();
  var f = mkLoad(MK_FLOW_KEY, null), mg = mkLoad(MK_MARGIN_KEY, null);
  if(f && f.rows && f.rows.length && Date.now() - (f.at || 0) < 8 * 86400000) MK.flow = f.rows;
  if(mg && mg.data && mkDateStr(new Date(mg.at || 0)) === mkDateStr()) MK.margin = mg.data;
  var c = mkLoad(MK_CACHE_KEY, null);
  if(c && c.at && mkDateStr(new Date(c.at)) === mkDateStr()){
    if(c.breadth) MK.breadth = c.breadth;
    if(c.pools) MK.pools = c.pools;
    if(c.boards){ MK.boards = c.boards; mkDeriveBoards('ind'); mkDeriveBoards('con'); }
    if(c.flow) MK.flow = c.flow;
    if(c.margin) MK.margin = c.margin;
    MK.cacheAt = c.at;
    return true;
  }
  return false;
}
function mkRenderCached(){
  renderMkBreadth();
  renderMkDist();
  renderPulse();
  renderBoardTable();
  renderRotation();
  renderFlow();
  renderMkPools();
}

/* ==================== 调度：刷新 ==================== */
function mkRefresh(force){
  if(!MK.open) return;
  var now = Date.now();
  if(force || now - MK.trendAt > 45000){
    if(force || !MK.trendBusy){
      mkLoadTrendAll();
    }
  }
  if(force || now - MK.breadthAt > 20000){
    if(!MK.breadthBusy){
      MK.breadthBusy = true;
      MK.breadthAt = now;
      mkFetchBreadth().then(function(d){
        MK.breadth = d;
        MK.breadthBusy = false;
        renderMkBreadth();
        renderMkDist();
        mkSamplePulse();
        mkSaveCache();
      }).catch(function(){
        MK.breadthBusy = false;
        if(!MK.breadth) renderMkDist(true);
      });
    }
  }
  if(force || now - MK.poolAt > 45000){
    if(!MK.poolBusy){
      MK.poolBusy = true;
      MK.poolAt = now;
      mkFetchPools().then(function(d){
        if(d && (d.up || d.down || d.broken)){ MK.pools = d; MK.poolFail = !(d.up || d.down); }
        else MK.poolFail = !MK.pools;
      }).catch(function(){ MK.poolFail = !MK.pools; }).then(function(){
        MK.poolBusy = false;
        renderMkBreadth();
        renderMkPools();
        mkSamplePulse();
        mkSaveCache();
      });
    }
  }
  if(force || now - MK.boardAt > 60000){
    mkFetchBoards();
  }
  if(force || now - MK.flowAt > 300000 || (!MK.flow && now - MK.flowAt > 45000)){
    if(!MK.flowBusy){
      MK.flowBusy = true;
      MK.flowAt = now;
      mkFetchFlow().then(function(rows){
        MK.flow = rows;
        MK.flowFail = false;
        mkSave(MK_FLOW_KEY, { at:Date.now(), rows:rows });
        renderFlow();
        mkSaveCache();
      }).catch(function(){
        MK.flowFail = true;
        MK.flowAt = Date.now() - 240000;   /* 失败后约 60 秒再试 */
        renderFlow();
      }).then(function(){ MK.flowBusy = false; });
    }
  }
  if(force || now - MK.marginAt > 1800000){
    mkFetchMargin().then(function(d){
      MK.margin = d;
      MK.marginAt = Date.now();
      mkSave(MK_MARGIN_KEY, { at:Date.now(), data:d });
      renderMkBreadth();
    }).catch(function(){});
  }
  if(MK.mode === 'day' && (force || now - MK.klineAt > 300000)){
    mkFetchKlineSel(false);
  } else if(!MK.klines[MK.sel] || now - (MK.klines[MK.sel].at || 0) > 300000){
    mkFetchKlineSel(false);
  }
}
function mkTick(){
  if(!MK.open || document.hidden) return;
  updateMkCards();
  renderMkBreadth();
  renderTrendRead();
  mkRefresh(false);
}
function mkShow(on){
  MK.open = !!on;
  document.body.classList.toggle('view-market', !!on);
  var nav = $('#mainNav');
  if(nav) nav.querySelectorAll('button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-nav') === (on ? 'market' : 'stock'));
  });
  if(on){
    mkBuildCards();
    mkHydrate();
    mkSelect(MK.sel);
    mkRenderCached();
    mkRefresh(true);
    setTimeout(function(){ mkDrawSparks(); drawMkChart(); drawRotation(); }, 80);
  } else {
    var st = activeSt();
    if(st){
      st.chartSig = '';
      markDirty('side');
      markDirty('header:' + st.cfg.code);
      markDirty('ind:' + st.cfg.code);
      markDirty('bids:' + st.cfg.code);
      markDirty('charts:' + st.cfg.code);
      markDirty('acct');
      markDirty('status');
    }
    setTimeout(function(){ if(!MK.open){ var s2 = activeSt(); if(s2){ s2.chartSig = ''; drawStock(s2); } } }, 60);
  }
}

/* ==================== 板块成分股抽屉 ==================== */
function fetchSinaBoardStocks(node){
  return new Promise(function(resolve, reject){
    var cb = '__bdcb' + (++seq);
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ finish(null); }, 9000);
    function finish(rows){
      if(settled) return;
      settled = true;
      clearTimeout(timer);
      try{ s.remove(); }catch(e){}
      try{ delete window[cb]; }catch(e2){ window[cb] = undefined; }
      if(!rows || !rows.length){ reject(new Error('board stocks empty')); return; }
      var out = [];
      for(var i = 0; i < rows.length; i++){
        var r = rows[i];
        var pct = parseFloat(r.changepercent);
        var price = parseFloat(r.trade);
        if(!isFinite(pct) || !isFinite(price) || price <= 0) continue;
        out.push({
          code:String(r.code), name:String(r.name || ''), price:price, pct:pct,
          amount:parseFloat(r.amount) || 0, turn:parseFloat(r.turnoverratio) || 0
        });
      }
      if(!out.length){ reject(new Error('board stocks empty')); return; }
      resolve(out);
    }
    s.onload = function(){ finish(window[cb]); };
    s.onerror = function(){ finish(null); };
    s.src = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/jsonp_v2.php/var%20' + cb +
      '=/Market_Center.getHQNodeData?page=1&num=80&sort=changepercent&asc=0&node=' + encodeURIComponent(node) +
      '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
function bdKindLabel(kind){
  return kind === 'con' ? '概念板块' : '行业板块';
}
function bdFindBoard(code, name, kind){
  var k = (kind === 'con' || kind === 'ind') ? kind : MK.boardKind;
  var list = mkBoardList(k);
  for(var i = 0; i < list.length; i++){
    if((code && list[i].code === code) || (name && list[i].name === name)) return list[i];
  }
  return null;
}
function renderBdSummary(board, rows){
  var box = $('#bdSummary');
  if(!box) return;
  if(!board && !rows){ mkSetHTML(box, '<div class="bd-sum-empty">--</div>'); return; }
  var up = 0, dn = 0, flat = 0, amt = 0, sumPct = 0;
  (rows || []).forEach(function(x){
    if(x.pct > 0) up++; else if(x.pct < 0) dn++; else flat++;
    amt += x.amount || 0;
    sumPct += x.pct;
  });
  var cells = [];
  if(board){
    cells.push(['板块涨跌', fmtPct(board.pct), clsOf(board.pct, 0)]);
    cells.push(['5日', board.d5 === null || board.d5 === undefined ? '--' : fmtPct(board.d5), board.d5 === null || board.d5 === undefined ? '' : clsOf(board.d5, 0)]);
    cells.push(['20日', board.d20 === null || board.d20 === undefined ? '--' : fmtPct(board.d20), board.d20 === null || board.d20 === undefined ? '' : clsOf(board.d20, 0)]);
    cells.push(['成交额', fmtMoney(board.amt), '']);
  } else {
    cells.push(['成交额', fmtMoney(amt), '']);
  }
  if(rows && rows.length){
    cells.push(['成分涨跌', up + ' / ' + dn, up >= dn ? 'up' : 'down']);
    cells.push(['平均涨幅', fmtPct(sumPct / rows.length), clsOf(sumPct, 0)]);
  }
  mkSetHTML(box, cells.map(function(c){
    return '<div class="bd-sum-item"><span>' + c[0] + '</span><b class="' + c[2] + '">' + c[1] + '</b></div>';
  }).join(''));
}
function openBoardDrawer(code, name, kind, pct, count){
  if(!code) return;
  BD.open = true;
  BD.code = code;
  BD.name = name || code;
  BD.kind = kind || '';
  BD.pct = pct;
  BD.count = count || 0;
  BD.list = null;
  BD.sort = 'up';
  BD.filter = '';
  BD.loading = true;
  var board = bdFindBoard(code, name, kind);
  BD.d5 = board ? board.d5 : null;
  BD.d20 = board ? board.d20 : null;
  var modal = $('#bdModal');
  if(modal) modal.classList.add('show');
  setText($('#bdTitle'), BD.name);
  setText($('#bdMeta'), bdKindLabel(kind) + ' · ' + (pct === null || isNaN(pct) ? '--' : fmtPct(pct)) + ' · ' + BD.count + '只');
  setText($('#bdCount'), '--');
  var input = $('#bdFilter');
  if(input) input.value = '';
  renderBdSummary(board, null);
  var list = $('#bdList');
  if(list) list.innerHTML = '<div class="mk-empty">成分股加载中…</div>';
  document.querySelectorAll('#bdTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-bd-sort') === 'up');
  });
  fetchSinaBoardStocks(code).then(function(rows){
    if(!BD.open || BD.code !== code) return;
    BD.list = rows;
    BD.loading = false;
    renderBdSummary(board, rows);
    renderBdList();
  }).catch(function(){
    BD.loading = false;
    if(!BD.open || BD.code !== code) return;
    var box = $('#bdList');
    if(box) box.innerHTML = '<div class="mk-empty">成分股暂不可用 · 稍后重试</div>';
  });
}
function closeBoardDrawer(){
  BD.open = false;
  var modal = $('#bdModal');
  if(modal) modal.classList.remove('show');
}
function renderBdList(){
  var box = $('#bdList');
  if(!box) return;
  if(!BD.list){
    if(!BD.loading) box.innerHTML = '<div class="mk-empty">成分股加载中…</div>';
    return;
  }
  var filter = (BD.filter || '').trim().toLowerCase();
  var arr = BD.list.filter(function(x){
    if(!filter) return true;
    return x.name.toLowerCase().indexOf(filter) >= 0 || x.code.indexOf(filter) >= 0;
  });
  if(BD.sort === 'amt') arr.sort(function(a, b){ return b.amount - a.amount; });
  else arr.sort(function(a, b){ return BD.sort === 'up' ? b.pct - a.pct : a.pct - b.pct; });
  var html = arr.map(function(x){
    var c = clsOf(x.pct, 0);
    var inWl = !!spotOf(x.code);
    return '<div class="bd-row" data-code="' + x.code + '" data-name="' + esc(x.name) + '">' +
      '<span class="bn"><b>' + esc(x.name) + '</b><i>' + x.code + ' · 换手 ' + fmt(x.turn, 2) + '%</i></span>' +
      '<span class="bp">' + fmt(x.price) + '</span>' +
      '<span class="bpc ' + c + '">' + fmtPct(x.pct) + '</span>' +
      '<span class="ba">额 ' + fmtMoney(x.amount) + '</span>' +
      '<button type="button" class="bd-add' + (inWl ? ' added' : '') + '">' + (inWl ? '已自选' : '+自选') + '</button>' +
    '</div>';
  }).join('');
  mkSetHTML(box, html || '<div class="mk-empty">没有匹配的成分股</div>');
  setText($('#bdCount'), '共 ' + arr.length + ' 只');
}
function bdOpenStock(code, name){
  if(!code) return;
  if(!spotOf(code)){
    if(watchlist.length >= MAX_WL){ window.alert('自选股已达上限 ' + MAX_WL + ' 只'); return; }
    var s = normStock({ code:code, name:name });
    watchlist.push(s);
    saveWL();
    ensureState(s);
    renderSideList();
  }
  closeBoardDrawer();
  mkShow(false);
  switchStock(code);
}
function openBoardByName(name){
  if(!name) return false;
  var kinds = ['ind','con'];
  for(var i = 0; i < kinds.length; i++){
    var list = mkBoardList(kinds[i]);
    for(var j = 0; j < list.length; j++){
      if(list[j].name === name){
        mkShow(true);
        setTimeout(function(){
          openBoardDrawer(list[j].code, list[j].name, kinds[i], list[j].pct, list[j].count);
        }, 30);
        return true;
      }
    }
  }
  return false;
}

/* ==================== 交互绑定 ==================== */
var mkRotBound = false;
function mkBindRotation(){
  if(mkRotBound) return;
  mkRotBound = true;
  var box = $('#mkRotBox');
  var cv = $('#mkRotCanvas');
  if(!box || !cv) return;
  function pos(ev){
    var r = cv.getBoundingClientRect();
    return { x:ev.clientX - r.left, y:ev.clientY - r.top, w:r.width, h:r.height };
  }
  function hitTest(mx, my){
    if(MK.rotView === 'heat'){
      var rects = MK.heatRects || [];
      for(var i = 0; i < rects.length; i++){
        var r = rects[i];
        if(mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) return i;
      }
      return -1;
    }
    var pts = MK.rotPts || [];
    if(!pts.length) return -1;
    var W = cv.clientWidth, H = cv.clientHeight;
    var padL = 44, padR = 16, padT = 18, padB = 28;
    var cw = W - padL - padR, ch = H - padT - padB;
    var maxX = 0.4, maxY = 0.4, maxAmt = 1, yKey = MK.rotYKey || 'delta';
    pts.forEach(function(b){
      maxX = Math.max(maxX, Math.abs(b.pct || 0));
      var yv = b[yKey];
      if(yv !== null && yv !== undefined) maxY = Math.max(maxY, Math.abs(yv));
      maxAmt = Math.max(maxAmt, b.amt || 0);
    });
    maxX = Math.ceil(maxX * 1.2 * 10) / 10;
    maxY = Math.ceil(maxY * 1.2 * 10) / 10;
    var midX = padL + cw / 2, midY = padT + ch / 2;
    var best = -1, bd = 16;
    for(var j = 0; j < pts.length; j++){
      var b = pts[j], yv2 = b[yKey];
      if(yv2 === null || yv2 === undefined) continue;
      var x = midX + (b.pct || 0) / maxX * (cw / 2);
      var y = midY - yv2 / maxY * (ch / 2);
      var d = Math.sqrt((x - mx) * (x - mx) + (y - my) * (y - my));
      if(d < bd){ bd = d; best = j; }
    }
    return best;
  }
  function schedule(){
    if(MK.rotRaf !== null) return;
    MK.rotRaf = requestAnimationFrame(function(){ MK.rotRaf = null; drawRotation(); });
  }
  cv.addEventListener('mousemove', function(ev){
    var p = pos(ev);
    var idx = hitTest(p.x, p.y);
    if(MK.rotView === 'heat'){
      if(idx !== MK.heatHover){ MK.heatHover = idx; schedule(); }
      else if(idx >= 0){ /* 提示位置随鼠标 */ }
      if(idx < 0) mkRotHideTip();
    } else {
      if(idx !== MK.rotHover){ MK.rotHover = idx; schedule(); }
      else if(idx < 0) mkRotHideTip();
    }
  });
  cv.addEventListener('mouseleave', function(){
    if(MK.rotHover !== -1 || MK.heatHover !== -1){
      MK.rotHover = -1; MK.heatHover = -1; schedule();
    }
    mkRotHideTip();
  });
  cv.addEventListener('click', function(ev){
    var p = pos(ev);
    var idx = hitTest(p.x, p.y);
    var b = null;
    if(MK.rotView === 'heat'){ if(idx >= 0 && MK.heatRects[idx]) b = MK.heatRects[idx].item; }
    else { if(idx >= 0) b = (MK.rotPts || [])[idx]; }
    if(b){
      openBoardDrawer(b.code, b.name, MK.rotKind, b.pct, b.count);
    }
  });
}
function bindMainNav(){
  var nav = $('#mainNav');
  if(nav) nav.addEventListener('click', function(ev){
    var b = ev.target.closest ? ev.target.closest('button') : null;
    if(!b) return;
    mkShow(b.getAttribute('data-nav') === 'market');
  });
  var bar = $('#indexBar');
  if(bar) bar.addEventListener('click', function(ev){
    var item = ev.target.closest ? ev.target.closest('.index-item') : null;
    if(!item) return;
    mkShow(true);
    mkSelect(item.getAttribute('data-ix'));
    mkRefresh(true);
  });
  var tabs = $('#mkTabs');
  if(tabs) tabs.addEventListener('click', function(ev){
    var b = ev.target.closest ? ev.target.closest('button') : null;
    if(!b) return;
    var m = b.getAttribute('data-mkmode');
    if(MK.mode === m) return;
    MK.mode = m;
    tabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
    if(m === 'day') mkFetchKlineSel(true);
    drawMkChart();
  });
  /* 指数卡片 / 板块表 / 轮动图 / 热力图 */
  mkBindRotation();
  /* 板块表：行业 / 概念 切换 */
  var kindTabs = $('#mkKindTabs');
  if(kindTabs) kindTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    var k = b.getAttribute('data-kind');
    if(k === MK.boardKind) return;
    MK.boardKind = k;
    mkSavePref();
    renderBoardTable();
  });
  var sortTabs = $('#mkSortTabs');
  if(sortTabs) sortTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    MK.boardSort = b.getAttribute('data-sort');
    mkSavePref();
    renderBoardTable();
  });
  var rotKindTabs = $('#mkRotKindTabs');
  if(rotKindTabs) rotKindTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    var k = b.getAttribute('data-rot-kind');
    if(k === MK.rotKind) return;
    MK.rotKind = k;
    rotKindTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
    MK.rotHover = -1; MK.heatHover = -1;
    mkSavePref();
    drawRotation();
  });
  var rotViewTabs = $('#mkRotViewTabs');
  if(rotViewTabs) rotViewTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    var v = b.getAttribute('data-rot-view');
    if(v === MK.rotView) return;
    MK.rotView = v;
    rotViewTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
    MK.rotHover = -1; MK.heatHover = -1;
    mkSavePref();
    drawRotation();
  });
  /* 同步初始 tab 高亮 */
  if(rotKindTabs) rotKindTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x.getAttribute('data-rot-kind') === MK.rotKind); });
  if(rotViewTabs) rotViewTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x.getAttribute('data-rot-view') === MK.rotView); });
  var flowTabs = $('#mkFlowTabs');
  if(flowTabs){
    flowTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', parseInt(x.getAttribute('data-flow'), 10) === MK.flowDays); });
    flowTabs.addEventListener('click', function(ev){
      var b = ev.target.closest('button');
      if(!b) return;
      MK.flowDays = parseInt(b.getAttribute('data-flow'), 10) === 10 ? 10 : 5;
      flowTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
      mkSavePref();
      renderFlow();
    });
  }
  /* 板块行点击 → 成分股抽屉 */
  var rowsBox = $('#mkBoardRows');
  if(rowsBox) rowsBox.addEventListener('click', function(ev){
    var row = ev.target.closest('.mk-brow');
    if(!row) return;
    openBoardDrawer(
      row.getAttribute('data-code'),
      row.getAttribute('data-name'),
      row.getAttribute('data-kind'),
      parseFloat(row.getAttribute('data-pct')),
      parseInt(row.getAttribute('data-count'), 10) || 0
    );
  });
  /* 轮动侧栏点击 → 成分股抽屉 */
  var rotSide = $('#mkRotSide');
  if(rotSide) rotSide.addEventListener('click', function(ev){
    var item = ev.target.closest('.rot-item');
    if(!item) return;
    var name = item.getAttribute('data-rot-name');
    var list = mkBoardList(MK.rotKind);
    for(var i = 0; i < list.length; i++){
      if(list[i].name === name){ openBoardDrawer(list[i].code, list[i].name, MK.rotKind, list[i].pct, list[i].count); return; }
    }
  });
  var bdClose = $('#bdClose');
  if(bdClose) bdClose.addEventListener('click', closeBoardDrawer);
  var bdModal = $('#bdModal');
  if(bdModal) bdModal.addEventListener('click', function(ev){
    if(ev.target === bdModal) closeBoardDrawer();
  });
  var bdTabs = $('#bdTabs');
  if(bdTabs) bdTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    BD.sort = b.getAttribute('data-bd-sort');
    bdTabs.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
    renderBdList();
  });
  var bdFilter = $('#bdFilter');
  if(bdFilter) bdFilter.addEventListener('input', function(){
    BD.filter = bdFilter.value || '';
    renderBdList();
  });
  var bdList = $('#bdList');
  if(bdList) bdList.addEventListener('click', function(ev){
    var row = ev.target.closest('.bd-row');
    if(!row) return;
    bdOpenStock(row.getAttribute('data-code'), row.getAttribute('data-name'));
  });
  var poolTabs = $('#mkPoolTabs');
  if(poolTabs) poolTabs.addEventListener('click', function(ev){
    var b = ev.target.closest('button');
    if(!b) return;
    MK.poolTab = b.getAttribute('data-pool');
    mkSavePref();
    renderMkPools();
  });
  var poolList = $('#mkPoolList');
  if(poolList) poolList.addEventListener('click', function(ev){
    var row = ev.target.closest('.mk-prow');
    if(!row) return;
    var tx = row.getAttribute('data-tx');
    if(tx) window.open('https://gu.qq.com/' + tx + '/gp', '_blank');
  });
  window.addEventListener('resize', function(){
    if(!MK.open) return;
    mkDrawSparks();
    drawMkChart();
    drawRotation();
    renderPulse();
    renderFlow();
  });
  /* 快捷键：1 盯盘 / 2 大盘 / ↑↓ 切股 / T K 切视图 / [ ] 切副图 / D W M 切周期 */
  document.addEventListener('keydown', function(ev){
    if(ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var t = ev.target;
    if(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if(ev.key === 'Escape'){
      if(BD.open){ closeBoardDrawer(); return; }
      var gm = $('#gubaModal');
      if(gm && gm.classList.contains('show')){ closeGuba(); return; }
      var pm = $('#posModal');
      if(pm && pm.classList.contains('show')){ $('#posClose').click(); return; }
      var pw = $('#pwdModal');
      if(pw && pw.classList.contains('show')){ $('#pwdClose').click(); return; }
      var dg = $('#diagModal');
      if(dg && dg.classList.contains('show')){ dg.classList.remove('show'); return; }
      var wpp = $('#watchPanel');
      if(wpp && wpp.classList.contains('on')){ $('#wpClose').click(); return; }
      return;
    }
    if(BD.open) return;
    if(document.querySelector('.dp-modal.show')) return;
    if(ev.key === '1' && MK.open){ mkShow(false); return; }
    if(ev.key === '2' && !MK.open){ mkShow(true); return; }
    if(MK.open) return;
    if(ev.key === 'ArrowUp' || ev.key === 'ArrowDown'){
      stepActive(ev.key === 'ArrowUp' ? -1 : 1);
      ev.preventDefault();
      return;
    }
    var k = String(ev.key).toLowerCase();
    if(k === 't' || k === 'k'){
      var vb = document.querySelector('.tab-group button[data-view="' + (k === 't' ? 'trend' : 'kline') + '"]');
      if(vb){ vb.click(); ev.preventDefault(); }
      return;
    }
    if(ev.key === '[' || ev.key === ']'){
      var btns = Array.prototype.slice.call(document.querySelectorAll('.sub2-tabs button'));
      if(!btns.length) return;
      var cur = -1;
      btns.forEach(function(b, i){ if(b.classList.contains('active')) cur = i; });
      var next = ev.key === ']' ? (cur + 1) % btns.length : (cur <= 0 ? btns.length - 1 : cur - 1);
      btns[next].click();
      ev.preventDefault();
      return;
    }
    if(k === 'd' || k === 'w' || k === 'm'){
      var klt = k === 'd' ? 'day' : (k === 'w' ? 'week' : 'month');
      if(ui.view !== 'kline'){
        var kb = document.querySelector('.tab-group button[data-view="kline"]');
        if(kb) kb.click();
      }
      setTimeout(function(){
        var pb = document.querySelector('.kb-grp button[data-klt="' + klt + '"]');
        if(pb) pb.click();
      }, 30);
      ev.preventDefault();
    }
  });
}
