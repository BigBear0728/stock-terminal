/* ==================== 数据备份：导出 / 导入 ==================== */
var BACKUP_KEYS = [
  'dp_watchlist_v1', 'dp_holdings_v1', 'dp_cash_v1', 'dp_target_v1',
  'dp_alert_hist_v1', 'dp_alert_cfg_v1', 'dp_alert_stock_v1',
  'dp_watch_cfg_v1', 'dp_klt_cfg_v1', 'dp_sub2_v1', 'dp_sub3_v1',
  'dp_mk_sel_v2', 'dp_mk_dirs_v1', 'dp_heat_win', 'dp_active_v1', 'dp_auction_v1',
  'dp_mk_pref_v2', 'dp_mk_board_hist_v1', 'dp_mk_pulse_v2', 'dp_mk_turnover_v1'
];
function exportBackup(){
  var data = {};
  BACKUP_KEYS.forEach(function(k){
    try{
      var v = localStorage.getItem(k);
      if(v !== null) data[k] = v;
    }catch(e){}
  });
  var obj = {
    app:'盯盘台', version:4, exportedAt:new Date().toISOString(),
    account:(window.DP_AUTH && window.DP_AUTH.user) || '',
    data:data
  };
  var blob = new Blob([JSON.stringify(obj, null, 2)], { type:'application/json;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = 'dingpantai-backup-' + todayStr() + '.json';
  document.body.appendChild(a);
  a.click();
  try{ a.remove(); }catch(e){}
  setTimeout(function(){ URL.revokeObjectURL(url); }, 1200);
}
function importBackup(file){
  if(!file) return;
  var reader = new FileReader();
  reader.onload = function(){
    var obj = null;
    try{ obj = JSON.parse(String(reader.result)); }catch(e){}
    if(!obj || !obj.data || typeof obj.data !== 'object'){
      window.alert('文件格式不对：不是盯盘台备份文件');
      return;
    }
    if(!window.confirm('导入会覆盖当前账号的自选、持仓、提醒与界面设置，确定继续？')) return;
    var n = 0;
    BACKUP_KEYS.forEach(function(k){
      if(!Object.prototype.hasOwnProperty.call(obj.data, k)) return;
      try{
        if(obj.data[k] === null) localStorage.removeItem(k);
        else localStorage.setItem(k, String(obj.data[k]));
        n++;
      }catch(e){}
    });
    window.alert('已导入 ' + n + ' 项数据，页面将刷新');
    location.reload();
  };
  reader.readAsText(file, 'utf-8');
}
function bindDataBackup(){
  var exp = $('#btnExport'), imp = $('#btnImport'), file = $('#importFile');
  if(exp) exp.addEventListener('click', exportBackup);
  if(imp && file){
    imp.addEventListener('click', function(){ file.click(); });
    file.addEventListener('change', function(){
      importBackup(file.files && file.files[0]);
      file.value = '';
    });
  }
}

/* ==================== 诊断信息 ==================== */
function diagRows(){
  var st = activeSt();
  var errs = window.__DP_ERRORS || [];
  var kl = '--';
  if(st && st.kCache){
    kl = Object.keys(st.kCache).map(function(k){ return k + ':' + (st.kCache[k] ? st.kCache[k].length : 0); }).join(' ');
  }
  return [
    ['版本', APP_VERSION],
    ['行情源', state.srcMode === 'em' ? '东财兜底' : '腾讯主源'],
    ['最后行情', state.lastTick ? clockStr(new Date(state.lastTick)) : '--'],
    ['行情失败次数', String(state.failure || 0)],
    ['自选 / 持仓', watchlist.length + ' / ' + Object.keys(holdings).length],
    ['当前标的', st ? (st.cfg.name + ' ' + st.cfg.code) : '--'],
    ['K线缓存', kl || '--'],
    ['页面运行', Math.round(performance.now() / 1000) + ' 秒'],
    ['错误记录', String(errs.length)]
  ];
}
function renderDiag(){
  var grid = $('#diagGrid');
  if(!grid) return;
  var rows = diagRows();
  grid.innerHTML = rows.map(function(r){
    return '<div class="diag-item"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>';
  }).join('') + '<div class="diag-item"><span>本地占用</span><b data-diag="storage">统计中…</b></div>';
  var errs = (window.__DP_ERRORS || []).slice(-10).reverse();
  setText($('#diagErrCount'), String((window.__DP_ERRORS || []).length));
  var box = $('#diagErrors');
  if(box){
    box.innerHTML = errs.length ? errs.map(function(e){
      return '<div class="diag-err' + (e.type === 'promise' ? ' warn' : '') + '"><i>' +
        esc(String(e.t || '').slice(11, 19)) + '</i>' + esc(e.msg) + '</div>';
    }).join('') : '<div class="diag-empty">暂无错误</div>';
  }
  if(navigator.storage && navigator.storage.estimate){
    navigator.storage.estimate().then(function(est){
      var el = grid.querySelector('[data-diag="storage"]');
      if(el) el.textContent = est.usage ? (est.usage / 1048576).toFixed(2) + ' MB' : '--';
    }).catch(function(){});
  }
}
function copyDiag(){
  var rows = diagRows();
  var errs = (window.__DP_ERRORS || []).slice(-10).reverse();
  var text = rows.map(function(r){ return r[0] + ': ' + r[1]; }).join('\n') +
    '\n\n最近错误:\n' + (errs.length ? errs.map(function(e){ return '[' + e.t + '] ' + e.msg; }).join('\n') : '无');
  function fallback(){
    var ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try{ document.execCommand('copy'); }catch(e){}
    ta.remove();
  }
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).catch(fallback);
  } else fallback();
}
function bindDiag(){
  var open = $('#btnDiag'), modal = $('#diagModal');
  if(!open || !modal) return;
  open.addEventListener('click', function(){
    modal.classList.add('show');
    renderDiag();
  });
  var close = $('#diagClose');
  if(close) close.addEventListener('click', function(){ modal.classList.remove('show'); });
  modal.addEventListener('click', function(ev){ if(ev.target === modal) modal.classList.remove('show'); });
  var reload = $('#diagReload');
  if(reload) reload.addEventListener('click', function(){ location.reload(); });
  var copy = $('#diagCopy');
  if(copy) copy.addEventListener('click', copyDiag);
  var clear = $('#diagClear');
  if(clear) clear.addEventListener('click', function(){
    window.__DP_ERRORS = [];
    try{ sessionStorage.removeItem('dp_error_log_v1'); }catch(e){}
    renderDiag();
  });
}

/* ==================== 持仓明细弹层 ==================== */
function quoteOfCode(code){
  var st = state.stocks[code];
  var q = st && st.quote ? st.quote : null;
  if(!q) q = state.extraQuotes[code] || null;
  return q;
}
function positionName(code){
  for(var i = 0; i < watchlist.length; i++) if(watchlist[i].code === code) return watchlist[i].name;
  for(var j = 0; j < DEFAULT_WL.length; j++) if(DEFAULT_WL[j].code === code) return DEFAULT_WL[j].name;
  return marketName(code);
}
function renderPositions(){
  var box = $('#posTable'), sum = $('#posSummary');
  if(!box || !sum) return;
  var rows = [], totalMv = 0, totalPnl = 0, dayPnl = 0;
  for(var code in holdings){
    var h = holdings[code];
    if(!h || !h.qty || h.qty <= 0) continue;
    var q = quoteOfCode(code);
    var px = q ? num(q.f43) : null, pre = q ? num(q.f60) : null;
    var mv = px !== null ? px * h.qty : null;
    var pnl = px !== null ? (px - h.cost) * h.qty : null;
    var day = (px !== null && pre !== null) ? (px - pre) * h.qty : null;
    if(mv !== null) totalMv += mv;
    if(pnl !== null) totalPnl += pnl;
    if(day !== null) dayPnl += day;
    rows.push({ code:code, name:positionName(code), qty:h.qty, cost:h.cost, px:px, mv:mv, pnl:pnl, day:day });
  }
  rows.sort(function(a, b){ return (b.mv || 0) - (a.mv || 0); });
  function money(v){ return v === null ? '--' : (v >= 0 ? '+' : '-') + '¥' + Math.abs(Math.round(v)).toLocaleString('zh-CN'); }
  sum.innerHTML =
    '<div><span>持仓市值</span><b>¥' + Math.round(totalMv).toLocaleString('zh-CN') + '</b></div>' +
    '<div><span>浮动盈亏</span><b class="' + (totalPnl >= 0 ? 'up' : 'down') + '">' + money(totalPnl) + '</b></div>' +
    '<div><span>今日盈亏</span><b class="' + (dayPnl >= 0 ? 'up' : 'down') + '">' + money(dayPnl) + '</b></div>' +
    '<div><span>可用现金</span><b>¥' + Math.round(accountCash).toLocaleString('zh-CN') + '</b></div>';
  if(!rows.length){
    box.innerHTML = '<div class="pos-empty">暂无持仓 · 点击个股信号面板可录入数量与成本</div>';
    return;
  }
  var head = '<div class="pos-row head"><span>股票</span><span class="num">数量</span><span class="num hide-sm">成本</span>' +
    '<span class="num">现价</span><span class="num hide-sm">市值</span><span class="num">浮动盈亏</span><span class="num">今日</span><span></span></div>';
  box.innerHTML = head + rows.map(function(r){
    var pc = r.pnl === null ? 'flat' : (r.pnl >= 0 ? 'up' : 'down');
    var dc = r.day === null ? 'flat' : (r.day >= 0 ? 'up' : 'down');
    return '<div class="pos-row" data-code="' + r.code + '">' +
      '<div class="pos-name"><b>' + esc(r.name) + '</b><span>' + r.code + '</span></div>' +
      '<span class="num">' + r.qty.toLocaleString('zh-CN') + '</span>' +
      '<span class="num hide-sm">' + r.cost.toFixed(3) + '</span>' +
      '<span class="num">' + (r.px === null ? '--' : r.px.toFixed(2)) + '</span>' +
      '<span class="num hide-sm">' + (r.mv === null ? '--' : '¥' + Math.round(r.mv).toLocaleString('zh-CN')) + '</span>' +
      '<span class="num ' + pc + '">' + (r.pnl === null ? '--' : (r.pnl >= 0 ? '+' : '-') + '¥' + Math.abs(Math.round(r.pnl)).toLocaleString('zh-CN')) + '</span>' +
      '<span class="num ' + dc + '">' + (r.day === null ? '--' : (r.day >= 0 ? '+' : '-') + '¥' + Math.abs(Math.round(r.day)).toLocaleString('zh-CN')) + '</span>' +
      '<button type="button" class="pos-edit" data-edit="' + r.code + '" title="修改数量与成本">改</button></div>';
  }).join('');
}
function editHoldingCode(code){
  var h = holdings[code] || { qty:0, cost:0 };
  var s = prompt('编辑持仓：' + positionName(code) + '（' + code + '）\n格式 数量@成本，例如 1000@22.50\n留空表示清空该标的持仓',
    h.qty ? (h.qty + '@' + h.cost) : '');
  if(s === null) return;
  s = String(s).trim();
  if(!s){ delete holdings[code]; saveHoldings(); renderPositions(); return; }
  var m = s.match(/^([0-9]*\.?[0-9]+)\s*[@＠]\s*([0-9]*\.?[0-9]+)$/);
  if(!m){ alert('格式不对，请用 数量@成本'); return; }
  holdings[code] = { qty:parseFloat(m[1]), cost:parseFloat(m[2]) };
  saveHoldings();
  renderPositions();
}
function openPositions(){
  renderPositions();
  var m = $('#posModal');
  if(m) m.classList.add('show');
}
function closePositions(){
  var m = $('#posModal');
  if(m) m.classList.remove('show');
}
function bindPositions(){
  var btn = $('#acctPosBtn'), modal = $('#posModal');
  if(!btn || !modal || modal._bound) return;
  modal._bound = 1;
  btn.addEventListener('click', function(){ openPositions(); });
  $('#posClose').addEventListener('click', closePositions);
  modal.addEventListener('click', function(ev){ if(ev.target === modal) closePositions(); });
  $('#posTable').addEventListener('click', function(ev){
    var ed = ev.target.closest ? ev.target.closest('.pos-edit') : null;
    if(ed){ ev.stopPropagation(); editHoldingCode(ed.getAttribute('data-edit')); return; }
    var row = ev.target.closest ? ev.target.closest('.pos-row[data-code]') : null;
    if(!row) return;
    var code = row.getAttribute('data-code');
    for(var i = 0; i < watchlist.length; i++){
      if(watchlist[i].code === code){ closePositions(); switchStock(code); return; }
    }
    closePositions();
  });
  setInterval(function(){ if(modal.classList.contains('show')) renderPositions(); }, 3000);
}
/* ==================== 持仓（本地持久化）→ 信号按持仓动态解读 ====================
   持仓数据只存在浏览器 localStorage，不上传、不含账户信息。
   默认不预置任何持仓；可在信号面板或持仓明细中自行填写。 */
