/* ==================== 指数条 ==================== */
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
    var now = num(st.data.f43), pct = num(st.data.f170), chg = num(st.data.f169);
    var c = clsOf(pct, 0);
    var arrow = pct > 0 ? '↑' : (pct < 0 ? '↓' : '');
    var vEl = item.querySelector('.idx-val'), pEl = item.querySelector('.idx-pct');
    vEl.textContent = fmt(now);
    vEl.className = 'idx-val ' + c;
    pEl.textContent = arrow + fmtPct(pct);
    pEl.className = 'idx-pct ' + c;
  });
}

/* ==================== 大盘概览 ==================== */
var MK = {
  built:false, open:false, sel:'1.000001', mode:'trend',
  trends:{}, trendAt:0,
  klines:{}, klineAt:0, klineLoading:false,
  breadth:null, breadthAt:0, breadthBusy:false,
  limits:null, limitAt:0, limitBusy:false,
  boards:null, boardAt:0, boardBusy:false, boardFail:false,
  pools:null, poolAt:0, poolBusy:false, poolFail:false,
  margin:null, marginAt:0,
  indDir:'up', conDir:'up', poolTab:'up',
  hoverIdx:-1, raf:null
};
/* 市场两融（沪深北合计，交易所 T-1）：每 10 分钟更新一次 */
var MK_MARGIN_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_RZRQ_LSHJ'
  + '&columns=ALL&pageNumber=1&pageSize=2&sortColumns=DIM_DATE&sortTypes=-1&source=WEB&client=WEB';
