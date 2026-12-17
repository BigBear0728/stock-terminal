/* ==================== 副图2：技术指标面板 ==================== */
var SUB2_LABELS = {
  macd:'MACD', kdj:'KDJ', rsi:'RSI', wr:'WR', cci:'CCI',
  bias:'BIAS', atr:'ATR', obv:'OBV', flow:'资金流'
};
var SUB2_KEY = 'dp_sub2_v1';
var SUB3_KEY = 'dp_sub3_v1';
(function(){
  try{
    var v = localStorage.getItem(SUB2_KEY);
    if(v && SUB2_LABELS[v]) ui.sub2 = v;
    var v3 = localStorage.getItem(SUB3_KEY);
    if(v3 && SUB2_LABELS[v3]) ui.sub3 = v3;
  }catch(e){}
})();
function sub2Options(st){
  return ui.view === 'trend'
    ? ['macd', 'rsi', 'flow']
    : ['macd', 'kdj', 'rsi', 'wr', 'cci', 'bias', 'atr', 'obv'];
}
function renderSub2Tabs(st){
  var box = cardEls && cardEls.sub2Tabs;
  if(!box) return;
  var opts = sub2Options(st);
  if(ui.sub2 && opts.indexOf(ui.sub2) < 0) ui.sub2 = 'macd';
  box.innerHTML = '<span class="sub2-label">副图</span>' + opts.map(function(k){
    return '<button data-sub2="' + k + '"' + (ui.sub2 === k ? ' class="active"' : '') + '>' + SUB2_LABELS[k] + '</button>';
  }).join('');
  try{ box.scrollLeft = 0; }catch(e){}
}
function renderChipToggle(st){
  var b = cardEls && cardEls.chipToggle;
  if(!b) return;
  /* 始终可见；高亮表示"当前正在显示筹码" */
  b.classList.toggle('active', ui.view === 'kline' && ui.klt === 'day' && !!ui.chipOn);
}
/* K线工具栏：周期选中态 / 指标开关选中态 / 视图显隐 */
function renderKlBar(){
  var bar = cardEls && cardEls.klBar;
  var e0 = cardEls;
  if(!bar) return;
  var show = ui.view === 'kline';
  var dual = show && !!ui.sub3;
  if(e0.chartCol) e0.chartCol.classList.toggle('dual-sub', dual);
  if(e0.chartSub3) e0.chartSub3.style.display = dual ? '' : 'none';
  if(e0.sub3Sel) e0.sub3Sel.value = ui.sub3 || '';
  if(e0.sub3Head) setText(e0.sub3Head, dual ? ('副图二 · ' + SUB2_LABELS[ui.sub3]) : '副图二');
  if(e0 && e0.heatWrap){                      /* 热度 / 筹码视图：主图副图整体让位 */
    var hideMain = (ui.view === 'heat' || ui.view === 'chips');
    e0.heatWrap.classList.toggle('on', ui.view === 'heat');
    if(e0.chipWrap) e0.chipWrap.classList.toggle('on', ui.view === 'chips');
    if(e0.chartMain) e0.chartMain.style.display = hideMain ? 'none' : '';
    if(e0.chartSub) e0.chartSub.style.display = hideMain ? 'none' : '';
    if(e0.chartSub2) e0.chartSub2.style.display = hideMain ? 'none' : '';
    if(e0.chartSub3) e0.chartSub3.style.display = (hideMain || !dual) ? 'none' : '';
  }
  bar.style.display = show ? '' : 'none';
  if(!show) return;
  bar.querySelectorAll('[data-klt]').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-klt') === ui.klt);
  });
  var ma = bar.querySelector('[data-tgl="ma"]');
  if(ma) ma.classList.toggle('active', !!ui.maOn);
  var boll = bar.querySelector('[data-tgl="boll"]');
  if(boll) boll.classList.toggle('active', !!ui.bollOn);
}

/* ==================== 图表绘制公共 ==================== */
/* K 线可见窗口切片（缩放 + 平移）：kbars=显示根数 koff=距最新平移根数 */
function klineView(all, iw, opt){
  if(!all || !all.length) return null;
  var wantBars = (opt && opt.bars != null) ? opt.bars : (ui.kbars != null ? ui.kbars : Math.max(60, Math.floor(iw / 6.5)));
  var bars = Math.max(20, Math.min(all.length, Math.round(wantBars)));
  var maxOff = Math.max(0, all.length - bars);
  var wantOff = (opt && opt.off != null) ? opt.off : (ui.koff || 0);
  var off = Math.max(0, Math.min(wantOff, maxOff));
  var end = all.length - off, start = end - bars;
  return { bars: all.slice(start, end), start: start, slot: iw / bars, total: all.length, maxOff: maxOff };
}
/* X 轴标签：月K 26-10 / 分钟 10:55 / 日周K 10-09 */
function kAxisLabel(dstr, klt){
  if(!dstr) return '';
  if(klt === 'month') return dstr.slice(2, 7);
  if(/^m\d+$/.test(klt)) return dstr.slice(11, 16);
  return dstr.slice(5);
}
/* K 线主图顶部留白（随图例行数自适应） */
function klinePadT(){
  var rows = (ui.maOn ? 1 : 0) + (ui.bollOn ? 1 : 0) + ((ui.chipOn && ui.klt === 'day') ? 1 : 0);
  return 8 + Math.max(1, rows) * 14;
}
function setupCanvas(cv){
  var dpr = window.devicePixelRatio || 1;
  var W = cv.clientWidth, H = cv.clientHeight;
  if(!W || !H) return null;
  var bw = Math.round(W * dpr), bh = Math.round(H * dpr);
  if(cv.width !== bw || cv.height !== bh){   /* 尺寸变化才重分配 buffer，避免无谓清空 */
    cv.width = bw; cv.height = bh;
  }
  var ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  return { ctx:ctx, W:W, H:H };
}
function emptyChart(cv, text){
  var s = setupCanvas(cv);
  if(!s) return;
  var ctx = s.ctx;
  ctx.fillStyle = '#9aa3b0';
  ctx.font = '12px "Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, s.W / 2, s.H / 2);
  ctx.textAlign = 'left';
}
function nicePctRange(devPct){
  var steps = [0.3, 0.5, 0.8, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20];
  for(var i = 0; i < steps.length; i++){ if(devPct <= steps[i]) return steps[i]; }
  return Math.ceil(devPct);
}
/* 持仓成本线：仅当成本在当前可视价格区间内时绘制 */
function drawHoldingCost(ctx, st, x1, x2, yOf, lo, hi, lastPx){
  var hold = holdingOf(st && st.cfg ? st.cfg.code : '');
  if(!hold || !hold.qty || !(hold.cost > 0)) return;
  var cost = hold.cost;
  var outside = cost > hi ? 1 : (cost < lo ? -1 : 0);
  var y = outside ? (outside > 0 ? yOf(hi) + 9 : yOf(lo) - 9) : yOf(cost);
  ctx.setLineDash([5, 3]);
  ctx.strokeStyle = outside ? 'rgba(124,58,237,.45)' : 'rgba(124,58,237,.78)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.setLineDash([]);
  var pnl = (lastPx && cost) ? (lastPx - cost) / cost * 100 : null;
  var txt = '成本 ' + fmt(cost) + (pnl === null ? '' : ' ' + fmtSigned(pnl, 1) + '%') +
    (outside > 0 ? ' ↑' : (outside < 0 ? ' ↓' : ''));
  ctx.font = '9.5px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'middle';
  var tw = ctx.measureText(txt).width + 9;
  if(outside){
    ctx.fillStyle = 'rgba(255,255,255,.94)';
    ctx.fillRect(x2 - tw - 2, y - 8, tw, 16);
    ctx.fillStyle = 'rgba(124,58,237,.85)';
    ctx.textAlign = 'right';
    ctx.fillText(txt, x2 - 6, y);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.fillRect(x1 + 3, y - 8, tw, 16);
    ctx.fillStyle = '#7c3aed';
    ctx.textAlign = 'left';
    ctx.fillText(txt, x1 + 7, y);
  }
}