var HOLD_KEY = 'dp_holdings_v1';
var DEFAULT_HOLD = APP_DEFAULTS.holdings;
var holdings = (function(){
  var d = null;
  try{
    var raw = JSON.parse(localStorage.getItem(HOLD_KEY));
    if(raw && typeof raw === 'object') d = raw;
  }catch(e){}
  if(!d || !Object.keys(d).length){
    d = {};
    for(var k in DEFAULT_HOLD) d[k] = { qty:DEFAULT_HOLD[k].qty, cost:DEFAULT_HOLD[k].cost };
  }
  return d;
})();
function holdingOf(code){ return holdings[code] || null; }
function saveHoldings(){
  try{ localStorage.setItem(HOLD_KEY, JSON.stringify(holdings)); }catch(e){}
  markDirty('side:' + activeCode);
  markDirty('acct');
  var st = activeSt();
  if(st){
    st.chartSig = '';
    updateSignalPanel(st);
    markDirty('charts:' + activeCode);
  }
}
/* 动态解读：结合持仓给出超买超卖的位置感（不含买卖建议） */
function sigAdvice(sg, hold, px){
  var pnlTxt = '';
  if(hold && hold.qty && hold.cost > 0 && px){
    var pnl = (px - hold.cost) / hold.cost * 100;
    pnlTxt = (pnl >= 0 ? '浮盈 +' : '浮亏 ') + pnl.toFixed(1) + '%';
  }
  var qty = (hold && hold.qty) ? hold.qty : 0;
  if(qty){
    switch(sg.level){
      case 'oversold':   return '持仓 ' + qty + '股 · ' + pnlTxt + ' · 技术面超卖区';
      case 'neutral':    return '持仓 ' + qty + '股 · ' + pnlTxt + ' · 技术面中性区';
      case 'overbought': return '持仓 ' + qty + '股 · ' + pnlTxt + ' · 技术面超买区';
    }
  }
  switch(sg.level){
    case 'oversold':   return '未持仓 · 技术面超卖区';
    case 'neutral':    return '未持仓 · 技术面中性区';
    case 'overbought': return '未持仓 · 技术面超买区';
  }
  return pnlTxt;
}

/* ==================== 多周期信号聚合 ====================
   展示周期：分时 / 分钟线（跟随K线当前周期）/ 日线 / 周线
   主徽章取"最极端"方向（分值绝对值最大者）；各周期明细在 detail 里列出。 */
var SIG_TF_LIST = [
  { key:'trend', label:'分时' },
  { key:'minute', label:'分钟' },
  { key:'day',   label:'日线' },
  { key:'week',  label:'周线' }
];
/* 分钟线跟随当前 K 线周期；非分钟周期时取 m5 */
function minuteKlt(){
  return /^m\d+$/.test(ui.klt) ? ui.klt : 'm5';
}
/* 聚合：取分数绝对值最大者作为主徽章 */
function aggregateSignal(tfs){
  if(!tfs || !tfs.length) return null;
  var best = null;
  tfs.forEach(function(t){
    if(!best || Math.abs(t.sg.score) > Math.abs(best.sg.score)) best = t;
  });
  if(!best) return null;
  var main = best.sg;
  var parts = tfs.map(function(t){ return t.label + ' ' + t.sg.label; });
  return {
    level: main.level, label: main.label, cls: main.cls,
    score: main.score, rsi6: main.rsi6, rsi14: main.rsi14, bias: main.bias,
    why: main.why, tfs: tfs,
    detail: parts.join(' · '),
    mainLabel: best.label
  };
}
/* 带缓存的信号读取（侧栏每 3 秒刷新，必须缓存）
   各周期独立缓存：只有该周期数据变了才重算，避免分时每 3 秒全量重算 */
function signalOf(st){
  if(!st) return null;
  if(!st.sigCache) st.sigCache = {};
  var mk = minuteKlt();
  var sc = st.sigCache;
  var tfs = [];
  /* 分时 */
  var pts = st.trends && st.trends.points;
  var tStamp = pts ? pts.length + '|' + pts[pts.length - 1].price : '0';
  if(sc.trendStamp !== tStamp){ sc.trendStamp = tStamp; sc.trend = calcTrendSignal(st); }
  if(sc.trend) tfs.push({ key:'trend', label:'分时', sg:sc.trend });
  /* 分钟 / 日 / 周 */
  [['minute', mk, '分钟·'], ['day', 'day', '日线'], ['week', 'week', '周线']].forEach(function(cfg){
    var arr = st.kCache && st.kCache[cfg[1]];
    if(!arr || !arr.length){ sc[cfg[0] + 'Sig'] = null; return; }
    var stamp = arr.length + '|' + (arr[arr.length - 1].d || '');
    if(sc[cfg[0] + 'Stamp'] !== stamp){
      sc[cfg[0] + 'Stamp'] = stamp;
      sc[cfg[0] + 'Sig'] = calcSignalOn(st, cfg[1]);
    }
    var sg = sc[cfg[0] + 'Sig'];
    if(sg) tfs.push({ key:cfg[0], label:cfg[2] === '分钟·' ? '分钟·' + cfg[1].slice(1) + '分' : cfg[2], sg:sg });
  });
  st.sigVal = aggregateSignal(tfs);
  return st.sigVal;
}
/* 分时点 → 241 槽连续序列（缺失分钟前向填充），供指标计算 */
function fillTrendSeries(pts){
  var byIdx = {}, i;
  for(i = 0; i < pts.length; i++) byIdx[pts[i].idx] = pts[i].price;
  var arr = new Array(241).fill(null), last = null;
  for(i = 0; i < 241; i++){
    if(byIdx[i] !== undefined) last = byIdx[i];
    arr[i] = last;
  }
  for(i = 0; i < 241 && arr[i] === null; i++){}
  if(i < 241){ for(var j = 0; j < i; j++) arr[j] = arr[i]; }
  return arr;
}

/* ==================== 筹码分布（自研 CYQ 模型） ====================
   原理：把每日成交量按当日价格区间做三角形分布（峰值在均价），
   再按换手率逐日衰减历史筹码（换手掉的部分被新筹码替代）。
   迭代全部历史 → 得到当前价位的持仓成本分布。
   输出与现价无关的静态统计；获利盘比例在绘制时用实时价动态计算。 */
function calcChipDistribution(klines, bins){
  bins = bins || 64;
  if(!klines || klines.length < 10) return null;
  var lo = Infinity, hi = -Infinity;
  klines.forEach(function(b){
    if(b.l !== null && b.l < lo) lo = b.l;
    if(b.h !== null && b.h > hi) hi = b.h;
  });
  if(!(hi > lo)) return null;
  var width = (hi - lo) / bins;
  var chips = new Array(bins).fill(0);
  klines.forEach(function(b){
    var turn = (b.turn || 0) / 100;
    if(!(turn > 0)) return;
    turn = Math.min(turn, 1);
    /* 衰减历史筹码 */
    for(var i = 0; i < bins; i++) chips[i] *= (1 - turn);
    /* 当日新筹码：三角形分布（峰值在均价） */
    var avgP = (b.h + b.l + 2 * b.c) / 4;
    var i1 = Math.max(0, Math.floor((b.l - lo) / width));
    var i2 = Math.min(bins - 1, Math.floor((b.h - lo) / width));
    var wSum = 0, w = new Array(bins).fill(0);
    for(var j = i1; j <= i2; j++){
      var p = lo + (j + 0.5) * width, wp;
      if(p <= avgP){
        wp = (avgP - b.l) > 1e-9 ? (p - b.l) / (avgP - b.l) : 1;
      } else {
        wp = (b.h - avgP) > 1e-9 ? (b.h - p) / (b.h - avgP) : 1;
      }
      wp = Math.max(wp, 0.001);
      w[j] = wp; wSum += wp;
    }
    if(wSum <= 0) return;
    for(var k = i1; k <= i2; k++) chips[k] += turn * (w[k] / wSum);
  });
  var total = 0;
  for(var m = 0; m < bins; m++) total += chips[m];
  if(total <= 0) return null;
  for(var n = 0; n < bins; n++) chips[n] /= total;
  /* 平均成本 */
  var avgCost = 0;
  for(var q = 0; q < bins; q++) avgCost += (lo + (q + 0.5) * width) * chips[q];
  /* 90% 成本区间（5%~95% 分位） */
  var acc = 0, p5 = null, p95 = null;
  for(var r = 0; r < bins; r++){
    acc += chips[r];
    if(p5 === null && acc >= 0.05) p5 = lo + (r + 0.5) * width;
    if(acc >= 0.95){ p95 = lo + (r + 0.5) * width; break; }
  }
  return {
    lo: lo, hi: hi, width: width, bins: bins, chips: chips,
    avgCost: avgCost,
    cost5: p5, cost95: p95,
    concentration: (p5 !== null && p95 !== null) ? (p95 - p5) / (p95 + p5) * 100 : null
  };
}