function mkFetchMargin(){
  return fetch(MK_MARGIN_URL).then(function(r){
    if(!r.ok) throw new Error('margin http ' + r.status);
    return r.json();
  }).then(function(d){
    var rows = d && d.result && d.result.data;
    if(!rows || !rows.length) throw new Error('bad margin');
    return { cur:rows[0], prev:rows[1] || null };
  });
}
var BD = { open:false, code:'', name:'', kind:'', pct:null, count:0, list:null, sort:'up', filter:'', loading:false };
var MK_SEL_KEY = 'dp_mk_sel_v2';
var MK_DIR_KEY = 'dp_mk_dirs_v1';
(function(){
  try{
    var s = localStorage.getItem(MK_SEL_KEY) || localStorage.getItem('dp_mk_sel');
    for(var i = 0; i < INDEXES.length; i++){ if(INDEXES[i].secid === s) MK.sel = s; }
    var d = JSON.parse(localStorage.getItem(MK_DIR_KEY) || '{}');
    if(d.ind === 'down' || d.ind === 'up') MK.indDir = d.ind;
    if(d.con === 'down' || d.con === 'up') MK.conDir = d.con;
    if(d.pool === 'down' || d.pool === 'up') MK.poolTab = d.pool;
  }catch(e){}
})();
function mkSaveDirs(){
  try{ localStorage.setItem(MK_DIR_KEY, JSON.stringify({ ind:MK.indDir, con:MK.conDir, pool:MK.poolTab })); }catch(e){}
}
function mkIndexOf(secid){
  for(var i = 0; i < INDEXES.length; i++){ if(INDEXES[i].secid === secid) return INDEXES[i]; }
  return INDEXES[0];
}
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
  if(!MK.trends[secid]) mkLoadTrend(ix);
  if(MK.mode === 'day') mkFetchKlineSel(true);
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
function mkShow(on){
  MK.open = !!on;
  document.body.classList.toggle('view-market', !!on);
  var nav = $('#mainNav');
  if(nav) nav.querySelectorAll('button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-nav') === (on ? 'market' : 'stock'));
  });
  if(on){
    mkBuildCards();
    mkSelect(MK.sel);
    mkRefresh(true);
    setTimeout(function(){ mkDrawSparks(); drawMkChart(); }, 60);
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
function mkFetchTrend(ix){
  return fetchTX('https://ifzq.gtimg.cn/appstock/app/minute/query?code=' + ix.tx + '&_var=__VAR__').then(function(tx){
    if(!tx) return null;
    var pts = parseTencentTrends(tx, ix.tx);
    if(!pts) return null;
    var pre = null;
    try{ pre = parseFloat(tx.data[ix.tx].qt[ix.tx][4]); }catch(e){}
    return { points:pts, preClose:pre, at:Date.now() };
  });
}
/* 指数日K：腾讯前复权优先；北证50 等历史不足时回退新浪日K */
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
  return fetchTX('https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + ix.tx + ',day,,,250,qfq&_var=__VAR__').then(function(tx){
    var arr = tx ? parseTencentKline(tx, ix.tx, 0, 'day') : null;
    if(arr && arr.length >= 20) return arr;
    return fetchSinaIndexKline(ix.tx, 250).catch(function(){ return arr; });
  });
}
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
function mkFetchLimits(){
  var d = todayStr().replace(/-/g, '');
  var base = 'https://push2ex.eastmoney.com/';
  var qs = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1&date=' + d;
  var zt = jsonp(base + 'getTopicZTPool?' + qs + '&sort=fbt:asc', 0, 5000).then(function(r){ return r && r.data ? r.data.tc : null; }).catch(function(){ return null; });
  var dt = jsonp(base + 'getTopicDTPool?' + qs + '&sort=fund:asc', 0, 5000).then(function(r){ return r && r.data ? r.data.tc : null; }).catch(function(){ return null; });
  return Promise.all([zt, dt]).then(function(a){ return { up:a[0], down:a[1] }; });
}
/* 涨跌停池：名称 / 连板 / 封单 / 封板时间 / 行业，点击可查看行情 */
function mkFetchPools(){
  var d = todayStr().replace(/-/g, '');
  var base = 'https://push2ex.eastmoney.com/';
  var qs = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=100&date=' + d;
  var up = jsonp(base + 'getTopicZTPool?' + qs + '&sort=fbt:asc', 0, 6000)
    .then(function(r){ return r && r.data ? { tc:r.data.tc || 0, list:r.data.pool || [] } : null; }).catch(function(){ return null; });
  var down = jsonp(base + 'getTopicDTPool?' + qs + '&sort=fund:asc', 0, 6000)
    .then(function(r){ return r && r.data ? { tc:r.data.tc || 0, list:r.data.pool || [] } : null; }).catch(function(){ return null; });
  var broken = jsonp(base + 'getTopicZBPool?' + qs + '&sort=fbt:asc', 0, 6000)
    .then(function(r){ return r && r.data ? { tc:r.data.tc || 0, list:r.data.pool || [] } : null; }).catch(function(){ return null; });
  return Promise.all([up, down, broken]).then(function(a){
    return { up:a[0], down:a[1], broken:a[2], at:Date.now() };
  });
}
/* 行业 / 概念板块：新浪 GBK 脚本，避免东财板块接口的限流 */
var SINA_BOARD_SRC = {
  ind: { url:'https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php', v:'S_Finance_bankuai_sinaindustry' },
  con: { url:'https://vip.stock.finance.sina.com.cn/q/view/newFLJK.php?param=class', v:'S_Finance_bankuai_class' }
};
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
          code:a[0], name:a[1], count:parseInt(a[2], 10) || 0, pct:pct,
          chg:parseFloat(a[4]) || 0, amt:parseFloat(a[7]) || 0,
          leadCode:a[8], leadPct:parseFloat(a[9]) || 0, leadName:a[12]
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
function mkRefreshBoards(force){
  if(MK.boardBusy) return;
  var now = Date.now();
  if(!force && now - MK.boardAt < 60000) return;
  MK.boardBusy = true;
  Promise.all([
    mkLoadSinaBoard('ind').catch(function(){ return null; }),
    mkLoadSinaBoard('con').catch(function(){ return null; })
  ]).then(function(a){
    var got = false;
    MK.boards = MK.boards || {};
    if(a[0] && a[0].length){ MK.boards.ind = a[0]; got = true; }
    if(a[1] && a[1].length){ MK.boards.con = a[1]; got = true; }
    MK.boardFail = !got && !(MK.boards && (MK.boards.ind || MK.boards.con));
    MK.boardAt = Date.now();
  }).catch(function(){
    MK.boardFail = !(MK.boards && (MK.boards.ind || MK.boards.con));
  }).then(function(){
    MK.boardBusy = false;
    renderMkBoards();
  });
}
function mkFetchKlineSel(force){
  var now = Date.now();
  var secid = MK.sel;
  var c = MK.klines[secid];
  if(!force && c && now - c.at < 300000) return;
  if(MK.klineLoading) return;
  MK.klineLoading = true;
  mkFetchKline(mkIndexOf(secid)).then(function(arr){
    if(arr && arr.length) MK.klines[secid] = { arr:arr, at:Date.now() };
  }).catch(function(){}).then(function(){
    MK.klineLoading = false;
    if(MK.open && MK.mode === 'day') drawMkChart();
    if(MK.sel !== secid) mkFetchKlineSel(true);
  });
}
function mkRefresh(force){
  if(!MK.open) return;
  var now = Date.now();
  if(force || now - MK.trendAt > 30000){
    MK.trendAt = now;
    Promise.all(INDEXES.map(function(ix){
      return mkFetchTrend(ix).then(function(d){ if(d) MK.trends[ix.secid] = d; }).catch(function(){});
    })).then(function(){
      mkDrawSparks();
      if(MK.open) drawMkChart();
    });
  }
  if(force || now - MK.breadthAt > 15000){
    MK.breadthAt = now;
    mkFetchBreadth().then(function(d){ MK.breadth = d; renderMkBreadth(); renderMkDist(); })
      .catch(function(){ if(!MK.breadth) renderMkDist(true); });
  }
  if(force || now - MK.limitAt > 30000){
    MK.limitAt = now;
    mkFetchLimits().then(function(d){ MK.limits = d; renderMkBreadth(); }).catch(function(){});
  }
  if(force || now - MK.marginAt > 600000){
    MK.marginAt = now;
    mkFetchMargin().then(function(d){ MK.margin = d; renderMkBreadth(); }).catch(function(){});
  }
  mkRefreshBoards(force);
  if(force || now - MK.poolAt > 30000){
    if(!MK.poolBusy){
      MK.poolBusy = true;
      mkFetchPools().then(function(d){
        if(d && (d.up || d.down)) MK.pools = d;
        MK.poolAt = Date.now();
      }).catch(function(){
        MK.poolFail = !(MK.pools && (MK.pools.up || MK.pools.down));
      }).then(function(){
        MK.poolBusy = false;
        renderMkPools();
      });
    }
  }
  if(MK.mode === 'day') mkFetchKlineSel(force);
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
    if(chgEl){ setText(chgEl, fmtSigned(chg)); setCls(chgEl, clsOf(chg, 0)); }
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
      '<span><i>成交额</i><b>' + (num(q.f48) ? fmtMoney(num(q.f48)) + '元' : '--') + '</b></span>'
    ) : '';
    if(stats.__t !== html){ stats.__t = html; stats.innerHTML = html; }
  }
  var t = $('#mkTime');
  if(t) t.textContent = state.lastTick ? ('更新 ' + clockStr(new Date(state.lastTick))) : '--';
  var dot = $('#mkDot');
  if(dot) dot.className = 'status-dot' + (state.lastOkAt && Date.now() - state.lastOkAt < 6000 ? ' on' : '');
}
function renderMkBreadth(){
  var b = MK.breadth, l = MK.limits;
  var total = 0, ratio = null, ratioTxt = '--';
  if(b){
    total = Math.max(1, b.up + b.flat + b.down);
    setText($('#mkUp'), String(b.up));
    setText($('#mkFlat'), String(b.flat));
    setText($('#mkDown'), String(b.down));
    var ub = $('#mkUpBar'), fb = $('#mkFlatBar'), db = $('#mkDownBar');
    if(ub) ub.style.width = (b.up / total * 100).toFixed(1) + '%';
    if(fb) fb.style.width = (b.flat / total * 100).toFixed(1) + '%';
    if(db) db.style.width = (b.down / total * 100).toFixed(1) + '%';
    ratio = b.down > 0 ? b.up / b.down : null;
    ratioTxt = ratio === null ? (b.up > 0 ? '∞' : '--') : ratio.toFixed(2);
    setText($('#mkRatio'), ratioTxt);
    setText($('#mkRatio2'), ratioTxt);
    /* 情绪指数：涨跌家数差占比 0-100 */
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
  if(l){
    setText($('#mkLimitUp'), l.up === null || l.up === undefined ? '--' : String(l.up));
    setText($('#mkLimitDown'), l.down === null || l.down === undefined ? '--' : String(l.down));
  }
  var sh = state.indexes['1.000001'] && state.indexes['1.000001'].data;
  var sz = state.indexes['0.399001'] && state.indexes['0.399001'].data;
  var bj = state.indexes['0.899050'] && state.indexes['0.899050'].data;
  var amt = (num(sh && sh.f48) || 0) + (num(sz && sz.f48) || 0) + (num(bj && bj.f48) || 0);
  setText($('#mkTurnover'), amt > 0 ? fmtMoney(amt) + '元' : '--');
  /* 市场两融（T-1） */
  var mg = MK.margin && MK.margin.cur;
  if(mg){
    setText($('#mkMargin'), mg.RZYE ? fmtMoney(mg.RZYE) + '元' : '--');
    var net = num(mg.RZJME), netEl = $('#mkMarginNet');
    if(netEl){
      setText(netEl, net === null ? '--' : (net > 0 ? '+' : (net < 0 ? '-' : '')) + fmtMoney(Math.abs(net)) + '元');
      setCls(netEl, net === null ? 'flat' : clsOf(net, 0));
    }
  }
}
function renderMkDist(failed){
  var box = $('#mkDist');
  if(!box) return;
  var b = MK.breadth;
  if(!b || !b.bins){
    box.innerHTML = '<div class="mk-empty">' + (failed ? '涨跌分布暂不可用 · 稍后自动重试' : '涨跌分布加载中…') + '</div>';
    return;
  }
  var max = 1;
  b.bins.forEach(function(x){ var v = x.cls === 'flat' ? x.up : Math.max(x.up, x.down); if(v > max) max = v; });
  var total = b.up + b.flat + b.down;
  var ratio = b.down > 0 ? (b.up / b.down) : null;
  var sum = $('#mkDistSum');
  if(sum){
    sum.innerHTML = '<span>涨跌比 <b>' + (ratio === null ? (b.up > 0 ? '∞' : '--') : ratio.toFixed(2)) + '</b></span>' +
      '<span>上涨占比 <b>' + (total ? (b.up / total * 100).toFixed(1) + '%' : '--') + '</b></span>' +
      '<span>总家数 <b>' + total + '</b></span>';
  }
  box.innerHTML = b.bins.map(function(x){
    var v = x.cls === 'flat' ? x.up : (x.cls === 'up' ? x.up : x.down);
    var w = Math.max(v > 0 ? 2 : 0, v / max * 100);
    var cls = x.cls === 'flat' ? 'flat' : (x.cls === 'up' ? 'up' : 'down');
    return '<div class="mk-dist-row ' + (x.cls === 'up' ? 'hot' : (x.cls === 'down' ? 'cold' : '')) + '">' +
      '<span class="lb">' + x.lb + '</span>' +
      '<span class="bar"><i class="' + cls + '" style="width:' + w.toFixed(1) + '%"></i></span>' +
      '<span class="ct">' + v + '</span></div>';
  }).join('');
  setText($('#mkDistTime'), '更新 ' + clockStr());
}
function mkBoardRowsHTML(id, list, dir){
  var box = $('#' + id);
  if(!box) return;
  if(!list || !list.length){
    box.innerHTML = '<div class="mk-empty">' + (MK.boardFail ? '板块数据暂不可用 · 稍后自动重试' : '板块加载中…') + '</div>';
    return;
  }
  var sorted = list.slice().sort(function(a, b){
    return dir === 'down' ? a.pct - b.pct : b.pct - a.pct;
  });
  var rows = sorted.slice(0, 12);
  var maxAbs = 1;
  rows.forEach(function(r){ maxAbs = Math.max(maxAbs, Math.abs(r.pct)); });
  box.innerHTML = rows.map(function(r, i){
    var c = clsOf(r.pct, 0);
    var w = Math.max(4, Math.min(100, Math.abs(r.pct) / maxAbs * 100));
    var color = r.pct >= 0 ? '#e23b2e' : '#0a9d63';
    var lc = clsOf(r.leadPct, 0);
    return '<div class="mk-brow" data-bd-code="' + esc(r.code) + '" data-bd-name="' + esc(r.name) + '" data-bd-kind="' + id + '"' +
        ' data-bd-pct="' + r.pct.toFixed(2) + '" data-bd-count="' + r.count + '"' +
        ' title="' + esc(r.name) + ' · ' + r.count + '只成分 · 点击查看成分股">' +
      '<span class="rk">' + (i + 1) + '</span>' +
      '<span class="bn"><b>' + esc(r.name) + '</b><i>龙头 <b class="' + lc + '">' + esc(r.leadName || '--') + '</b>' +
        '<em class="' + lc + '">' + fmtPct(r.leadPct) + '</em> · ' + r.count + '只</i></span>' +
      '<span class="bp ' + c + '">' + fmtPct(r.pct) + '</span>' +
      '<span class="bar" style="width:' + w.toFixed(1) + '%;background:' + color + '"></span>' +
    '</div>';
  }).join('');
}
function renderMkBoards(){
  mkBoardRowsHTML('mkIndList', MK.boards && MK.boards.ind, MK.indDir);
  mkBoardRowsHTML('mkConList', MK.boards && MK.boards.con, MK.conDir);
  document.querySelectorAll('#mkIndTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-bd-dir') === MK.indDir);
  });
  document.querySelectorAll('#mkConTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-bd-dir') === MK.conDir);
  });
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
      '=/Market_Center.getHQNodeData?page=1&num=60&sort=changepercent&asc=0&node=' + encodeURIComponent(node) +
      '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