/* ==================== 分时主图 ==================== */
function drawTrendMain(st){
  var e = cardEls;
  if(ui.view !== 'trend') return;
  var cv = e.cvMain;
  if(!st.trends){ emptyChart(cv, '分时加载中…'); return; }
  if(!st.trends.points.length){ emptyChart(cv, '暂无分时数据'); return; }
  var s = setupCanvas(cv); if(!s) return;
  var ctx = s.ctx, W = s.W, H = s.H;
  var pre = st.trends.preClose;
  if(pre === null){ emptyChart(cv, '暂无分时数据'); return; }
  var pts = st.trends.points;

  var padL = 6, padR = 56, padT = 16, padB = 15;
  var iw = W - padL - padR, ih = H - padT - padB;

  /* y 范围（对称） */
  var maxDev = 0, maxP = -Infinity, minP = Infinity;
  pts.forEach(function(p){
    maxDev = Math.max(maxDev, Math.abs(p.price - pre));
    if(p.price > maxP) maxP = p.price;
    if(p.price < minP) minP = p.price;
  });
  /* 顶部极值标注用行情接口的全天最高/最低（含瞬时极值，与盘口数据一致） */
  if(st.quote){
    var hq = num(st.quote.f44), lq = num(st.quote.f45);
    if(hq !== null) maxP = hq;
    if(lq !== null) minP = lq;
  }
  maxDev = maxDev * 1.12 || pre * 0.005;
  var rangePct = nicePctRange(maxDev / pre * 100);
  maxDev = pre * rangePct / 100;

  var xOf = function(idx){ return padL + idx / 240 * iw; };
  var yOf = function(v){ return padT + (maxDev - (v - pre)) / (maxDev * 2) * ih; };

  /* 横向网格 + 右侧百分比标签 */
  ctx.font = '10.5px "Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'middle';
  for(var k = -2; k <= 2; k++){
    var pv = pre + maxDev * k / 2;
    var y = yOf(pv);
    ctx.strokeStyle = (k === 0) ? '#c8cdd6' : '#eef0f3';
    ctx.setLineDash(k === 0 ? [4, 4] : []);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.setLineDash([]);
    var label = (k === 0 ? '0.00%' : fmtSigned(maxDev * k / 2 / pre * 100, 2) + '%');
    ctx.fillStyle = (k === 0) ? '#6b7482' : (k > 0 ? '#e5432d' : '#0e9f5c');
    ctx.textAlign = 'left';
    ctx.fillText(label, W - padR + 7, y);
  }
  /* 纵向网格（整半点） */
  [60, 120, 180].forEach(function(idx){
    var x = xOf(idx);
    ctx.strokeStyle = '#eef0f3';
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
  });
  /* 底部时间标签 */
  ctx.fillStyle = '#9aa3b0';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  [0, 60, 120, 180, 240].forEach(function(idx){
    var t = idx === 120 ? '11:30/13:00' : (idx === 0 ? '09:30' : (idx === 60 ? '10:30' : (idx === 180 ? '14:00' : '15:00')));
    ctx.fillText(t, xOf(idx), H - padB + 3);
  });

  /* 价格线 */
  var last = pts[pts.length - 1];
  var lineColor = last.price >= pre ? '#e5432d' : '#0e9f5c';
  var fillTop = last.price >= pre ? 'rgba(229,67,45,.16)' : 'rgba(14,159,92,.16)';

  ctx.beginPath();
  pts.forEach(function(p, i){
    var x = xOf(p.idx), y = yOf(p.price);
    if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = lineColor; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.stroke();

  /* 渐变填充 */
  var g = ctx.createLinearGradient(0, padT, 0, padT + ih);
  g.addColorStop(0, fillTop); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.lineTo(xOf(last.idx), yOf(pre)); ctx.lineTo(xOf(pts[0].idx), yOf(pre));
  ctx.closePath(); ctx.fillStyle = g; ctx.fill();

  /* 均价线 */
  ctx.beginPath();
  var started = false;
  pts.forEach(function(p){
    if(p.avg === null) return;
    var x = xOf(p.idx), y = yOf(p.avg);
    if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#d9a404'; ctx.lineWidth = 1.1; ctx.stroke();

  /* 持仓成本线 */
  drawHoldingCost(ctx, st, padL, W - padR, yOf, pre - maxDev, pre + maxDev, last.price);

  /* 最新点 */
  var lx = xOf(last.idx), ly = yOf(last.price);
  ctx.beginPath(); ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = lineColor; ctx.fill();
  ctx.beginPath(); ctx.arc(lx, ly, 5.5, 0, Math.PI * 2);
  ctx.strokeStyle = lineColor; ctx.globalAlpha = .35; ctx.stroke(); ctx.globalAlpha = 1;

  /* 放量异动标记（分钟量 > 3.2×已过分钟均量，取最显著的若干点） */
  var vSum = 0, vCnt = 0;
  pts.forEach(function(p){ if(p.vol > 0){ vSum += p.vol; vCnt++; } });
  if(vCnt > 8){
    var vAvg = vSum / vCnt;
    var marks = pts.filter(function(p){ return p.vol > vAvg * 3.2 && p.idx >= 3; });
    if(marks.length > 12){
      marks.sort(function(a, b){ return b.vol - a.vol; });
      marks = marks.slice(0, 12);
      marks.sort(function(a, b){ return a.idx - b.idx; });
    }
    marks.forEach(function(p){
      var mx = xOf(p.idx), my = yOf(p.price) - 10;
      ctx.strokeStyle = 'rgba(240,160,47,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(mx, my + 3.5); ctx.lineTo(mx, yOf(p.price) - 3); ctx.stroke();
      ctx.beginPath(); ctx.arc(mx, my, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = '#f0a02f'; ctx.lineWidth = 1.2; ctx.stroke();
    });
  }

  /* 顶部极值标注 */
  ctx.font = '11px "Microsoft YaHei",sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#e5432d';
  ctx.fillText('最高 ' + fmt(maxP), padL + 2, 2);
  var hw = ctx.measureText('最高 ' + fmt(maxP)).width;
  ctx.fillStyle = '#0e9f5c';
  ctx.fillText('最低 ' + fmt(minP), padL + 2 + hw + 14, 2);
  ctx.fillStyle = '#9aa3b0';
  ctx.fillText('均价 ' + fmt(last.avg), padL + 2 + (hw + 14) * 2, 2);

  /* hover 十字线 */
  if(ui.hover && ui.hover.type === 'trend' && ui.hover.pt){
    var hp = ui.hover.pt;
    var hx = xOf(hp.idx), hy = yOf(hp.price);
    ctx.strokeStyle = '#8a919e'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, hy); ctx.lineTo(W - padR, hy); ctx.stroke();
    ctx.setLineDash([]);
    /* 右侧价格标签 */
    ctx.fillStyle = '#1a1d23';
    var plab = fmt(hp.price);
    var tw = ctx.measureText(plab).width + 10;
    ctx.fillRect(W - padR + 3, hy - 8, tw, 16);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(plab, W - padR + 8, hy);
  }
}

/* ==================== 分时量能 ==================== */
function drawTrendVol(st){
  var e = cardEls;
  if(ui.view !== 'trend') return;
  var cv = e.cvSub;
  if(!st.trends || !st.trends.points.length){ emptyChart(cv, ''); return; }
  var s = setupCanvas(cv); if(!s) return;
  var ctx = s.ctx, W = s.W, H = s.H;
  var pts = st.trends.points;
  var padL = 6, padR = 56, padT = 8, padB = 4;
  var iw = W - padL - padR, ih = H - padT - padB;
  var maxV = 0;
  pts.forEach(function(p){ if(p.vol > maxV) maxV = p.vol; });
  if(!maxV){ emptyChart(cv, '暂无成交量'); return; }
  var slot = iw / 241;
  var bw = Math.max(1, slot - 0.8);
  var prev = st.trends.preClose;
  var xOf = function(idx){ return padL + idx / 240 * iw; };
  pts.forEach(function(p){
    var h = Math.max(1, (p.vol / maxV) * ih);
    var c = (p.price >= prev) ? '#e5432d' : '#0e9f5c';
    ctx.fillStyle = c; ctx.globalAlpha = .75;
    ctx.fillRect(xOf(p.idx) - bw / 2, H - padB - h, bw, h);
    ctx.globalAlpha = 1;
    prev = p.price;
  });
  /* hover 竖线 */
  if(ui.hover && ui.hover.type === 'trend' && ui.hover.pt){
    var hx = xOf(ui.hover.pt.idx);
    ctx.strokeStyle = '#8a919e'; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, H); ctx.stroke();
    ctx.setLineDash([]);
  }
}

/* ==================== 日K图 ==================== */
function drawKlineMain(st){
  var e = cardEls;
  if(ui.view !== 'kline') return;
  var cv = e.cvMain;
  var all = klOf(st);
  if(!all || !all.length){
    emptyChart(cv, all === null
      ? ((st.kFail ? 'K线暂不可用 · 自动重试中…' : '') || (KLT_LABEL[ui.klt] || 'K线') + '加载中…')
      : '暂无K线数据');
    return;
  }
  var s = setupCanvas(cv); if(!s) return;
  var ctx = s.ctx, W = s.W, H = s.H;
  var padL = 6, padR = 56, padB = 15;
  var iw = W - padL - padR;
  var kv = klineView(all, iw);
  if(!kv || !kv.bars.length){ emptyChart(cv, '暂无K线数据'); return; }
  var bars = kv.bars, slot = kv.slot;
  var padT = klinePadT(), ih = H - padT - padB;

  var hi = -Infinity, lo = Infinity;
  bars.forEach(function(b){
    hi = Math.max(hi, b.h); lo = Math.min(lo, b.l);
    if(ui.bollOn && b.bollUp != null){ hi = Math.max(hi, b.bollUp); lo = Math.min(lo, b.bollDn); }
  });
  var span = hi - lo || hi * 0.02;
  hi += span * 0.06; lo -= span * 0.06;
  var bw = Math.max(1.5, slot * 0.62);
  var xOf = function(i){ return padL + slot * (i + 0.5); };
  var yOf = function(v){ return padT + (hi - v) / (hi - lo) * ih; };

  /* 网格 */
  ctx.font = '10.5px "Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'middle'; 
  for(var k = 0; k <= 4; k++){
    var y = padT + ih * k / 4;
    ctx.strokeStyle = '#eef0f3';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = '#9aa3b0'; ctx.textAlign = 'left';
    ctx.fillText(fmt(hi - (hi - lo) * k / 4), W - padR + 7, y);
  }
  /* 边线 */
  ctx.strokeStyle = '#e5e8ec'; ctx.beginPath();
  ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();

  /* 蜡烛 */
  bars.forEach(function(b, i){
    var x = xOf(i);
    var upBar = b.c >= b.o;
    var color = upBar ? '#e5432d' : '#0e9f5c';
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, yOf(b.h)); ctx.lineTo(x, yOf(b.l)); ctx.stroke();
    var yo = yOf(b.o), yc = yOf(b.c);
    var top = Math.min(yo, yc), hh = Math.max(1.2, Math.abs(yc - yo));
    ctx.fillRect(x - bw / 2, top, bw, hh);
  });

  /* BOLL(20,2)（先画，避免盖住均线） */
  if(ui.bollOn){
    [['bollUp', 'rgba(100,116,139,.8)', [4, 3]],
     ['bollMid', '#f59e0b', null],
     ['bollDn', 'rgba(100,116,139,.8)', [4, 3]]].forEach(function(bs){
      ctx.beginPath();
      var started = false;
      bars.forEach(function(b, i){
        var v = b[bs[0]];
        if(v === null || v === undefined) return;
        var x = xOf(i), y = yOf(v);
        if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      if(bs[2]) ctx.setLineDash(bs[2]);
      ctx.strokeStyle = bs[1]; ctx.lineWidth = 1; ctx.stroke();
      ctx.setLineDash([]);
    });
  }
  /* 均线 MA5/10/20/60 */
  if(ui.maOn){
    var maStyles = [['ma5', '#f0a02f'], ['ma10', '#3b82f6'], ['ma20', '#a855f7'], ['ma60', '#14b8a6']];
    maStyles.forEach(function(ms){
      ctx.beginPath();
      var started = false;
      bars.forEach(function(b, i){
        var v = b[ms[0]];
        if(v === null || v === undefined) return;
        var x = xOf(i), y = yOf(v);
        if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = ms[1]; ctx.lineWidth = 1.1; ctx.stroke();
    });
  }

  /* 持仓成本线 */
  drawHoldingCost(ctx, st, padL, W - padR, yOf, lo, hi, bars[bars.length - 1].c);

  /* x 轴时间标签（随周期变化：月K 26-10 / 分钟 10:55 / 日周K 10-09） */
  ctx.fillStyle = '#9aa3b0'; ctx.textBaseline = 'top';
  var cnt = 4;
  for(var t = 0; t <= cnt; t++){
    var bi = Math.min(bars.length - 1, Math.round((bars.length - 1) * t / cnt));
    ctx.textAlign = t === 0 ? 'left' : (t === cnt ? 'right' : 'center');
    var bx = xOf(bi);
    ctx.fillText(kAxisLabel(bars[bi].d, ui.klt), bx, H - padB + 3);
  }

  /* 图例区（逐行）：MA / BOLL / 筹码统计（数值随十字光标联动） */
  ctx.font = '10px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  var lastBar = bars[bars.length - 1];
  var legendBar = (ui.hover && ui.hover.type === 'kline' && ui.hover.i >= 0 && ui.hover.i < bars.length)
    ? bars[ui.hover.i] : lastBar;
  var ly = 2;
  if(ui.maOn){
    var lx = padL + 2;
    [['ma5', '#f0a02f'], ['ma10', '#3b82f6'], ['ma20', '#a855f7'], ['ma60', '#14b8a6']].forEach(function(ms){
      var v = legendBar[ms[0]];
      ctx.fillStyle = ms[1];
      var txt = ms[0].toUpperCase() + ' ' + (v == null ? '--' : fmt(v));
      ctx.fillText(txt, lx, ly);
      lx += ctx.measureText(txt).width + 12;
    });
    ly += 14;
  }
  if(ui.bollOn){
    ctx.fillStyle = '#64748b';
    ctx.fillText('BOLL(20,2) 上 ' + (legendBar.bollUp == null ? '--' : fmt(legendBar.bollUp))
      + ' · 中 ' + (legendBar.bollMid == null ? '--' : fmt(legendBar.bollMid))
      + ' · 下 ' + (legendBar.bollDn == null ? '--' : fmt(legendBar.bollDn)), padL + 2, ly);
    ly += 14;
  }
  /* 最新收盘参考线 + 右轴价签 */
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(15,23,42,.22)';
  ctx.beginPath(); ctx.moveTo(padL, yOf(lastBar.c)); ctx.lineTo(W - padR, yOf(lastBar.c)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = '9.5px -apple-system,"Microsoft YaHei",sans-serif';
  var lastLab = fmt(lastBar.c);
  var lastW = ctx.measureText(lastLab).width + 10;
  ctx.fillStyle = lastBar.c >= lastBar.o ? '#e23b2e' : '#0a9d63';
  ctx.fillRect(W - padR + 2, yOf(lastBar.c) - 7.5, lastW, 15);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(lastLab, W - padR + 7, yOf(lastBar.c));

  /* ---- 筹码分布叠加（自研 CYQ：250 日换手衰减模型，仅日K显示） ---- */
  if(st.chips && ui.chipOn && ui.klt === 'day'){
    var ch = st.chips;
    var curP = st.quote ? num(st.quote.f43) : null;
    if(curP === null) curP = lastBar.c;
    var maxChip = 0, ci;
    for(ci = 0; ci < ch.bins; ci++){ if(ch.chips[ci] > maxChip) maxChip = ch.chips[ci]; }
    if(maxChip > 0){
      var maxW = iw * 0.40;
      var binH = Math.max(1, ch.width / (hi - lo) * ih - 0.4);
      var profit = 0;
      for(ci = 0; ci < ch.bins; ci++){
        var priceC = ch.lo + (ci + 0.5) * ch.width;
        if(priceC < curP) profit += ch.chips[ci];
        if(priceC < lo - ch.width || priceC > hi + ch.width) continue;
        var wdt = ch.chips[ci] / maxChip * maxW;
        if(wdt < 1.2) continue;
        var yTop = yOf(priceC + ch.width / 2);
        ctx.fillStyle = priceC < curP ? 'rgba(229,67,45,.30)' : 'rgba(14,159,92,.30)';
        ctx.fillRect(W - padR - wdt, yTop, wdt, binH);
      }
      /* 平均成本线 */
      if(ch.avgCost >= lo && ch.avgCost <= hi){
        var yc = yOf(ch.avgCost);
        ctx.strokeStyle = '#e8a33d'; ctx.setLineDash([5, 3]); ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(padL, yc); ctx.lineTo(W - padR, yc); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '10px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#d9a404';
        ctx.fillText('筹码均本 ' + fmt(ch.avgCost), W - padR - 4, yc - 2);
      }
      /* 统计行（图例区下一行） */
      ctx.font = '10.5px "Microsoft YaHei",sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(120,130,146,.95)';
      ctx.fillText(
        '筹码 · 获利盘 ' + fmt(profit * 100, 1) + '% · 均本 ' + fmt(ch.avgCost) +
        ' · 90%区间 ' + fmt(ch.cost5) + '–' + fmt(ch.cost95) +
        (ch.concentration !== null ? ' · 集中度 ' + fmt(ch.concentration, 1) + '%' : ''),
        padL + 2, ly);
    }
  }

  /* hover */
  if(ui.hover && ui.hover.type === 'kline' && ui.hover.i >= 0 && ui.hover.i < bars.length){
    var hb = bars[ui.hover.i];
    var hx = xOf(ui.hover.i);
    ctx.strokeStyle = '#8a919e'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, ui.hover.y); ctx.lineTo(W - padR, ui.hover.y); ctx.stroke();
    ctx.setLineDash([]);
    var pv = hi - (ui.hover.y - padT) / ih * (hi - lo);
    ctx.fillStyle = '#1a1d23';
    var plab = fmt(pv);
    var tw = ctx.measureText(plab).width + 10;
    ctx.fillRect(W - padR + 3, ui.hover.y - 8, tw, 16);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(plab, W - padR + 8, ui.hover.y);
  }
}

/* ==================== 日K量能 ==================== */
function drawKlineVol(st){
  var e = cardEls;
  if(ui.view !== 'kline') return;
  var cv = e.cvSub;
  var all = klOf(st);
  if(!all || !all.length){ emptyChart(cv, ''); return; }
  var s = setupCanvas(cv); if(!s) return;
  var ctx = s.ctx, W = s.W, H = s.H;
  var padL = 6, padR = 56, padT = 6, padB = 4;
  var iw = W - padL - padR, ih = H - padT - padB;
  var kv = klineView(all, iw);
  if(!kv) return;
  var bars = kv.bars, slot = kv.slot;
  var maxV = 0;
  bars.forEach(function(b){ if(b.v > maxV) maxV = b.v; });
  if(!maxV) return;
  var bw = Math.max(1.2, slot * 0.62);
  bars.forEach(function(b, i){
    var h = Math.max(1, b.v / maxV * ih);
    var x = padL + slot * (i + 0.5);
    ctx.fillStyle = (b.c >= b.o) ? '#e5432d' : '#0e9f5c';
    ctx.globalAlpha = .68;
    ctx.fillRect(x - bw / 2, H - padB - h, bw, h);
    ctx.globalAlpha = 1;
  });
  /* 量能均线 MA5 / MA10 */
  var vols = bars.map(function(b){ return b.v; });
  [[calcMA(vols, 5), 'rgba(240,160,47,.9)'], [calcMA(vols, 10), 'rgba(59,130,246,.85)']].forEach(function(vm){
    ctx.beginPath();
    var started = false;
    bars.forEach(function(b, i){
      var v = vm[0][i];
      if(v === null || v === undefined) return;
      var x = padL + slot * (i + 0.5), y = H - padB - v / maxV * ih;
      if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = vm[1]; ctx.lineWidth = 1; ctx.stroke();
  });
  /* 与主图一致的游标竖线 */
  if(ui.hover && ui.hover.type === 'kline' && ui.hover.i >= 0 && ui.hover.i < bars.length){
    var hx = padL + slot * (ui.hover.i + 0.5);
    ctx.strokeStyle = 'rgba(15,23,42,.22)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, H); ctx.stroke();
    ctx.setLineDash([]);
  }
}

/* ==================== 副图2 绘制：技术指标 ==================== */
/* 统一数据准备：返回 { mode, closes, bars?, xOf(i), hi } */
function sub2Prepare(st, W){
  var padL = 6, padR = 56;
  var iw = W - padL - padR;
  var hi = -1;
  if(ui.hover){
    if(ui.hover.type === 'kline') hi = ui.hover.i;
    else if(ui.hover.type === 'trend' && ui.hover.pt) hi = ui.hover.pt.idx;
  }
  if(ui.view === 'trend'){
    if(!st.trends || !st.trends.points.length) return null;
    var pts = st.trends.points;
    var lastIdx = pts[pts.length - 1].idx;
    return {
      mode:'trend',
      closes: fillTrendSeries(pts).slice(0, lastIdx + 1),
      xOf: function(i){ return padL + i / 240 * iw; },
      hi: hi
    };
  }
  var all = klOf(st);
  if(!all || !all.length) return null;
  var kv = klineView(all, iw);
  if(!kv) return null;
  return {
    mode:'kline',
    bars: kv.bars,
    closes: kv.bars.map(function(b){ return b.c; }),
    xOf: function(i){ return padL + kv.slot * (i + 0.5); },
    hi: hi
  };
}
function drawPolyline(ctx, w, data, yOf, color, lw){
  ctx.beginPath();
  var started = false;
  for(var i = 0; i < data.length; i++){
    var v = data[i];
    if(v === null || v === undefined || isNaN(v)) continue;
    var x = w.xOf(i), y = yOf(v);
    if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke();
}
function sub2Idx(w, len){
  var hi = w.hi;
  return (hi === null || hi === undefined || hi < 0 || hi >= len) ? len - 1 : hi;
}
function sub2Legend(ctx, W, padR, items){
  ctx.font = '9.5px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'top'; ctx.textAlign = 'right';
  var x = W - padR - 6;
  for(var i = items.length - 1; i >= 0; i--){
    ctx.fillStyle = items[i][1];
    ctx.fillText(items[i][0], x, 2);
    x -= ctx.measureText(items[i][0]).width + 10;
  }
}
function sub2VolTxt(v){
  if(v === null || v === undefined || isNaN(v)) return '--';
  return (v < 0 ? '-' : '') + fmtVolShort(Math.abs(v));
}
function drawMACDSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var closes = w.closes;
  var iw = W - padL - padR, ih = H - padT - padB;
  if(closes.length < 35) return;
  var m = calcMACD(closes);
  var lo = 0, hi = 0, i;
  for(i = 0; i < closes.length; i++){
    lo = Math.min(lo, m.dif[i], m.dea[i], m.macd[i]);
    hi = Math.max(hi, m.dif[i], m.dea[i], m.macd[i]);
  }
  var span = Math.max(hi, -lo) * 1.12 || 0.001;
  var midY = padT + ih / 2;
  var yOf = function(v){ return midY - v / span * (ih / 2); };
  ctx.strokeStyle = '#dfe3e9'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(W - padR, midY); ctx.stroke();
  var bw = w.mode === 'trend' ? Math.max(1, iw / 241 - 1) : Math.max(1, iw / closes.length * 0.5);
  for(i = 0; i < closes.length; i++){
    var v = m.macd[i], x = w.xOf(i), y1 = yOf(v);
    ctx.fillStyle = v >= 0 ? 'rgba(226,59,46,.75)' : 'rgba(10,157,99,.75)';
    ctx.fillRect(x - bw / 2, Math.min(y1, midY), bw, Math.max(1, Math.abs(y1 - midY)));
  }
  drawPolyline(ctx, w, m.dif, yOf, '#3b82f6', 1.1);
  drawPolyline(ctx, w, m.dea, yOf, '#f0a02f', 1.1);
  var li = sub2Idx(w, closes.length);
  sub2Legend(ctx, W, padR, [
    ['DIF ' + fmt(m.dif[li], 3), '#3b82f6'],
    ['DEA ' + fmt(m.dea[li], 3), '#f0a02f'],
    ['MACD ' + fmt(m.macd[li], 3), m.macd[li] >= 0 ? '#e23b2e' : '#0a9d63']
  ]);
}
function drawKDJSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var bars = w.bars;
  if(!bars || bars.length < 15) return;
  var ih = H - padT - padB;
  var k = calcKDJ(bars, 9, 3, 3);
  var li = sub2Idx(w, bars.length);
  var lo = 0, hi = 100, i;
  for(i = 0; i < bars.length; i++){
    [k.k[i], k.d[i], k.j[i]].forEach(function(v){
      if(v === null || v === undefined) return;
      if(v < lo) lo = v;
      if(v > hi) hi = v;
    });
  }
  var pad = (hi - lo) * 0.06 || 1;
  lo -= pad; hi += pad;
  var yOf = function(v){ return padT + (hi - v) / (hi - lo) * ih; };
  ctx.setLineDash([3, 3]); ctx.strokeStyle = '#e3e7ee'; ctx.lineWidth = 1;
  [20, 80].forEach(function(lv){
    if(lv < lo || lv > hi) return;
    ctx.beginPath(); ctx.moveTo(padL, yOf(lv)); ctx.lineTo(W - padR, yOf(lv)); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#c3c9d2'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  [80, 20].forEach(function(lv){
    if(lv < lo || lv > hi) return;
    ctx.fillText(String(lv), W - padR + 7, yOf(lv));
  });
  drawPolyline(ctx, w, k.k, yOf, '#f0a02f', 1.1);
  drawPolyline(ctx, w, k.d, yOf, '#3b82f6', 1.1);
  drawPolyline(ctx, w, k.j, yOf, '#a855f7', 1);
  sub2Legend(ctx, W, padR, [
    ['K ' + fmt(k.k[li], 1), '#f0a02f'],
    ['D ' + fmt(k.d[li], 1), '#3b82f6'],
    ['J ' + fmt(k.j[li], 1), '#a855f7']
  ]);
}
function drawRSISub(st, ctx, w, W, H, padL, padR, padT, padB){
  var closes = w.closes;
  var ih = H - padT - padB;
  if(closes.length < 20) return;
  var yOf = function(v){ return padT + (100 - v) / 100 * ih; };
  ctx.setLineDash([3, 3]); ctx.strokeStyle = '#e3e7ee'; ctx.lineWidth = 1;
  [30, 70].forEach(function(lv){
    ctx.beginPath(); ctx.moveTo(padL, yOf(lv)); ctx.lineTo(W - padR, yOf(lv)); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#c3c9d2'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('70', W - padR + 7, yOf(70));
  ctx.fillText('30', W - padR + 7, yOf(30));
  var li = sub2Idx(w, closes.length);
  if(w.mode === 'trend'){
    var r6 = calcRSI(closes, 6);
    drawPolyline(ctx, w, r6, yOf, '#a855f7', 1.3);
    sub2Legend(ctx, W, padR, [['RSI6 ' + fmt(r6[li], 1), '#a855f7']]);
    return;
  }
  var r6k = calcRSI(closes, 6), r14 = calcRSI(closes, 14);
  drawPolyline(ctx, w, r14, yOf, '#3b82f6', 1.3);
  drawPolyline(ctx, w, r6k, yOf, '#a855f7', 1);
  sub2Legend(ctx, W, padR, [
    ['RSI6 ' + fmt(r6k[li], 1), '#a855f7'],
    ['RSI14 ' + fmt(r14[li], 1), '#3b82f6']
  ]);
}
function drawWRSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var bars = w.bars;
  if(!bars || bars.length < 30) return;
  var ih = H - padT - padB;
  var wr14 = calcWR(bars, 14), wr28 = calcWR(bars, 28);
  var yOf = function(v){ return padT + v / 100 * ih; };
  ctx.setLineDash([3, 3]); ctx.strokeStyle = '#e3e7ee'; ctx.lineWidth = 1;
  [20, 80].forEach(function(lv){
    ctx.beginPath(); ctx.moveTo(padL, yOf(lv)); ctx.lineTo(W - padR, yOf(lv)); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#c3c9d2'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('20', W - padR + 7, yOf(20));
  ctx.fillText('80', W - padR + 7, yOf(80));
  drawPolyline(ctx, w, wr14, yOf, '#e23b2e', 1.2);
  drawPolyline(ctx, w, wr28, yOf, '#3b82f6', 1);
  var li = sub2Idx(w, bars.length);
  sub2Legend(ctx, W, padR, [
    ['WR14 ' + fmt(wr14[li], 1), '#e23b2e'],
    ['WR28 ' + fmt(wr28[li], 1), '#3b82f6']
  ]);
}
function drawCCISub(st, ctx, w, W, H, padL, padR, padT, padB){
  var bars = w.bars;
  if(!bars || bars.length < 20) return;
  var ih = H - padT - padB;
  var cci = calcCCI(bars, 14);
  var maxAbs = 100, i;
  for(i = 0; i < cci.length; i++){ if(cci[i] !== null) maxAbs = Math.max(maxAbs, Math.abs(cci[i])); }
  var span = maxAbs * 1.1;
  var midY = padT + ih / 2;
  var yOf = function(v){ return midY - v / span * (ih / 2); };
  ctx.strokeStyle = '#dfe3e9'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(W - padR, midY); ctx.stroke();
  ctx.setLineDash([3, 3]); ctx.strokeStyle = '#e3e7ee';
  [100, -100].forEach(function(lv){
    ctx.beginPath(); ctx.moveTo(padL, yOf(lv)); ctx.lineTo(W - padR, yOf(lv)); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.font = '9px -apple-system,"Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#c3c9d2'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('+100', W - padR + 7, yOf(100));
  ctx.fillText('-100', W - padR + 7, yOf(-100));
  var li = sub2Idx(w, bars.length);
  var last = cci[li];
  var color = last === null ? '#f0a02f' : (last >= 100 ? '#e23b2e' : (last <= -100 ? '#0a9d63' : '#f0a02f'));
  drawPolyline(ctx, w, cci, yOf, color, 1.3);
  sub2Legend(ctx, W, padR, [['CCI14 ' + fmt(last, 1), color]]);
}
function drawBIASSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var closes = w.closes;
  if(closes.length < 30) return;
  var ih = H - padT - padB;
  var b6 = calcBIAS(closes, 6), b12 = calcBIAS(closes, 12), b24 = calcBIAS(closes, 24);
  var maxAbs = 0.5, i;
  [b6, b12, b24].forEach(function(arr){
    for(var j = 0; j < arr.length; j++){ if(arr[j] !== null) maxAbs = Math.max(maxAbs, Math.abs(arr[j])); }
  });
  var span = maxAbs * 1.15;
  var midY = padT + ih / 2;
  var yOf = function(v){ return midY - v / span * (ih / 2); };
  ctx.strokeStyle = '#dfe3e9'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(W - padR, midY); ctx.stroke();
  drawPolyline(ctx, w, b6, yOf, '#f0a02f', 1.1);
  drawPolyline(ctx, w, b12, yOf, '#3b82f6', 1.1);
  drawPolyline(ctx, w, b24, yOf, '#a855f7', 1);
  var li = sub2Idx(w, closes.length);
  sub2Legend(ctx, W, padR, [
    ['BIAS6 ' + fmtSigned(b6[li], 2) + '%', '#f0a02f'],
    ['BIAS12 ' + fmtSigned(b12[li], 2) + '%', '#3b82f6'],
    ['BIAS24 ' + fmtSigned(b24[li], 2) + '%', '#a855f7']
  ]);
}
function drawATRSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var bars = w.bars;
  if(!bars || bars.length < 20) return;
  var ih = H - padT - padB;
  var atr = calcATR(bars, 14);
  var lo = Infinity, hi = -Infinity, i;
  for(i = 0; i < atr.length; i++){
    if(atr[i] === null) continue;
    if(atr[i] < lo) lo = atr[i];
    if(atr[i] > hi) hi = atr[i];
  }
  if(!(hi > lo)) return;
  var pad = (hi - lo) * 0.15;
  lo = Math.max(0, lo - pad); hi += pad;
  var yOf = function(v){ return padT + (hi - v) / (hi - lo) * ih; };
  /* 面积 */
  ctx.beginPath();
  var started = false, firstX = 0, lastX = 0;
  for(i = 0; i < atr.length; i++){
    if(atr[i] === null) continue;
    var x = w.xOf(i), y = yOf(atr[i]);
    if(!started){ ctx.moveTo(x, y); firstX = x; started = true; }
    else ctx.lineTo(x, y);
    lastX = x;
  }
  if(started){
    ctx.lineTo(lastX, H - padB);
    ctx.lineTo(firstX, H - padB);
    ctx.closePath();
    var g = ctx.createLinearGradient(0, padT, 0, H - padB);
    g.addColorStop(0, 'rgba(20,184,166,.22)');
    g.addColorStop(1, 'rgba(20,184,166,.02)');
    ctx.fillStyle = g; ctx.fill();
  }
  drawPolyline(ctx, w, atr, yOf, '#14b8a6', 1.3);
  var li = sub2Idx(w, bars.length);
  var pct = (atr[li] !== null && bars[li].c) ? atr[li] / bars[li].c * 100 : null;
  sub2Legend(ctx, W, padR, [
    ['ATR14 ' + fmt(atr[li], 2), '#14b8a6'],
    ['ATR% ' + fmt(pct, 2) + '%', '#64748b']
  ]);
}
function drawOBVSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var bars = w.bars;
  if(!bars || bars.length < 30) return;
  var ih = H - padT - padB;
  var obv = calcOBV(bars);
  var ma = calcMA(obv, 30);
  var lo = Infinity, hi = -Infinity, i;
  for(i = 0; i < obv.length; i++){
    if(obv[i] < lo) lo = obv[i];
    if(obv[i] > hi) hi = obv[i];
    if(ma[i] !== null){
      if(ma[i] < lo) lo = ma[i];
      if(ma[i] > hi) hi = ma[i];
    }
  }
  if(!(hi > lo)) return;
  var pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;
  var yOf = function(v){ return padT + (hi - v) / (hi - lo) * ih; };
  drawPolyline(ctx, w, obv, yOf, '#3b82f6', 1.3);
  drawPolyline(ctx, w, ma, yOf, '#f0a02f', 1);
  var li = sub2Idx(w, bars.length);
  sub2Legend(ctx, W, padR, [
    ['OBV ' + sub2VolTxt(obv[li]), '#3b82f6'],
    ['MA30 ' + sub2VolTxt(ma[li]), '#f0a02f']
  ]);
}
function drawFlowSub(st, ctx, w, W, H, padL, padR, padT, padB){
  var emSer = st.fflowSeries;
  var local = !(emSer && emSer.length >= 2);
  var ser = local ? localFlowSeries(st) : emSer;
  var ih = H - padT - padB;
  if(!ser || ser.length < 2){
    ctx.fillStyle = '#a3adbb';
    ctx.font = '11px -apple-system,"Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('资金流数据加载中…', W / 2, padT + ih / 2);
    return;
  }
  var maxAbs = 0;
  ser.forEach(function(p){ if(p.main !== null) maxAbs = Math.max(maxAbs, Math.abs(p.main)); });
  if(maxAbs < 1) return;
  maxAbs *= 1.15;
  var midY = padT + ih / 2;
  var yOf = function(v){ return midY - v / maxAbs * (ih / 2); };
  ctx.strokeStyle = '#dfe3e9'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, midY); ctx.lineTo(W - padR, midY); ctx.stroke();
  var POS = 'rgba(226,59,46,.38)', NEG = 'rgba(10,157,99,.38)';
  function quad(x1, y1, x2, y2, color){
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.lineTo(x2, midY); ctx.lineTo(x1, midY); ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
  }
  var prev = null;
  ser.forEach(function(p){
    if(p.main === null) return;
    var x = w.xOf(p.idx), y = yOf(p.main);
    if(prev){
      var za = prev.y - midY, zb = y - midY;
      if(za * zb < 0){
        var t = za / (za - zb);
        var mx = prev.x + (x - prev.x) * t;
        quad(prev.x, prev.y, mx, midY, za < 0 ? NEG : POS);
        quad(mx, midY, x, y, zb < 0 ? NEG : POS);
      } else {
        quad(prev.x, prev.y, x, y, za < 0 ? NEG : POS);
      }
    }
    prev = { x:x, y:y };
  });
  ctx.beginPath();
  var started = false;
  ser.forEach(function(p){
    if(p.main === null) return;
    var x = w.xOf(p.idx), y = yOf(p.main);
    if(!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  });
  var lastMain = ser[ser.length - 1].main;
  ctx.strokeStyle = lastMain >= 0 ? '#e23b2e' : '#0a9d63'; ctx.lineWidth = 1.2; ctx.stroke();
  sub2Legend(ctx, W, padR, [
    [(local ? '逐笔累计 ' : '主力净流入 ') + (lastMain > 0 ? '+' : '') + fmtMoney(lastMain) + '元', lastMain >= 0 ? '#e23b2e' : '#0a9d63']
  ]);
}
function drawIndicator(st, cv, key, headText){
  if(!cv || !key) return;
  var W = cv.clientWidth, H = cv.clientHeight;
  if(!W || !H) return;
  var w = sub2Prepare(st, W);
  if(!w){ emptyChart(cv, ''); return; }
  var s = setupCanvas(cv);
  if(!s) return;
  var padL = 6, padR = 56, padT = 14, padB = 4;
  if(key === 'flow' && ui.view === 'trend') drawFlowSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'kdj') drawKDJSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'rsi') drawRSISub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'wr') drawWRSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'cci') drawCCISub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'bias') drawBIASSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'atr') drawATRSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else if(key === 'obv') drawOBVSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  else drawMACDSub(st, s.ctx, w, s.W, s.H, padL, padR, padT, padB);
  if(headText){
    s.ctx.font = '8.5px -apple-system,"Microsoft YaHei",sans-serif';
    s.ctx.fillStyle = '#8e9aab';
    s.ctx.textAlign = 'left'; s.ctx.textBaseline = 'top';
    s.ctx.fillText(headText, padL + 2, 2);
  }
  /* 副图十字光标：与主图共用 hover 索引 */
  if(w.hi >= 0 && w.hi < w.closes.length){
    var hx = w.xOf(w.hi);
    s.ctx.strokeStyle = 'rgba(15,23,42,.24)';
    s.ctx.setLineDash([3, 3]);
    s.ctx.lineWidth = 1;
    s.ctx.beginPath();
    s.ctx.moveTo(hx, padT);
    s.ctx.lineTo(hx, s.H - padB);
    s.ctx.stroke();
    s.ctx.setLineDash([]);
  }
}
function drawSub2(st){
  drawIndicator(st, cardEls && cardEls.cvSub2, ui.sub2, '');
}
function drawSub3(st){
  if(!ui.sub3 || ui.view !== 'kline') return;
  drawIndicator(st, cardEls && cardEls.cvSub3, ui.sub3, '副图二 · ' + (SUB2_LABELS[ui.sub3] || ''));
}

/* ==================== hover 处理 ==================== */
function onHoverMove(st, x){
  var e = cardEls;
  var cv = e.cvMain;
  var padL = 6, padR = 56;
  var iw = cv.clientWidth - padL - padR;
  var tip = e.tip;
  var code = st.cfg.code;
  if(ui.view === 'trend'){
    if(!st.trends || !st.trends.points.length) return;
    var ratio = (x - padL) / iw;
    var idx = Math.round(ratio * 240);
    /* 找最近点 */
    var best = null, bd = Infinity;
    for(var i = 0; i < st.trends.points.length; i++){
      var d = Math.abs(st.trends.points[i].idx - idx);
      if(d < bd){ bd = d; best = st.trends.points[i]; }
    }
    if(!best || bd > 6){ if(ui.hover){ ui.hover = null; tip.classList.remove('show'); markDirty('charts:' + code); } return; }
    ui.hover = { type:'trend', pt:best };
    var pre = st.trends.preClose;
    var pct = (best.price - pre) / pre * 100;
    var cc = clsOf(best.price, pre);
    var dev = best.avg ? (best.price - best.avg) / best.avg * 100 : null;
    tip.innerHTML = '<span class="t">' + best.t + '</span>' +
      '<b class="' + cc + '">' + fmt(best.price) + ' ' + fmtPct(pct) + '</b>' +
      '<span class="t">均价</span><b>' + fmt(best.avg) + '</b>' +
      '<span class="t">偏离</span><b class="' + clsOf(dev, 0) + '">' + fmtSigned(dev, 2) + '%</b>' +
      '<span class="t">量</span><b>' + (best.vol === null ? '--' : best.vol) + '手</b>';
    tip.classList.add('show');
    markDirty('charts:' + code);
  } else {
    if(kdrag) return;   /* 拖动平移中不更新十字线 */
    var allK = klOf(st);
    if(!allK || !allK.length) return;
    var padT = klinePadT(), padB = 15;
    var ih = cv.clientHeight - padT - padB;
    var kv = klineView(allK, iw);
    if(!kv) return;
    var bars = kv.bars, slot = kv.slot;
    var bi = Math.floor((x - padL) / slot);
    if(bi < 0 || bi >= bars.length){ if(ui.hover){ ui.hover = null; tip.classList.remove('show'); markDirty('charts:' + code); } return; }
    var y = ui.hover && ui.hover.type === 'kline' ? ui.hover.y : padT + ih / 2;
    ui.hover = { type:'kline', i:bi, y:y };
    var b = bars[bi];
    var prev = bi > 0 ? bars[bi - 1].c
      : ((b.pct !== null && b.pct > -100) ? b.c / (1 + b.pct / 100) : null);
    var tt = /^m\d+$/.test(ui.klt) ? b.d.slice(5) : b.d;
    tip.innerHTML = '<span class="t">' + tt + '</span>' +
      '<b>开</b><b class="' + clsOf(b.o, prev) + '">' + fmt(b.o) + '</b>' +
      '<b>高</b><b class="' + clsOf(b.h, prev) + '">' + fmt(b.h) + '</b>' +
      '<b>低</b><b class="' + clsOf(b.l, prev) + '">' + fmt(b.l) + '</b>' +
      '<b>收</b><b class="' + clsOf(b.c, prev) + '">' + fmt(b.c) + '</b>' +
      '<b class="' + clsOf(b.pct, 0) + '">' + fmtPct(b.pct) + '</b>' +
      '<span class="t">量</span><b>' + fmtVol(b.v) + '</b>' +
      '<span class="t">额</span><b>' + fmtMoney(b.amt) + '</b>' +
      '<span class="t">换</span><b>' + fmt(b.turn) + '%</b>';
    tip.classList.add('show');
    markDirty('charts:' + code);
  }
}
/* K线 hover 需要鼠标 y 更新，单独再监听 */
function bindKlineHoverY(st){
  var box = cardEls.chartMain;
  box.addEventListener('mousemove', function(ev){
    if(ui.view !== 'kline' || !ui.hover || ui.hover.type !== 'kline') return;
    var rect = box.getBoundingClientRect();
    var ny = Math.min(Math.max(ev.clientY - rect.top, klinePadT()), rect.height - 15);
    if(Math.abs(ny - ui.hover.y) > 0.5){
      ui.hover.y = ny;
      markDirty('charts:' + activeCode);
    }
  });
}

/* ==================== 绘制入口（签名去重，无变化不重绘） ==================== */
function chartSig(st){
  var pts = st.trends && st.trends.points;
  var lastP = pts && pts.length ? pts[pts.length - 1] : null;
  var kl = klOf(st);
  var lastK = kl && kl.length ? kl[kl.length - 1] : null;
  var fs = st.fflowSeries;
  var lastF = fs && fs.length ? fs[fs.length - 1].main : null;
  var lf = st.liveFlow;
  var lfSig = lf ? (lf.maxSeq + ',' + (lf.min ? Object.keys(lf.min).length : 0)) : 'x';
  var hold = holdingOf(st.cfg.code);
  var hSig = hold ? (hold.cost + ',' + hold.qty) : 'x';
  var hov = ui.hover ? (ui.hover.type + '|' + (ui.hover.pt ? ui.hover.pt.idx : (ui.hover.i + '_' + ui.hover.y))) : '';
  return [
    ui.view, ui.sub2, ui.sub3 || '', ui.klt, hSig,
    (ui.kbars || 0) + ',' + (ui.koff || 0) + ',' + (ui.maOn ? 'm1' : 'm0') + ',' + (ui.bollOn ? 'b1' : 'b0'),
    ui.chipOn ? 'c1' : 'c0',
    st.chips ? st.chips.avgCost.toFixed(3) : 'x',
    st.quote ? (st.quote.f43 + ',' + st.quote.f44 + ',' + st.quote.f45 + ',' + st.quote.f60) : '',
    lastP ? (lastP.idx + ',' + lastP.price + ',' + lastP.vol) : '',
    pts ? pts.length : 0,
    lastK ? (lastK.d + ',' + lastK.c) : '',
    fs ? (fs.length + ',' + lastF) : '',
    lfSig,
    ui.view === 'chips' ? ('C|' + (st.chipSeries ? st.chipSeries.days.length : 0) + '|' + CHIP_MODE + '|' + chipSel + '|' + (st.quote ? num(st.quote.f43) : 0)) : '',
    ui.view === 'heat' ? ('H|' + HEAT.code + '|' + (HEAT.ser ? HEAT.ser.d.length : 0) + '|' + HEAT.win + '|' + HEAT.seq + '|' + (st.quote ? num(st.quote.f48) : 0) + '|' + heatHov) : '',
    hov
  ].join('|');
}
function drawStock(st){
  var sig = chartSig(st);
  if(sig === st.chartSig) return;
  st.chartSig = sig;
  if(ui.view === 'trend'){ drawTrendMain(st); drawTrendVol(st); drawSub2(st); }
  else if(ui.view === 'heat'){ drawHeat(st); }
  else if(ui.view === 'chips'){ drawChips(st); }
  else { drawKlineMain(st); drawKlineVol(st); drawSub2(st); drawSub3(st); }
}