/* ==================== 低频模式 + 关键位自动提醒 ====================
   关键位全部由程序自动算出（摆动高低点 / 均线 / 筹码成本 / 昨收 / 整数关口），
   随行情与K线更新；价格穿越时触发提醒（页面内 toast + 系统通知）。
   ============================================================ */
var WATCH_CFG_KEY = 'dp_watch_cfg_v1';
/* 预设关键位：默认无，可通过界面“我的价位”自行添加 */
var PRESET_CUSTOM = APP_DEFAULTS.presetCustom;
var watchCfg = (function(){
  var def = { lowFreq:false, sysNotify:false, keyAlert:true, fundAlert:true, heatAlert:true, limitAlert:true, volAlert:false, custom:{} };
  try{
    var raw = localStorage.getItem(WATCH_CFG_KEY);
    if(raw){ var o = JSON.parse(raw); for(var k in def) if(typeof o[k] !== 'undefined') def[k] = o[k]; }
  }catch(e){}
  if(!def.custom || typeof def.custom !== 'object') def.custom = {};
  for(var code in PRESET_CUSTOM){
    if(!def.custom[code] || !def.custom[code].length) def.custom[code] = PRESET_CUSTOM[code].slice();
  }
  return def;
})();
function saveWatchCfg(){ try{ localStorage.setItem(WATCH_CFG_KEY, JSON.stringify(watchCfg)); }catch(e){} }

/* 关键位自动计算：返回离现价最近的下方 3 个 + 上方 3 个 */
function autoKeyLevels(st){
  var px = st.quote ? num(st.quote.f43) : null;
  if(!px) return [];
  var out = [], seen = {};
  function add(p, t, kind){
    if(!(p > 0)) return;
    var k = p.toFixed(2);
    if(seen[k]) return;
    seen[k] = 1;
    out.push({ p:p, t:t, kind:kind || 'lv' });
  }
  var kl = st.kCache && st.kCache.day;
  if(kl && kl.length > 25){
    var N = 3, from = Math.max(N, kl.length - 150);
    for(var i = from; i < kl.length - N; i++){
      var isLow = true, isHigh = true;
      for(var j = i - N; j <= i + N; j++){
        if(j === i || j < 0 || j >= kl.length) continue;
        if(kl[j].l < kl[i].l) isLow = false;
        if(kl[j].h > kl[i].h) isHigh = false;
      }
      if(isLow) add(kl[i].l, '前低 ' + String(kl[i].d || '').slice(5), 'low');
      if(isHigh) add(kl[i].h, '前高 ' + String(kl[i].d || '').slice(5), 'high');
    }
    [20, 60, 120].forEach(function(n){
      if(kl.length >= n){
        var sum = 0;
        for(var i2 = kl.length - n; i2 < kl.length; i2++) sum += kl[i2].c;
        add(sum / n, 'MA' + n, 'ma');
      }
    });
  }
  if(st.chips) add(st.chips.avgCost, '平均成本', 'cost');
  if(st.quote){ var pc = num(st.quote.f60); if(pc) add(pc, '昨收', 'pc'); }
  /* 关口用固定 0.5 网格（不能跟着现价跑，否则永远不会被"穿越"） */
  var base = Math.floor(px / 0.5) * 0.5;
  add(base, '关口 ' + base.toFixed(1), 'round');
  add(base - 0.5, '关口 ' + (base - 0.5).toFixed(1), 'round');
  add(base + 0.5, '关口 ' + (base + 0.5).toFixed(1), 'round');
  var below = out.filter(function(x){ return x.p < px; }).sort(function(a, b){ return b.p - a.p; }).slice(0, 3);
  var above = out.filter(function(x){ return x.p >= px; }).sort(function(a, b){ return a.p - b.p; }).slice(0, 3);
  return below.concat(above).sort(function(a, b){ return b.p - a.p; });
}

/* 用户自定义关键位（按股票代码存） */
function customLevels(st){
  var m = watchCfg.custom || {};
  var arr = m[st.cfg.code] || [];
  var out = [];
  for(var i = 0; i < arr.length; i++){
    if(arr[i] && arr[i].p > 0) out.push({ p:arr[i].p, t:arr[i].t || '我的价位', kind:'custom' });
  }
  return out;
}

/* 破位检测：比较"上一次价格"与"本次价格"是否跨越关键位
   · 首次只记录价格不报警（避免首屏报价跳变造成误报）
   · 启动后 15 秒预热期内只记录不报警 */
var keyLastPx = {}, keyWarmAt = {};
function checkKeyLevels(st){
  if(!watchCfg.keyAlert || !st.quote) return;
  var px = num(st.quote.f43);
  if(!px) return;
  var code = st.cfg.code, now = Date.now();
  if(!keyWarmAt[code]) keyWarmAt[code] = now;
  var prev = keyLastPx[code];
  keyLastPx[code] = px;
  if(prev === undefined || now - keyWarmAt[code] < 15000) return;
  var lv = autoKeyLevels(st).concat(customLevels(st));
  for(var i = 0; i < lv.length; i++){
    var L = lv[i];
    if(prev >= L.p && px < L.p){
      pushAlert(st, 'key-down', '跌破 ' + L.t + ' ' + L.p.toFixed(2) + '（现价 ' + px.toFixed(2) + '）');
    } else if(prev < L.p && px >= L.p){
      pushAlert(st, 'key-up', '站上 ' + L.t + ' ' + L.p.toFixed(2) + '（现价 ' + px.toFixed(2) + '）');
    }
  }
}

/* 主力资金由负转正 / 由正转负 */
var fundState = {};
function checkFundFlip(st){
  if(!watchCfg.fundAlert) return;
  var fs = st.fflowSeries;
  if(!fs || !fs.length) return;
  var m = fs[fs.length - 1].main;
  if(m === null || m === undefined || isNaN(m)) return;
  var s = fundState[st.cfg.code];
  if(!s){ fundState[st.cfg.code] = { v:m }; return; }
  var wasNeg = s.v < 0, nowNeg = m < 0;
  s.v = m;
  if(wasNeg && !nowNeg) pushAlert(st, 'fund-flip', '主力资金转正：' + (m / 1e4).toFixed(0) + ' 万');
  else if(!wasNeg && nowNeg && Math.abs(m) > 5e6) pushAlert(st, 'fund-flip', '主力资金转负：' + (m / 1e4).toFixed(0) + ' 万');
}

/* 热度穿越 0.6 / 1.5（当日成交额实时估算） */
var heatState = {};
function checkHeatCross(st){
  if(!watchCfg.heatAlert) return;
  var ser = HEAT.ser;
  if(!ser || HEAT.code !== st.cfg.code || !ser.d.length) return;
  var i = ser.d.length - 1, ma = ser.mp[i];
  if(!ma) return;
  var amt = ser.a[i];
  if(st.quote && ser.d[i] === todayStr()){
    var la = num(st.quote.f48);
    if(la > 0) amt = la / 1e8;
  }
  var h = amt / ma;
  var s = heatState[st.cfg.code];
  if(!s){ heatState[st.cfg.code] = { v:h }; return; }
  var was = s.v; s.v = h;
  if(was < 1.5 && h >= 1.5) pushAlert(st, 'heat-high', '热度突破 1.5（' + h.toFixed(2) + '），人声鼎沸');
  else if(was > 0.6 && h <= 0.6) pushAlert(st, 'heat-low', '热度跌破 0.6（' + h.toFixed(2) + '），无人问津');
}

/* ==================== JSONP ==================== */
function jsonp(url, retries, timeoutMs){
  if(retries === undefined) retries = 2;
  if(timeoutMs === undefined) timeoutMs = 5000;
  return new Promise(function(resolve, reject){
    var attempt = 0;
    function run(){
      attempt++;
      var cbName = '__jdp_' + (++seq) + '_' + Date.now().toString(36);
      var s = document.createElement('script');
      var settled = false;
      var timer = setTimeout(function(){ finish(new Error('timeout')); }, timeoutMs);
      function finish(err, data){
        if(settled) return; settled = true;
        clearTimeout(timer);
        try{ s.remove(); }catch(e){}
        try{ delete window[cbName]; }catch(e2){ window[cbName] = undefined; }
        if(err){
          if(attempt <= retries){ setTimeout(run, 600 * attempt); }
          else reject(err);
        } else resolve(data);
      }
      window[cbName] = function(data){ finish(null, data); };
      s.onerror = function(){ finish(new Error('script error')); };
      s.src = url + '&cb=' + cbName + '&_=' + Date.now().toString(36) + seq;
      document.head.appendChild(s);
    }
    run();
  });
}