function bdKindLabel(kind){
  return kind === 'mkConList' ? '概念板块' : '行业板块';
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
  var modal = $('#bdModal');
  if(modal) modal.classList.add('show');
  setText($('#bdTitle'), BD.name);
  setText($('#bdMeta'), bdKindLabel(kind) + ' · ' + (pct === null ? '--' : fmtPct(pct)) + ' · ' + BD.count + '只');
  setText($('#bdCount'), '--');
  var input = $('#bdFilter');
  if(input) input.value = '';
  var list = $('#bdList');
  if(list) list.innerHTML = '<div class="mk-empty">成分股加载中…</div>';
  document.querySelectorAll('#bdTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-bd-sort') === 'up');
  });
  fetchSinaBoardStocks(code).then(function(rows){
    BD.list = rows;
    BD.loading = false;
    renderBdList();
  }).catch(function(){
    BD.loading = false;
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
  arr.sort(function(a, b){ return BD.sort === 'up' ? b.pct - a.pct : a.pct - b.pct; });
  box.innerHTML = arr.map(function(x){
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
  var p = MK.pools && MK.pools[MK.poolTab];
  var upP = MK.pools && MK.pools.up;
  var brokenP = MK.pools && MK.pools.broken;
  if(MK.pools){
    var upTc = upP ? upP.tc : '--';
    var brTc = brokenP ? brokenP.tc : null;
    var seal = (upP && brokenP && (upP.tc + brokenP.tc) > 0)
      ? Math.round(upP.tc / (upP.tc + brokenP.tc) * 100) + '%' : '--';
    setText($('#mkPoolHint'), '涨停 ' + upTc + ' · 炸板 ' + (brTc === null ? '--' : brTc) + ' · 封板率 ' + seal);
  }
  /* 连板梯队：按最高连板数聚合 */
  var ladder = $('#mkLadder');
  if(ladder){
    if(upP && upP.list && upP.list.length){
      var groups = {};
      upP.list.forEach(function(o){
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
  if(!p || !p.list || !p.list.length){
    box.innerHTML = '<div class="mk-empty">' + (MK.poolFail ? '涨跌停池暂不可用 · 稍后自动重试' : '涨跌停池加载中…') + '</div>';
    return;
  }
  var isDown = MK.poolTab === 'down';
  box.innerHTML = p.list.slice(0, 24).map(function(o){
    var pre = (o.m === 1) ? 'sh' : (/^(4|8|92)/.test(String(o.c)) ? 'bj' : 'sz');
    var price = (parseFloat(o.p) || 0) / 1000;
    var lbc = isDown ? ((o.days || 1) > 1 ? o.days + '连跌' : '跌停') : ((o.lbc || 1) > 1 ? o.lbc + '连板' : '首板');
    var fund = o.fund !== undefined && o.fund !== null ? fmtMoney(o.fund) + '元' : '--';
    var tm = mkPoolTime(o.fbt || o.lbt);
    return '<div class="mk-prow" data-tx="' + pre + o.c + '" title="' + esc(o.n) + ' ' + o.c + ' · 点击查看行情">' +
      '<span class="pn"><b>' + esc(o.n) + '</b><i>' + o.c + ' · ' + price.toFixed(2) + ' · ' + esc(o.hybk || '') + '</i></span>' +
      '<span class="lbc' + (isDown ? ' dn' : '') + '">' + lbc + '</span>' +
      '<span class="fd">' + fund + '</span>' +
      '<span class="ft">' + tm + '</span>' +
    '</div>';
  }).join('');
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
    MK.mouseX = mx; MK.mouseY = ev.clientY - r.top;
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
    if(!MK.klineLoading) mkFetchKlineSel();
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
        '<span class="t">量</span><b>' + fmtVolShort(k.v) + '</b>');
    }
  } else mkTickTipHide();
}
function mkTick(){
  if(!MK.open || document.hidden) return;
  updateMkCards();
  renderMkBreadth();
  mkRefresh(false);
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
  [['mkIndTabs', 'ind'], ['mkConTabs', 'con']].forEach(function(cfg){
    var box = $('#' + cfg[0]);
    if(!box) return;
    box.addEventListener('click', function(ev){
      var b = ev.target.closest('button');
      if(!b) return;
      var dir = b.getAttribute('data-bd-dir');
      if(cfg[1] === 'ind') MK.indDir = dir; else MK.conDir = dir;
      mkSaveDirs();
      renderMkBoards();
    });
  });
  /* 板块行点击 → 成分股抽屉 */
  ['mkIndList', 'mkConList'].forEach(function(id){
    var list = $('#' + id);
    if(!list) return;
    list.addEventListener('click', function(ev){
      var row = ev.target.closest('.mk-brow');
      if(!row) return;
      openBoardDrawer(
        row.getAttribute('data-bd-code'),
        row.getAttribute('data-bd-name'),
        row.getAttribute('data-bd-kind'),
        parseFloat(row.getAttribute('data-bd-pct')),
        parseInt(row.getAttribute('data-bd-count'), 10) || 0
      );
    });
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
    mkSaveDirs();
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