/* ==================== 数据接口 ==================== */
function fetchQuote(secid){
  var fields = 'f43,f44,f45,f46,f47,f48,f50,f51,f52,f57,f58,f59,f60,f107,f116,f117,f162,f167,f168,f169,f170,f171';
  var url = 'https://push2.eastmoney.com/api/qt/stock/get?ut=' + EM_UT + '&fltt=2&invt=2&secid=' + secid + '&fields=' + fields;
  return jsonp(url).then(function(r){
    if(!r || !r.data || r.data.f43 === undefined) throw new Error('bad quote');
    return r.data;
  });
}
function fetchIndex(secid){
  var url = 'https://push2.eastmoney.com/api/qt/stock/get?ut=' + EM_UT + '&fltt=2&secid=' + secid + '&fields=f43,f44,f45,f46,f57,f58,f60,f169,f170';
  return jsonp(url).then(function(r){
    if(!r || !r.data) throw new Error('bad index');
    return r.data;
  });
}
function fetchTrends(secid){
  var url = 'https://push2.eastmoney.com/api/qt/stock/trends2/get?secid=' + secid
    + '&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58'
    + '&iscr=0&ndays=1';
  return jsonp(url).then(function(r){
    if(!r || !r.data) throw new Error('bad trends');
    return r.data;
  });
}
var EM_KLT = { m1:1, m5:5, m15:15, m30:30, m60:60, day:101, week:102, month:103 };
function fetchKline(secid, klt){
  klt = klt || 'day';
  var lmt = (klt === 'day' || klt === 'week') ? 250 : (klt === 'month' ? 150 : 320);
  var url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + secid
    + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'
    + '&klt=' + (EM_KLT[klt] || 101) + '&fqt=1&end=20500101&lmt=' + lmt;
  return jsonp(url).then(function(r){
    if(!r || !r.data || !r.data.klines) throw new Error('bad kline');
    return r.data;
  });
}
function fetchDetails(secid){
  var url = 'https://push2.eastmoney.com/api/qt/stock/details/get?secid=' + secid
    + '&fields1=f1,f2,f3,f4&fields2=f51,f52,f53,f54,f55&pos=-60';
  return jsonp(url).then(function(r){
    if(!r || !r.data) throw new Error('bad details');
    return r.data;
  });
}
function fetchFFlow(secid){
  var url = 'https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=0&klt=1&secid=' + secid
    + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56&ut=' + FFLOW_UT;
  return jsonp(url).then(function(r){
    if(!r || !r.data || !r.data.klines) throw new Error('bad fflow');
    return r.data;
  });
}
/* 财务/基本面数据（东财 stock/get 扩展字段，低频） */
function fetchFund(secid){
  var fields = 'f55,f92,f105,f164,f173,f174,f175,f183,f184,f185,f186,f187,f188';
  var url = 'https://push2.eastmoney.com/api/qt/stock/get?ut=' + EM_UT + '&fltt=2&secid=' + secid + '&fields=' + fields;
  return jsonp(url).then(function(r){
    if(!r || !r.data) throw new Error('bad fund');
    return r.data;
  });
}
function parseFund(d){
  return {
    eps:num(d.f55),            /* 每股收益 */
    bps:num(d.f92),            /* 每股净资产 */
    netProfit:num(d.f105),     /* 净利润 */
    peT:num(d.f164),           /* 市盈率(TTM) */
    roe:num(d.f173),           /* 净资产收益率(报告期) */
    w52h:num(d.f174),          /* 52周最高 */
    w52l:num(d.f175),          /* 52周最低 */
    revenue:num(d.f183),       /* 营业总收入 */
    revenueYoy:num(d.f184),    /* 营收同比% */
    netProfitYoy:num(d.f185),  /* 净利润同比% */
    grossMargin:num(d.f186),   /* 毛利率% */
    netMargin:num(d.f187),     /* 净利率% */
    debtRatio:num(d.f188)      /* 资产负债率% */
  };
}
/* K线区间统计（近端涨幅） */
function klineStats(kl){
  if(!kl || kl.length < 21) return null;
  var n = kl.length, last = kl[n - 1].c;
  if(!(last > 0)) return null;
  function chg(days){
    var i = n - 1 - days;
    if(i < 0 || !kl[i] || !(kl[i].c > 0)) return null;
    return (last / kl[i].c - 1) * 100;
  }
  return { p5:chg(5), p20:chg(20), p60:chg(60) };
}
/* 股票搜索（东财 suggest，支持中文/拼音/代码模糊搜索） */
function filterSuggestData(arr){
  var out = [], seen = {};
  (arr || []).forEach(function(x){
    if(!x || !x.Code || !/^\d{6}$/.test(x.Code)) return;   /* 仅 6 位代码 */
    if(!/^(60|68|00|30)/.test(x.Code)) return;             /* 仅沪深A股（60/68/00/30 开头） */
    if(seen[x.Code]) return;
    seen[x.Code] = 1;
    out.push({ code:x.Code, name:x.Name, market:marketName(x.Code) });
  });
  return out.slice(0, 8);
}
function fetchSuggest(input){
  var url = 'https://searchapi.eastmoney.com/api/suggest/get?input=' + encodeURIComponent(input)
    + '&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=10';
  return jsonp(url).then(function(r){
    return filterSuggestData(r && r.QuotationCodeTable && r.QuotationCodeTable.Data);
  });
}
/* 腾讯综合行情（主行情源）：一次请求拉全部自选股 + 三个指数的完整行情与五档，1 秒轮询压力极小 */
function fetchTencentAll(){
  return new Promise(function(resolve){
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ done(null); }, 5000);
    function done(val){ if(settled) return; settled = true; clearTimeout(timer); try{ s.remove(); }catch(e){} resolve(val); }
    s.onload = function(){
      var stocks = {}, indexes = {}, any = false;
      watchlist.forEach(function(st){
        var raw = window['v_' + st.tx];
        if(typeof raw === 'string'){
          var q = parseTencentFull(raw, false);
          if(q){ stocks[st.code] = q; any = true; }
        }
      });
      /* 持仓但已移出自选股的标的：同样拉价，保证账户总览市值完整 */
      extraQuoteCodes().forEach(function(code){
        if(stocks[code]) return;
        var raw = window['v_' + codePrefix(code) + code];
        if(typeof raw === 'string'){
          var q = parseTencentFull(raw, false);
          if(q){ stocks[code] = q; any = true; }
        }
      });
      INDEXES.forEach(function(ix){
        var raw = window['v_' + ix.tx];
        if(typeof raw === 'string'){
          var q = parseTencentFull(raw, true);
          if(q){ indexes[ix.secid] = q; any = true; }
        }
      });
      done(any ? { stocks:stocks, indexes:indexes } : null);
    };
    s.onerror = function(){ done(null); };
    var list = watchlist.map(function(st){ return st.tx; })
      .concat(extraQuoteCodes().map(function(c){ return codePrefix(c) + c; }))
      .concat(INDEXES.map(function(ix){ return ix.tx; })).join(',');
    s.src = 'https://qt.gtimg.cn/q=' + list + '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
/* 单只拉取（添加自选股时验证代码并取名称） */
function fetchTencentOne(tx){
  return new Promise(function(resolve){
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ done(null); }, 5000);
    function done(val){ if(settled) return; settled = true; clearTimeout(timer); try{ s.remove(); }catch(e){} resolve(val); }
    s.onload = function(){
      var raw = window['v_' + tx];
      done(typeof raw === 'string' ? parseTencentFull(raw, false) : null);
    };
    s.onerror = function(){ done(null); };
    s.src = 'https://qt.gtimg.cn/q=' + tx + '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
/* 腾讯单条解析：输出与东财一致的字段名（适配器模式），展示层无感 */
function parseTencentFull(raw, isIndex){
  var a = raw.split('~');
  if(a.length < 40) return null;
  if(isIndex){
    return {
      f43:num(a[3]), f44:num(a[33]), f45:num(a[34]), f46:num(a[5]), f60:num(a[4]),
      f47:num(a[6]), f48:(num(a[37]) || 0) * 1e4,
      f169:num(a[31]), f170:num(a[32]), f57:a[2], f58:a[1], _src:'tx'
    };
  }
  var q = {
    f43:num(a[3]),                              /* 现价 */
    f44:num(a[33]), f45:num(a[34]),             /* 最高 / 最低 */
    f46:num(a[5]),                              /* 今开 */
    f47:num(a[36]),                             /* 成交量(手) */
    f48:(num(a[37]) || 0) * 1e4,                /* 成交额(万元→元) */
    f50:num(a[49]),                             /* 量比 */
    f51:num(a[47]), f52:num(a[48]),             /* 涨停 / 跌停 */
    f57:a[2], f58:a[1], f60:num(a[4]),          /* 代码 / 名称 / 昨收 */
    f116:(num(a[45]) || 0) * 1e8,               /* 总市值(亿→元) */
    f117:(num(a[44]) || 0) * 1e8,               /* 流通市值(亿→元) */
    f162:num(a[52]), f167:num(a[46]),           /* 市盈率(动) / 市净率 */
    f168:num(a[38]),                            /* 换手率 */
    f169:num(a[31]), f170:num(a[32]),           /* 涨跌额 / 涨跌幅 */
    f171:num(a[43]),                            /* 振幅 */
    _out:num(a[7]), _in:num(a[8]),              /* 外盘(主动买) / 内盘(主动卖)，手 */
    _src:'tx'
  };
  var bids = [], asks = [];
  for(var i = 0; i < 5; i++) bids.push({ price:num(a[9 + i*2]),  vol:num(a[10 + i*2]) });  /* 买1..买5 */
  for(var j = 0; j < 5; j++) asks.push({ price:num(a[19 + j*2]), vol:num(a[20 + j*2]) });  /* 卖1..卖5 */
  q._bid = { bids:bids, asks:asks, time:a[30] || '' };
  /* ETF / LOF 专属：IOPV、溢价率、净值、份额、规模（股票无这些字段） */
  if(a[61] === 'ETF'){
    q._etf = { iopv:num(a[78]), prem:num(a[77]), nav:num(a[81]), share:num(a[72]), scale:num(a[44]) };
  }
  return q;
}

/* 腾讯 script 变量加载器：URL 里用 __VAR__ 占位，自动替换为唯一变量名（防并发覆盖） */
function fetchTX(urlTemplate){
  return new Promise(function(resolve){
    var varName = '__txv' + (++seq);
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function(){ done(null); }, 5000);
    function done(v){ if(settled) return; settled = true; clearTimeout(timer); try{ s.remove(); }catch(e){} resolve(v); }
    s.onload = function(){
      var v = window[varName];
      try{ delete window[varName]; }catch(e){ window[varName] = undefined; }
      done((typeof v !== 'undefined' && v) ? v : null);
    };
    s.onerror = function(){ done(null); };
    s.src = urlTemplate.replace('__VAR__', varName) + '&_=' + Date.now().toString(36);
    document.head.appendChild(s);
  });
}
/* 腾讯 K 线（主源）：日/周/月 前复权；分钟级走 mkline */
function fetchTXKline(cfg, klt){
  var url;
  if(klt === 'day' || klt === 'week' || klt === 'month'){
    url = 'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + cfg.tx + ',' + klt + ',,,'
        + (klt === 'month' ? 150 : 250) + ',qfq&_var=__VAR__';
  } else {
    url = 'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=' + cfg.tx + ',' + klt + ',,320&_var=__VAR__';
  }
  return fetchTX(url).then(function(tx){
    if(!tx) return null;
    var needFS = (klt === 'day' || klt === 'week' || klt === 'month');
    /* 流通股本必须取"被拉K线的那只票"的股本，不能用当前选中股（否则侧栏其他票换手率全错） */
    var fs = needFS ? floatSharesOf(state.stocks[cfg.code] || activeSt(), tx, cfg.tx) : 0;
    return parseTencentKline(tx, cfg.tx, fs, klt);
  });
}
/* 单周期 K 线获取：腾讯主源 → 东财兜底 */
function fetchKlineAny(st, klt){
  function em(){
    return fetchKline(st.cfg.secid, klt).then(function(d){ return parseKlines(d, klt); }).catch(function(){ return null; });
  }
  return fetchTXKline(st.cfg, klt).then(function(kl){
    if(kl && kl.length >= 10 && (klt !== 'day' || kl[0].turn > 0)) return kl;
    return em();
  }).catch(function(){ return em(); });
}
/* 按需拉取指定周期并写入缓存（含筹码/统计联动）
   freshMs：缓存有效期（毫秒），避免侧栏轮转时重复请求；不传=强制刷新 */
function ensureKlineData(st, klt, freshMs){
  if(!st) return Promise.resolve();
  if(st.kLoading === klt) return Promise.resolve();
  if(freshMs && st.kCache && st.kCache[klt] && st.kAt && st.kAt[klt] && (Date.now() - st.kAt[klt] < freshMs)) return Promise.resolve();
  st.kLoading = klt;
  return fetchKlineAny(st, klt).then(function(arr){
    if(st.kLoading === klt) st.kLoading = '';
    if(!arr || !arr.length){
      st.kFail = (st.kFail || 0) + 1;
      clearTimeout(st.kRetryTimer);
      st.kRetryTimer = setTimeout(function(){
        if(st.cfg.code === activeCode && ui.view === 'kline' && ui.klt === klt &&
           !(st.kCache && st.kCache[klt])) ensureKlineData(st, klt);
      }, Math.min(60000, 4000 * st.kFail));
      markDirty('charts:' + st.cfg.code);
      return;
    }
    st.kFail = 0;
    if(!st.kCache) st.kCache = {};
    st.kCache[klt] = arr;
    if(!st.kAt) st.kAt = {};
    st.kAt[klt] = Date.now();
    if(klt === 'day'){
      st.chips = calcChipDistribution(arr, 64);
      st.chipSeries = chipSeries(arr, 48);   /* 逐日筹码快照（演变视图） */
      markDirty('ind:' + st.cfg.code);   /* 近端涨幅依赖日K */
    }
    markDirty('charts:' + st.cfg.code);
    markDirty('side');                    /* 多周期信号徽章 */
    if(st.cfg.code === activeCode) updateSignalPanel(st);
  }).catch(function(){
    if(st.kLoading === klt) st.kLoading = '';
    st.kFail = (st.kFail || 0) + 1;
    /* 双源都失败时自动退避重试，避免 K 线永久停在“加载中” */
    clearTimeout(st.kRetryTimer);
    st.kRetryTimer = setTimeout(function(){
      if(st.cfg.code === activeCode && ui.view === 'kline' && ui.klt === klt &&
         !(st.kCache && st.kCache[klt])) ensureKlineData(st, klt);
    }, Math.min(60000, 4000 * st.kFail));
    markDirty('charts:' + st.cfg.code);
  });
}
/* 多周期信号所需数据：日线 + 周线 + 当前分钟周期（分时数据由 tickTrends 提供） */
function ensureSignalData(st, freshMs){
  if(!st) return;
  ensureKlineData(st, 'day', freshMs);
  ensureKlineData(st, 'week', freshMs);
  var mk = minuteKlt();
  if(mk !== 'day') ensureKlineData(st, mk, freshMs);
}
/* 侧栏所有自选股的多周期信号数据（轮转加载，避免并发峰值） */
var sideSignalIdx = 0;
function ensureSideSignalData(){
  if(!watchlist.length) return;
  var i = sideSignalIdx % watchlist.length;
  sideSignalIdx++;
  var cfg = watchlist[i];
  var st = state.stocks[cfg.code];
  if(!st) return;
  ensureSignalData(st, 300000);   /* 5 分钟内复用缓存 */
}
/* 腾讯分时解析：行格式 "HHMM 价格 累计量(手) 累计额(元)" → 与东财 trends 同构 */
function parseTencentTrends(tx, txCode){
  var d = tx && tx.data && tx.data[txCode];
  var rows = d && d.data && d.data.data;
  if(!rows || !rows.length) return null;
  var pts = [], prevVol = 0;
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(' ');
    if(a.length < 3 || a[0].length < 4) continue;
    var hm = a[0].slice(0, 2) + ':' + a[0].slice(2, 4);
    var idx = minuteIdx(hm);
    if(idx < 0) continue;
    var price = num(a[1]);
    if(price === null) continue;
    var cumVol = num(a[2]) || 0;
    var cumAmt = num(a[3]) || 0;
    var vol = Math.max(0, cumVol - prevVol);
    var avg = cumVol > 0 ? cumAmt / (cumVol * 100) : price;
    pts.push({ t:hm, idx:idx, price:price, avg:avg, vol:vol });
    prevVol = cumVol;
  }
  return pts.length ? pts : null;
}
/* 腾讯日K解析（前复权 250 日）：[日期,开,收,高,低,量(手)] → 与东财 klines 同构
   换手率用流通股本估算（筹码算法需要）；流通股本优先取行情 f117/f43，兜底取响应内 qt 数组 */
function floatSharesOf(st, tx, txCode){
  if(st.quote){
    var f = num(st.quote.f117), p = num(st.quote.f43);
    if(f && p && p > 0) return f / p;
  }
  try{
    var qt = tx.data[txCode].qt[txCode];
    var qp = parseFloat(qt[3]), qf = parseFloat(qt[44]);
    if(qp > 0 && qf > 0) return qf * 1e8 / qp;
  }catch(e){}
  return 0;
}
/* 均线（简单移动平均，全周期通用） */
function calcMA(closes, n){
  var out = new Array(closes.length), sum = 0;
  for(var i = 0; i < closes.length; i++){
    sum += closes[i];
    if(i >= n) sum -= closes[i - n];
    out[i] = i >= n - 1 ? sum / n : null;
  }
  return out;
}
/* 给 K 线数组附加技术指标：MA5/10/20/60 + BOLL(20,2) */
function attachIndicators(arr){
  if(!arr || !arr.length) return arr;
  var closes = arr.map(function(x){ return x.c; });
  [5, 10, 20, 60].forEach(function(n){
    var ma = calcMA(closes, n);
    for(var i = 0; i < arr.length; i++) arr[i]['ma' + n] = ma[i];
  });
  var n2 = 20;
  for(var i = 0; i < arr.length; i++){
    if(i < n2 - 1){ arr[i].bollMid = arr[i].bollUp = arr[i].bollDn = null; continue; }
    var sum = 0, j, dv, vsum = 0;
    for(j = i - n2 + 1; j <= i; j++) sum += closes[j];
    var mid = sum / n2;
    for(j = i - n2 + 1; j <= i; j++){ dv = closes[j] - mid; vsum += dv * dv; }
    var std = Math.sqrt(vsum / n2);
    arr[i].bollMid = mid; arr[i].bollUp = mid + 2 * std; arr[i].bollDn = mid - 2 * std;
  }
  return arr;
}
/* 实时价注入后只重算最后一根 bar 的均线/BOLL，保证指标随现价微动 */
function patchLastIndicators(arr){
  if(!arr || !arr.length) return;
  var L = arr.length - 1, i, s;
  [5, 10, 20, 60].forEach(function(n){
    if(L < n - 1) return;
    s = 0;
    for(i = L - n + 1; i <= L; i++) s += arr[i].c;
    arr[L]['ma' + n] = s / n;
  });
  var n2 = 20;
  if(L >= n2 - 1){
    s = 0;
    for(i = L - n2 + 1; i <= L; i++) s += arr[i].c;
    var mid = s / n2, vsum = 0, dv;
    for(i = L - n2 + 1; i <= L; i++){ dv = arr[i].c - mid; vsum += dv * dv; }
    var std = Math.sqrt(vsum / n2);
    arr[L].bollMid = mid; arr[L].bollUp = mid + 2 * std; arr[L].bollDn = mid - 2 * std;
  }
}
/* 腾讯分钟时间戳 202609231055 → 2026-09-23 10:55 */
function fmtKTime(dt){
  return (dt && dt.length === 12 && /^\d{12}$/.test(dt))
    ? dt.slice(0,4) + '-' + dt.slice(4,6) + '-' + dt.slice(6,8) + ' ' + dt.slice(8,10) + ':' + dt.slice(10,12)
    : dt;
}
function parseTencentKline(tx, txCode, floatShares, klt){
  klt = klt || 'day';
  var d = tx && tx.data && tx.data[txCode];
  if(!d) return null;
  var rows;
  if(klt === 'day') rows = d.qfqday || d.day || [];
  else if(klt === 'week') rows = d.qfqweek || d.week || [];
  else if(klt === 'month') rows = d.qfqmonth || d.month || [];
  else rows = d[klt] || [];
  var isMin = /^m\d+$/.test(klt);
  var arr = [];
  for(var i = 0; i < rows.length; i++){
    var r = rows[i];
    if(!r || r.length < 6) continue;
    var o = parseFloat(r[1]), c = parseFloat(r[2]), h = parseFloat(r[3]), l = parseFloat(r[4]), v = parseFloat(r[5]);
    if(isNaN(c) || isNaN(o)) continue;
    var dt = isMin ? fmtKTime(r[0]) : r[0];
    var prevC = arr.length ? arr[arr.length - 1].c : null;
    var pct = (prevC && prevC > 0) ? (c - prevC) / prevC * 100 : null;
    var turn = floatShares > 0 ? (v * 100) / floatShares * 100 : 0;
    arr.push({ d:dt, o:o, c:c, h:h, l:l, v:v, amt:c * v * 100, pct:pct, turn:turn });
  }
  attachIndicators(arr);
  return arr.length ? arr : null;
}

/* ==================== 数据解析 ==================== */
function minuteIdx(hm){
  var p = hm.split(':');
  var mins = (+p[0]) * 60 + (+p[1]);
  var open = 9*60 + 30, noon = 11*60 + 30;
  if(mins < open) return -1;
  if(mins <= noon) return mins - open;              // 09:30 = 0
  if(mins === 13*60) return 121;                    // 午休后首点（13:00 / 13:01 两种数据口径都容错）
  if(mins < 13*60 + 1) return -1;                   // 午休空隙
  if(mins > 15*60) return -1;
  return 121 + (mins - (13*60 + 1));                // 13:01 = 121, 15:00 = 240
}
function parseTrends(d){
  var rows = d.trends || [];
  var out = [];
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(',');
    if(a.length < 8) continue;
    var idx = minuteIdx(a[0].slice(11));
    if(idx < 0) continue;
    out.push({ t:a[0].slice(11), idx:idx, price:num(a[2]), avg:num(a[7]), vol:num(a[5]) });
  }
  return { preClose:num(d.preClose), points:out };
}
function parseKlines(d, klt){
  var rows = d.klines || [];
  var arr = [];
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(',');
    if(a.length < 7) continue;
    arr.push({ d:a[0], o:num(a[1]), c:num(a[2]), h:num(a[3]), l:num(a[4]), v:num(a[5]), amt:num(a[6]), pct:num(a[8]), turn:num(a[10]) });
  }
  attachIndicators(arr);
  return arr;
}
function parseDetails(d){
  var rows = d.details || [];
  var out = [];
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(',');
    if(a.length < 5) continue;
    out.push({ t:a[0], price:num(a[1]), vol:num(a[2]), dir:num(a[4]) });
  }
  return out.reverse(); /* 最新在前 */
}

/* ==================== 集合竞价 ====================
   竞价量 / 额只在 09:15-09:30 有效：9:30 之后成交量会被连续竞价不断累加。
   取数两条路：
   ① 竞价窗口内随行情落盘快照，09:25 后最后一次快照即最终撮合结果；
   ② 盘后打开页面时，用东财逐笔里 09:25 的最终撮合行回填（逐笔被截断则跳过）。
   按自然日保留最近 12 天，用于“较昨日竞价额”对比。 */
var AUCTION_KEY = 'dp_auction_v1';
var AUCTION_KEEP = 12;
var auctionStore = (function(){
  try{
    var o = JSON.parse(localStorage.getItem(AUCTION_KEY));
    if(o && typeof o === 'object') return o;
  }catch(e){}
  return {};
})();
function auctionSave(){
  var days = Object.keys(auctionStore).sort();
  while(days.length > AUCTION_KEEP) delete auctionStore[days.shift()];
  try{ localStorage.setItem(AUCTION_KEY, JSON.stringify(auctionStore)); }catch(e){}
}
/* 09:15-09:30 为集合竞价窗口（含 09:25-09:30 的静默期） */
function auctionRunning(){
  var d = new Date(), w = d.getDay();
  if(w === 0 || w === 6) return false;
  var m = d.getHours() * 60 + d.getMinutes();
  return m >= 555 && m < 570;
}
function auctionOfToday(code){
  var book = auctionStore[todayStr()];
  return (book && book[code]) ? book[code] : null;
}
function auctionOfPrev(code){
  var today = todayStr(), days = Object.keys(auctionStore).sort();
  for(var i = days.length - 1; i >= 0; i--){
    if(days[i] >= today) continue;
    var r = auctionStore[days[i]][code];
    if(r && r.amt) return { day:days[i], rec:r };
  }
  return null;
}
function auctionPut(code, rec){
  var day = todayStr();
  if(!auctionStore[day]) auctionStore[day] = {};
  auctionStore[day][code] = rec;
  auctionSave();
}
/* 窗口内快照：现价为虚拟匹配价（09:25 前）或开盘价（09:25 后），成交量即已匹配量 */
function captureAuction(st){
  if(!auctionRunning() || !st || !st.quote) return;
  var q = st.quote;
  var px = num(q.f46) || num(q.f43);
  var vol = num(q.f47);
  if(!px || !vol) return;
  auctionPut(st.cfg.code, {
    p:px, pre:num(q.f60), vol:vol, amt:num(q.f48) || px * vol * 100,
    t:clockStr(new Date()), src:'live'
  });
}
/* 逐笔回填：09:25 最终撮合行的成交量即竞价总量，之前各行是虚拟撮合快照 */
function parseAuctionTicks(d){
  var rows = (d && d.data && d.data.details) || [];
  if(!rows.length) return null;
  var best = null;
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(',');
    if(a.length < 3) continue;
    if(a[0] > '09:25:59') break;          /* 之后已进入连续竞价 */
    best = { t:a[0], p:num(a[1]), vol:num(a[2]) };
  }
  if(!best || !best.p || !best.vol) return null;
  return { p:best.p, vol:best.vol, amt:best.p * best.vol * 100, t:best.t, src:'tick' };
}
function fetchAuctionTicks(secid){
  var url = 'https://push2.eastmoney.com/api/qt/stock/details/get?ut=' + EM_UT + '&secid=' + secid
    + '&fields1=f1,f2,f3,f4&fields2=f51,f52,f53,f54,f55&pos=-1500';
  return jsonp(url);
}
/* 当日没有快照时回填一次；失败按 5 分钟退避、最多试 3 次，避免接口限流时反复请求 */
function ensureAuctionBackfill(st){
  if(!st || auctionRunning() || auctionOfToday(st.cfg.code)) return;
  var day = todayStr(), now = Date.now();
  if(st.auctionDay !== day){
    st.auctionDay = day; st.auctionTryCount = 0; st.auctionTriedAt = 0;
  }
  if(st.auctionTryCount >= 3) return;
  if(st.auctionTriedAt && now - st.auctionTriedAt < 300000) return;
  st.auctionTryCount++;
  st.auctionTriedAt = now;
  fetchAuctionTicks(st.cfg.secid).then(function(d){
    var rec = parseAuctionTicks(d);
    if(!rec || auctionOfToday(st.cfg.code)) return;
    rec.pre = st.quote ? num(st.quote.f60) : null;
    auctionPut(st.cfg.code, rec);
    markDirty('ind:' + st.cfg.code);
  }).catch(function(){});
}
/* ==================== 个股所属板块（东财 slist，接口允许跨域） ====================
   返回该股票所属的行业 / 概念 / 地域板块及其实时涨跌幅，用于个股页“所属板块”条。 */
function fetchStockBoards(secid){
  var url = 'https://push2.eastmoney.com/api/qt/slist/get?spt=3&fltt=2&invt=2'
    + '&fields=f12,f13,f14,f3,f152&secid=' + secid + '&pn=1&pz=40&po=1&np=1';
  var ctl = window.AbortController ? new AbortController() : null;
  var timer = ctl ? setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, 8000) : 0;
  return fetch(url, ctl ? { signal:ctl.signal } : undefined).then(function(r){
    if(!r.ok) throw new Error('boards http ' + r.status);
    return r.json();
  }).then(function(d){
    if(timer) clearTimeout(timer);
    var rows = d && d.data && d.data.diff;
    if(!rows || !rows.length) return null;
    var out = [];
    for(var i = 0; i < rows.length; i++){
      var x = rows[i];
      if(!x || !x.f14) continue;
      out.push({ code:x.f12, name:String(x.f14), pct:num(x.f3) });
    }
    return out.length ? out : null;
  }, function(err){
    if(timer) clearTimeout(timer);
    throw err;
  });
}
/* ==================== 融资融券（交易所 T-1 数据） ====================
   数据源：东财数据中心个股两融明细，接口允许跨域，页面直接 fetch。
   同一标的每天只取一次，失败 10 分钟后重试。 */
var MARGIN_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_RZRQ_GGMX'
  + '&columns=ALL&pageNumber=1&pageSize=1&sortColumns=DATE&sortTypes=-1&source=WEB&client=WEB&filter=(scode%3D%22';
function fetchMargin(code){
  var ctl = window.AbortController ? new AbortController() : null;
  var timer = ctl ? setTimeout(function(){ ctl.abort(); }, 8000) : 0;
  return fetch(MARGIN_URL + code + '%22)', ctl ? { signal:ctl.signal } : undefined).then(function(r){
    if(!r.ok) throw new Error('margin http ' + r.status);
    return r.json();
  }).then(function(d){
    if(timer) clearTimeout(timer);
    var row = d && d.result && d.result.data && d.result.data[0];
    return row || null;
  });
}
function ensureMargin(st){
  if(!st) return;
  var day = todayStr();
  if(st.marginDay === day) return;
  if(st.marginAt && Date.now() - st.marginAt < 600000) return;
  st.marginAt = Date.now();
  fetchMargin(st.cfg.code).then(function(row){
    st.margin = row;
    st.marginDay = day;
    markDirty('ind:' + st.cfg.code);
  }).catch(function(){});
}
function parseFFlow(d){
  var rows = d.klines || [];
  if(!rows.length) return null;
  var last = rows[rows.length - 1].split(',');
  return { time:last[0], main:num(last[1]), small:num(last[2]), mid:num(last[3]), big:num(last[4]), huge:num(last[5]) };
}
function parseFFlowSeries(d){
  var rows = d.klines || [], out = [];
  for(var i = 0; i < rows.length; i++){
    var a = rows[i].split(',');
    if(a.length < 6) continue;
    var idx = minuteIdx(a[0].slice(11));
    if(idx < 0) continue;
    out.push({ t:a[0].slice(11), idx:idx, main:num(a[1]) });
  }
  return out;
}

/* ==================== 腾讯逐笔明细 + 实时资金流引擎 ==================== */
/* 腾讯明细（web.ifzq.gtimg.cn，支持 _var）：最新 100 笔，含全局序号/金额/主动方向 B|S，延迟 ≤2 秒 */
function fetchTxMingxi(tx, limit){
  var url = 'https://web.ifzq.gtimg.cn/appstock/app/dealinfo/getMingxiV2?code=' + tx
    + '&limit=' + (limit || 100) + '&direction=1&_var=__VAR__';
  return fetchTX(url).then(function(r){
    if(!r || r.code !== 0 || !r.data || !r.data.data) throw new Error('bad tx mingxi');
    return r.data.data;
  });
}
/* 解析为显示结构（兼容东财 details 字段名，扩展 seq/amt） */
function parseTxMingxi(rows){
  var out = [];
  for(var i = 0; i < rows.length; i++){
    var p = String(rows[i]).split('/');
    if(p.length < 7) continue;
    out.push({
      seq: parseInt(p[0], 10) || 0,
      t: p[1],
      price: num(p[2]),
      vol: num(p[4]),
      amt: num(p[5]),
      dir: p[6] === 'B' ? 2 : (p[6] === 'S' ? 1 : 0)
    });
  }
  return out;   /* 保持接口原序：最新在前 */
}
/* 资金流实时引擎
   口径（腾讯官方文档）：单笔金额 ≥ 20万元 或 成交量 ≥ 6万股(=600手) → 主力（超大单+大单）
   细分：超大单 ≥ 100万；大单 20万~100万；中单 4万~20万；小单 < 4万 */
var FLOW_MAIN_AMT = 200000, FLOW_MAIN_VOL = 600, FLOW_SUPER_AMT = 1000000, FLOW_MID_AMT = 40000;
function flowCatOf(amt, volHand){
  if(amt >= FLOW_SUPER_AMT) return 'huge';
  if(amt >= FLOW_MAIN_AMT || volHand >= FLOW_MAIN_VOL) return 'big';
  if(amt >= FLOW_MID_AMT) return 'mid';
  return 'small';
}
function liveFlowInit(st){
  if(!st.liveFlow){
    st.liveFlow = {
      ready:false, maxSeq:0, firstFed:false,
      tot:{ main:0, huge:0, big:0, mid:0, small:0 },
      base:null, baseSnap:null,
      buf:[], min:{}, minLoaded:false, flowInit:false, mainCool:{}
    };
  }
  var lf0 = st.liveFlow;
  if(!lf0.minLoaded){
    var saved = flowLocal.data[st.cfg.code];
    if(saved){
      if(saved.min) lf0.min = saved.min;
      if(saved.maxSeq) lf0.maxSeq = saved.maxSeq;
    }
    lf0.minLoaded = true;
  }
  return lf0;
}
/* 当日本地逐笔资金流：跨刷新保留，避免东财资金流历史接口不可用时副图空白 */
var FLOW_LOCAL_KEY = 'dp_flow_local_v1';
var flowLocal = (function(){
  try{
    var o = JSON.parse(localStorage.getItem(FLOW_LOCAL_KEY) || 'null');
    if(!o || o.date !== todayStr() || !o.data || typeof o.data !== 'object'){
      return { date:todayStr(), data:{}, at:0 };
    }
    o.at = 0;
    return o;
  }catch(e){ return { date:todayStr(), data:{}, at:0 }; }
})();
function flowLocalStore(st){
  var lf = st.liveFlow;
  if(!lf || !lf.min) return;
  var today = todayStr();
  if(flowLocal.date !== today) flowLocal = { date:today, data:{}, at:0 };
  flowLocal.data[st.cfg.code] = { min:lf.min, maxSeq:lf.maxSeq };
  var now = Date.now();
  if(now - (flowLocal.at || 0) < 15000) return;
  flowLocal.at = now;
  try{ localStorage.setItem(FLOW_LOCAL_KEY, JSON.stringify(flowLocal)); }catch(e){}
}
function localFlowSeries(st){
  var lf = st.liveFlow;
  if(!lf || !lf.min) return null;
  var keys = Object.keys(lf.min).map(Number).filter(function(n){ return n >= 0; }).sort(function(a, b){ return a - b; });
  if(!keys.length) return null;
  var cum = 0, out = [];
  for(var i = 0; i < keys.length; i++){
    cum += lf.min[keys[i]] || 0;
    out.push({ idx:keys[i], main:cum });
  }
  return out;
}
/* 吃掉一批明细：按全局序号增量累计（首吞含最近约 10 分钟）→ 返回新增笔（从旧到新） */
function feedLiveFlow(st, rows){
  var lf = liveFlowInit(st);
  lf.ready = true;
  var catchup = !!lf.catchup;
  var wasFirst = !lf.firstFed;
  if(catchup){
    /* 切股空档：只把累计值/序号对齐，不把历史逐笔当成新提醒 */
    lf.catchup = false;
    lf.buf = [];
    lf.flowInit = false;
  }
  var added = [];
  for(var i = rows.length - 1; i >= 0; i--){   /* 接口最新在前 → 从旧到新遍历 */
    var x = rows[i];
    if(!x.seq || x.seq <= lf.maxSeq) continue;
    lf.maxSeq = x.seq;
    if(!(x.amt > 0)) continue;
    var cat = flowCatOf(x.amt, x.vol || 0);
    var sign = (x.dir === 2) ? 1 : (x.dir === 1 ? -1 : 0);
    var v = x.amt * sign;
    lf.tot[cat] += v;
    if(cat === 'huge' || cat === 'big') lf.tot.main += v;
    /* 本地分钟级主力净流入（页面打开后逐笔累计，跨刷新保留） */
    if((cat === 'huge' || cat === 'big') && v){
      var mi = minuteIdx(String(x.t || '').slice(0, 5));
      if(mi >= 0) lf.min[mi] = (lf.min[mi] || 0) + v;
    }
    var ms = hmsToMs(x.t);
    if(!catchup && ms > 0) lf.buf.push({ ms: ms, main: (cat === 'huge' || cat === 'big') ? v : 0 });
    if(!catchup) added.push(x);
  }
  if(!lf.firstFed && added.length) lf.firstFed = true;
  lf.justPrimed = wasFirst;
  /* 缓冲只留最近 5 分钟（近 3 分钟窗口 + 余量） */
  var cut = Date.now() - 5 * 60 * 1000;
  var n0 = 0;
  while(n0 < lf.buf.length && lf.buf[n0].ms < cut) n0++;
  if(n0) lf.buf.splice(0, n0);
  flowLocalStore(st);
  return added;
}
function hmsToMs(hms){
  var p = String(hms).split(':');
  if(p.length < 3) return 0;
  var d = new Date();
  d.setHours(+p[0] || 0, +p[1] || 0, +p[2] || 0, 0);
  return d.getTime();
}
/* 东财基线（全天累计）到位时挂钩：之后显示 = 基线 + 自基线时刻起的腾讯增量 */
function liveFlowSetBase(st, emFlow){
  if(!emFlow || emFlow.main === null) return;
  var lf = liveFlowInit(st);
  lf.base = { main: emFlow.main, huge: emFlow.huge, big: emFlow.big, mid: emFlow.mid, small: emFlow.small };
  lf.baseSnap = { main: lf.tot.main, huge: lf.tot.huge, big: lf.tot.big, mid: lf.tot.mid, small: lf.tot.small };
}
/* 合成显示值：有基线 → 全天口径；无基线 → 自打开页面起（腾讯逐笔实时统计） */
function liveFlowView(st){
  var lf = st.liveFlow;
  if(!lf || !lf.ready) return null;
  var d = { main: lf.tot.main, huge: lf.tot.huge, big: lf.tot.big, mid: lf.tot.mid, small: lf.tot.small, full:false };
  if(lf.base && lf.baseSnap){
    d.main = lf.base.main + (lf.tot.main - lf.baseSnap.main);
    d.huge = lf.base.huge + (lf.tot.huge - lf.baseSnap.huge);
    d.big = lf.base.big + (lf.tot.big - lf.baseSnap.big);
    d.mid = lf.base.mid + (lf.tot.mid - lf.baseSnap.mid);
    d.small = lf.base.small + (lf.tot.small - lf.baseSnap.small);
    d.full = true;
  }
  return d;
}
/* 近 3 分钟主力净流入（实时，3 秒级感知） */
function liveFlow3Min(st){
  var lf = st.liveFlow;
  if(!lf || !lf.ready || !lf.buf.length) return null;
  var cut = Date.now() - 3 * 60 * 1000;
  var sum = 0, n = 0;
  for(var i = lf.buf.length - 1; i >= 0; i--){
    if(lf.buf[i].ms < cut) break;
    sum += lf.buf[i].main;
    n++;
  }
  return { sum:sum, n:n };
}
/* 实时主力异动提醒（首吞批次只初始化不提醒；同向 120 秒冷却） */
function checkLiveMainFlow(st){
  var lf = st.liveFlow;
  if(!lf || !lf.ready || !lf.firstFed) return;
  var w = liveFlow3Min(st);
  if(!w || w.n < 5) return;
  if(!lf.flowInit){ lf.flowInit = true; return; }
  var cool = lf.mainCool, now = Date.now();
  var ac = alertCfgOf(st);
  if(w.sum >= ac.main){
    if(cool.in && now - cool.in < 120000) return;
    cool.in = now;
    pushAlert(st, 'main-in', '近3分钟主力净流入 +' + Math.round(w.sum / 1e4) + '万（逐笔实时）');
  } else if(w.sum <= -ac.main){
    if(cool.out && now - cool.out < 120000) return;
    cool.out = now;
    pushAlert(st, 'main-out', '近3分钟主力净流出 ' + Math.round(w.sum / 1e4) + '万（逐笔实时）');
  }
}
/* 大单提醒（腾讯明细版）：只对增量笔检查；首吞批次不提醒（防误报） */
function checkBigOrdersTx(st, det, added){
  if(!st.liveFlow || !st.liveFlow.firstFed) return;
  /* 首次吞入的 100 笔只作为基线，不补报历史大单 */
  if(st.liveFlow.justPrimed){ st.liveFlow.justPrimed = false; return; }
  var ac = alertCfgOf(st);
  for(var i = 0; i < added.length; i++){   /* added 从旧到新，保证提醒按时序 */
    var x = added[i];
    if(x.dir !== 1 && x.dir !== 2) continue;
    var amt = x.amt || 0;
    if(amt >= ac.big){
      pushAlert(st, x.dir === 2 ? 'big-buy' : 'big-sell',
        fmt(x.price) + ' × ' + x.vol + '手 ≈ ' + (amt / 1e4 >= 100 ? (amt / 1e4).toFixed(0) : (amt / 1e4).toFixed(1)) + '万');
    }
  }
}

/* ==================== 提醒系统 ==================== */
var ALERT_KEY = 'dp_alert_hist_v1';
var ALERT_CFG_KEY = 'dp_alert_cfg_v1';
var alertCfg = (function(){
  try{
    var raw = localStorage.getItem(ALERT_CFG_KEY);
    if(raw){ var o = JSON.parse(raw); return { big:o.big || 1000000, main:o.main || 5000000 }; }
  }catch(e){}
  return { big:1000000, main:5000000 };   /* 大单金额阈值 / 主力3分钟异动阈值（元） */
})();
/* 每股提醒配置：大单/主力阈值 + 静音到期时间（未设置时继承全局阈值） */
var STOCK_ALERT_KEY = 'dp_alert_stock_v1';
var stockAlertCfg = (function(){
  try{
    var raw = localStorage.getItem(STOCK_ALERT_KEY);
    var o = raw ? JSON.parse(raw) : null;
    return (o && typeof o === 'object') ? o : {};
  }catch(e){ return {}; }
})();
function saveStockAlertCfg(){
  try{ localStorage.setItem(STOCK_ALERT_KEY, JSON.stringify(stockAlertCfg)); }catch(e){}
}
function alertCfgOf(st){
  var code = st && st.cfg ? st.cfg.code : '';
  var c = stockAlertCfg[code] || {};
  return {
    big: c.big || alertCfg.big,
    main: c.main || alertCfg.main
  };
}
function stockMuted(st){
  var code = st && st.cfg ? st.cfg.code : '';
  var c = stockAlertCfg[code];
  return !!(c && c.muteUntil && Date.now() < c.muteUntil);
}
function todayStr(){ var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
var alertHist = (function(){
  try{
    var raw = localStorage.getItem(ALERT_KEY);
    if(!raw) return {};
    var obj = JSON.parse(raw), today = todayStr();
    Object.keys(obj).forEach(function(code){
      obj[code] = (obj[code] || []).filter(function(x){ return x && x.d === today; });
    });
    return obj;
  }catch(e){ return {}; }
})();
function saveAlertHist(){
  try{ localStorage.setItem(ALERT_KEY, JSON.stringify(alertHist)); }catch(e){}
}
function detailKey(x){ return x.t + '|' + x.price + '|' + x.vol + '|' + x.dir; }

var toastCool = {};
var TOAST_TAG = { 'big-buy':['大单买入','buy'], 'big-sell':['大单卖出','sell'], 'main-in':['主力流入','buy'], 'main-out':['主力流出','sell'],
                  'key-down':['跌破关键位','sell'], 'key-up':['站上关键位','buy'], 'fund-flip':['主力资金','buy'], 'heat-high':['热度升温','buy'], 'heat-low':['无人问津','sell'],
                  'limit-up':['涨停触板','buy'], 'limit-down':['跌停触板','sell'], 'near-up':['逼近涨停','buy'], 'near-down':['逼近跌停','sell'], 'vol-spike':['放量','buy'] };
/* 提醒未读数（顶栏红点） */
var alertUnread = 0;
function updateAlertBadge(){
  var b = $('#alertCount');
  if(!b) return;
  b.textContent = alertUnread > 99 ? '99+' : String(alertUnread);
  b.style.display = alertUnread > 0 ? 'block' : 'none';
}
function seedAlertBadge(){
  var n = 0;
  for(var c in alertHist) n += (alertHist[c] || []).length;
  alertUnread = n;
  updateAlertBadge();
}
/* 系统通知：页面切到后台也能收到（需用户授权） */
function notifySystem(st, type, text){
  if(!watchCfg.sysNotify) return;
  try{
    if(window.Notification && Notification.permission === 'granted'){
      var nm = st ? st.cfg.name : '盯盘台';
      var tg = (TOAST_TAG[type] || ['提醒', ''])[0];
      new Notification(nm + ' · ' + tg, { body:text, tag:'dp_' + (st ? st.cfg.code : 'x') + '_' + type });
    }
  }catch(e){}
}
function pushAlert(st, type, text){
  if(st && st.muteUntil && Date.now() < st.muteUntil) return;   /* 切股瞬间不补报历史提醒 */
  if(st && stockMuted(st)) return;                               /* 该股已手动静音 */
  var rec = { d:todayStr(), t:clockStr(), type:type, text:text };
  var arr = alertHist[st.cfg.code] || (alertHist[st.cfg.code] = []);
  arr.unshift(rec);
  if(arr.length > 300) arr.length = 300;
  saveAlertHist();
  st.alertUnread = (st.alertUnread || 0) + 1;
  alertUnread++;
  updateAlertBadge();
  markDirty('alerts:' + st.cfg.code);
  showToast(st, type, text);
  notifySystem(st, type, text);
  if(watchPanelOpen) renderAlertHistory();
}
function showToast(st, type, text){
  var tm = TOAST_TAG[type] || ['提醒', ''];
  var dir = tm[1] === 'sell' ? 'sell' : 'buy';
  /* 同股同向节流，避免极端行情刷屏（记录不受影响） */
  var coolKey = st.cfg.code + ':' + type;
  var coolMs = type.indexOf('big') === 0 ? 4000 : 10000;
  var now = Date.now();
  if(toastCool[coolKey] && now - toastCool[coolKey] < coolMs) return;
  toastCool[coolKey] = now;
  var wrap = $('#toastWrap');
  if(!wrap) return;
  var el = document.createElement('div');
  el.className = 'toast ' + dir;
  el.innerHTML = '<div class="toast-head"><span class="toast-tag ' + dir + '">' + tm[0] + '</span>' +
    '<span class="toast-name">' + st.cfg.name + '</span><span class="toast-time">' + clockStr() + '</span>' +
    '<span class="toast-x">✕</span></div><div class="toast-text">' + text + '</div><div class="toast-bar ' + dir + '"></div>';
  wrap.appendChild(el);
  while(wrap.children.length > 4) wrap.removeChild(wrap.firstChild);
  var gone = false;
  function close(){
    if(gone) return; gone = true;
    el.classList.add('out');
    setTimeout(function(){ try{ el.remove(); }catch(e){} }, 320);
  }
  el.querySelector('.toast-x').addEventListener('click', close);
  setTimeout(close, 5000);   /* 5 秒自动关闭 */
}
/* 大单检测：首次快照只登记（不误报历史），之后新增逐笔判定 */
function checkBigOrders(st, details){
  var seen = st.seenDetail || (st.seenDetail = {});
  if(!st.detailInit){
    details.forEach(function(x){ seen[detailKey(x)] = 1; });
    st.detailInit = true;
    return;
  }
  var ac = alertCfgOf(st);
  /* 从旧到新遍历，保证提醒按时间顺序 */
  for(var i = details.length - 1; i >= 0; i--){
    var x = details[i], k = detailKey(x);
    if(seen[k]) continue;
    seen[k] = 1;
    if(x.dir !== 1 && x.dir !== 2) continue;
    var amt = (x.price || 0) * (x.vol || 0) * 100;
    if(amt >= ac.big){
      pushAlert(st, x.dir === 2 ? 'big-buy' : 'big-sell',
        fmt(x.price) + ' × ' + x.vol + '手 ≈ ' + (amt / 1e4 >= 100 ? (amt / 1e4).toFixed(0) : (amt / 1e4).toFixed(1)) + '万');
    }
  }
}
/* 主力资金异动：最近 3 分钟累计净流入变化超过阈值 */
function checkMainFlow(st){
  var ser = st.fflowSeries;
  if(!ser || ser.length < 4) return;
  if(!st.flowInit){ st.flowInit = true; return; }
  var last = ser[ser.length - 1];
  if(last.main === null) return;
  var target = last.idx - 3, ref = null;
  for(var i = ser.length - 1; i >= 0; i--){
    if(ser[i].idx <= target){ ref = ser[i]; break; }
  }
  if(!ref || ref.main === null) return;
  var delta = last.main - ref.main;
  var cool = st.mainCool || (st.mainCool = {});
  var now = Date.now();
  var ac = alertCfgOf(st);
  if(delta >= ac.main){
    if(cool.in && now - cool.in < 120000) return;
    cool.in = now;
    pushAlert(st, 'main-in', '近3分钟主力净流入 +' + Math.round(delta / 1e4) + '万（当日累计 ' + (last.main > 0 ? '+' : '') + Math.round(last.main / 1e4) + '万）');
  } else if(delta <= -ac.main){
    if(cool.out && now - cool.out < 120000) return;
    cool.out = now;
    pushAlert(st, 'main-out', '近3分钟主力净流出 ' + Math.round(delta / 1e4) + '万（当日累计 ' + Math.round(last.main / 1e4) + '万）');
  }
}
/* 涨跌停触板 / 逼近涨跌停 */
function checkLimitAlert(st){
  if(!watchCfg.limitAlert) return;
  var q = st.quote;
  if(!q) return;
  var px = num(q.f43), lu = num(q.f51), ld = num(q.f52);
  if(px === null || lu === null || ld === null || !(lu > ld)) return;
  var nowState = '';
  if(px >= lu - 0.001) nowState = 'up';
  else if(px <= ld + 0.001) nowState = 'down';
  else if(lu > 0 && (lu - px) / lu * 100 <= 0.5) nowState = 'nearUp';
  else if(ld > 0 && (px - ld) / ld * 100 <= 0.5) nowState = 'nearDown';
  if(nowState === st.limitState) return;
  var first = (st.limitState === undefined);
  var prev = st.limitState || '';
  st.limitState = nowState;
  if(first) return;   /* 首次只记录状态，避免打开页面就补报历史 */
  if(nowState === 'up' && prev !== 'up'){
    var seal = st.bid && st.bid.bids && st.bid.bids[0] ? st.bid.bids[0].vol : null;
    pushAlert(st, 'limit-up', '涨停 ' + fmt(px) + (seal ? ' · 封单 ' + fmtVolShort(seal) + '手' : ''));
  } else if(nowState === 'down' && prev !== 'down'){
    pushAlert(st, 'limit-down', '跌停 ' + fmt(px));
  } else if(nowState === 'nearUp' || nowState === 'nearDown'){
    if(Date.now() - (st.limitNearAt || 0) < 300000) return;
    st.limitNearAt = Date.now();
    pushAlert(st, nowState === 'nearUp' ? 'near-up' : 'near-down',
      '距' + (nowState === 'nearUp' ? '涨停' : '跌停') + '仅 ' + Math.abs((nowState === 'nearUp' ? lu / px - 1 : 1 - ld / px) * 100).toFixed(2) + '%');
  }
}
/* 放量提醒：量比首次达到 3 倍 */
function checkVolAlert(st){
  if(!watchCfg.volAlert) return;
  var q = st.quote;
  if(!q) return;
  var vr = num(q.f50);
  if(vr === null) return;
  if(st.volSpiked === undefined){ st.volSpiked = vr >= 3; return; }   /* 首次只记状态 */
  if(vr >= 3 && !st.volSpiked){
    st.volSpiked = true;
    pushAlert(st, 'vol-spike', '量比 ' + vr.toFixed(2) + '，成交明显放大');
  } else if(vr < 2.5){
    st.volSpiked = false;
  }
}
