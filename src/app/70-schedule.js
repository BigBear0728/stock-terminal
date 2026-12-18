/* ==================== 顶栏状态 ==================== */
function updateStatusBar(){
  var phase = state.tradePhase;
  var dot = $('#statusDot');
  var txt = $('#marketStatusText');
  /* 超过 6 秒没有成功行情才判定"重连中"：1 秒轮询下不会因一两次抖动就报警 */
  var stale = state.lastOkAt > 0 && (Date.now() - state.lastOkAt > 6000);
  if(stale){
    setText(txt, '行情重连中…');
    setCls(dot, 'status-dot err');
  } else {
    setText(txt, phaseText(phase));
    setCls(dot, 'status-dot' + (phase === 'trading' || phase === 'auction' ? ' on' : ''));
  }
  if(state.lastTick){
    var d = new Date(state.lastTick);
    setText($('#lastUpdate'), '更新 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()));
  }
  /* 窗口标题由 rollTitle() 轮播驱动（见"标签标题轮播"区），此处不再处理 */
}

/* ==================== 渲染调度（rAF 合并，唯一重排入口） ==================== */
var dirty = {}, rafId = null;
function markDirty(key){
  dirty[key] = 1;
  if(rafId === null) rafId = window.requestAnimationFrame(flushRender);
}
function flushRender(){
  rafId = null;
  var keys = Object.keys(dirty);
  dirty = {};
  if(document.hidden) return;
  for(var i = 0; i < keys.length; i++){
    var p = keys[i].split(':'), kind = p[0], code = p[1];
    /* 大盘视图打开时，个股工作区不可见：只维护顶栏，省掉隐藏画布的重绘 */
    if(MK.open && kind !== 'status' && kind !== 'index') continue;
    var st = code ? state.stocks[code] : null;
    var isActive = !code || code === activeCode;   /* 单票工作区：只渲染当前股票 */
    if(kind === 'side') updateSideList();
    else if(kind === 'header' && st && isActive) updateHeader(st);
    else if(kind === 'bids' && st && isActive) updateBids(st);
    else if(kind === 'ind' && st && isActive) updateIndicators(st);
    else if(kind === 'details' && st && isActive) updateDetails(st);
    else if(kind === 'alerts' && st && isActive) updateAlertPane(st);
    else if(kind === 'charts' && st && isActive) drawStock(st);
    else if(kind === 'index') updateIndexBar();
    else if(kind === 'status') updateStatusBar();
    else if(kind === 'acct') updateAccountPanel();
  }
}

/* ==================== 调度 ==================== */
var busy = {}, busyAt = {};
var BUSY_STALE_MS = 15000;   /* 单轮任务超 15 秒未结束视为卡死（后台被中止的请求可能永不回调） */
function guarded(name, fn){
  return function(){
    if(document.hidden) return;
    if(busy[name] && Date.now() - (busyAt[name] || 0) < BUSY_STALE_MS) return;   /* 忙且未超时→跳过；已超时→强放行 */
    busy[name] = true;
    busyAt[name] = Date.now();
    Promise.resolve().then(fn).catch(function(){}).then(function(){ busy[name] = false; busyAt[name] = 0; });
  };
}
/* 清空全部繁忙标志（后台恢复/看门狗用），避免挂起请求永久卡住刷新链 */
function resetBusy(){ busy = {}; busyAt = {}; }
/* ==================== 实时价注入（技术指标秒级微动） ====================
   把最新成交价写入"正在形成的"数据点，让 MACD/RSI/均线/BOLL 随每秒行情微动，
   而不是等分时（10 秒）或 K 线（分钟级）刷新才动一次。
   仅覆盖"日期=今天"的进行中 bar（日/周/月K 的当前 bar 日期均为最新交易日），
   历史数据绝不被改写。 */
function applyLiveTick(){
  var act = activeSt();
  var q = act && act.quote;
  if(!q) return false;
  var px = num(q.f43), hi = num(q.f44), lo = num(q.f45);
  if(px === null) return false;
  var today = todayStr(), changed = false;
  /* 1) 分时序列最后一点 = 实时价（分时 MACD/RSI/偏离均价 随秒微动） */
  var pts = act.trends && act.trends.points;
  if(pts && pts.length){
    var lp = pts[pts.length - 1];
    if(lp.price !== px){ lp.price = px; changed = true; }
  }
  /* 2) 当前周期 K 线 bar = 实时状态（高/低取全天极值，只增不减）
     周K 末条日期标注为"本周最后一个交易日"（可能是本周五），因此只要 ≥ 本周一就认为是进行中的周 */
  ['day','week','month'].forEach(function(klt){
    var arr = act.kCache && act.kCache[klt];
    if(!arr || !arr.length) return;
    var kb = arr[arr.length - 1];
    if(klt === 'week'){
      var mon = new Date(); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));   /* 本周一 00:00 */
      var monStr = mon.getFullYear() + '-' + String(mon.getMonth()+1).padStart(2,'0') + '-' + String(mon.getDate()).padStart(2,'0');
      if(!kb.d || kb.d < monStr) return;
    } else if(kb.d !== today) return;
    var barChanged = false;
    if(kb.c !== px){ kb.c = px; barChanged = true; }
    if(hi !== null && hi > kb.h){ kb.h = hi; barChanged = true; }
    if(lo !== null && lo < kb.l){ kb.l = lo; barChanged = true; }
    if(barChanged){
      patchLastIndicators(arr);
      changed = true;
    }
  });
  return changed;
}
var lastFastAt = 0;
var tickFast = guarded('fast', function(){
  state.tradePhase = tradePhase();
  if(watchCfg.lowFreq){                       /* 低频模式：前台 1 分钟，隐藏 5 分钟 */
    var gap = document.hidden ? 300000 : 60000;
    if(Date.now() - lastFastAt < gap) return;
  }
  lastFastAt = Date.now();
  return fetchTencentAll().then(function(res){
    var quoteOk = false;
    if(res){
      watchlist.forEach(function(cfg){
        var q = res.stocks[cfg.code];
        if(q){
          var st = state.stocks[cfg.code];
          st.quote = q;
          if(q._bid) st.bid = q._bid;   /* 五档与行情同源，一次到位 */
          captureAuction(st);           /* 09:15-09:30 落盘竞价快照 */
          quoteOk = true;
        }
      });
      /* 持仓但在自选股之外的标的：单独存，供账户总览算市值 */
      extraQuoteCodes().forEach(function(code){
        if(res.stocks[code]) state.extraQuotes[code] = res.stocks[code];
      });
      INDEXES.forEach(function(ix){
        if(res.indexes[ix.secid]) state.indexes[ix.secid].data = res.indexes[ix.secid];
      });
      if(quoteOk) state.srcMode = 'tx';
    }
    if(quoteOk){
      state.failure = 0;
      state.lastOkAt = Date.now();
      state.lastTick = Date.now();
      return;
    }
    /* 主源异常 → 东财兜底（低频路径，正常情况下零请求） */
    return eastFallback().then(function(emOk){
      if(emOk){
        state.failure = 0;
        state.lastOkAt = Date.now();
        state.lastTick = Date.now();
        state.srcMode = 'em';
      } else {
        state.failure++;
      }
    });
  }).then(function(){
    markDirty('side');   /* 自选股列表（全部股票） */
    /* 关键位 / 资金 / 热度 / 涨跌停 / 放量 提醒检测（全部自选股） */
    watchlist.forEach(function(cfg){
      var s0 = state.stocks[cfg.code];
      if(s0){ checkKeyLevels(s0); checkLimitAlert(s0); checkVolAlert(s0); }
    });
    var st = activeSt();
    ensureAuctionBackfill(st);   /* 当日无竞价快照时用逐笔回填一次 */
    ensureMargin(st);            /* 两融 T-1 数据：每标每天取一次 */
    checkFundFlip(st);
    checkHeatCross(st);
    if(watchPanelOpen) renderWatchLevels();
    /* ★ 实时价注入：分时末点 + 进行中K线bar 跟随现价 → 技术指标每秒微动 */
    var ticked = applyLiveTick();
    markDirty('header:' + st.cfg.code);
    markDirty('bids:' + st.cfg.code);
    markDirty('ind:' + st.cfg.code);
    /* 分时图依赖 quote 的全天极值标注，行情到达后同步重绘；K线视图在注入变化时同样重绘 */
    if(st.trends && ui.view === 'trend') markDirty('charts:' + st.cfg.code);
    else if(ticked && ui.view === 'kline') markDirty('charts:' + st.cfg.code);
    else if(ui.view === 'heat') markDirty('charts:' + st.cfg.code);
    markDirty('index');
    markDirty('status');
    markDirty('acct');   /* 账户总览：持仓市值 / 浮盈 / 距目标 */
  });
});
/* 东财兜底：腾讯源异常时启用（轻度错峰，避免并发峰值） */
function eastFallback(){
  var jobs = [], ok = false;
  watchlist.forEach(function(cfg, i){
    jobs.push(new Promise(function(res){
      setTimeout(function(){
        fetchQuote(cfg.secid).then(function(d){
          state.stocks[cfg.code].quote = d;
          ok = true;
          res();
        }).catch(function(){ res(); });
      }, i * 80);
    }));
  });
  INDEXES.forEach(function(ix, i){
    jobs.push(new Promise(function(res){
      setTimeout(function(){
        fetchIndex(ix.secid).then(function(d){
          state.indexes[ix.secid].data = d;
          res();
        }).catch(function(){ res(); });
      }, 300 + i * 150);
    }));
  });
  return Promise.all(jobs).then(function(){ return ok; });
}
var tickTrends = guarded('trends', function(){
  var st = activeSt(), cfg = st.cfg;
  /* 主源：腾讯分时；失败 → 东财 trends2 兜底 */
  return fetchTX('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + cfg.tx + '&_var=__VAR__').then(function(tx){
    var pts = tx ? parseTencentTrends(tx, cfg.tx) : null;
    if(pts){
      var pre = st.quote ? num(st.quote.f60) : null;
      st.trends = { preClose: pre, points: pts };
      markDirty('charts:' + cfg.code);
      markDirty('side');
      updateSignalPanel(st);
      return true;
    }
    return fetchTrends(cfg.secid).then(function(d){
      st.trends = parseTrends(d);
      markDirty('charts:' + cfg.code);
      markDirty('side');
      updateSignalPanel(st);
      return true;
    }).catch(function(){ return false; });
  }).then(function(okT){
    if(!okT) setTimeout(tickTrends, 2500);   /* 双源都失败才补拉 */
    return okT;
  });
});
var tickDetails = guarded('details', function(){
  var st = activeSt();
  /* 主源：腾讯逐笔明细（2-3 秒轮询，稳定）；同时驱动实时资金流引擎 */
  return fetchTxMingxi(st.cfg.tx, 100).then(function(rows){
    var det = parseTxMingxi(rows);
    if(!det.length) throw new Error('empty mingxi');
    var added = feedLiveFlow(st, det);        /* 实时资金流累计（含首吞） */
    checkBigOrdersTx(st, det, added);         /* 大单提醒（增量笔） */
    checkLiveMainFlow(st);                    /* 实时主力异动（3 秒级） */
    st.details = det.slice(0, 60);
    st.detailSrc = 'tx';
    markDirty('details:' + st.cfg.code);
    markDirty('ind:' + st.cfg.code);          /* 资金组实时刷新（每 3 秒都在动） */
    if(ui.view === 'trend' && ui.sub2 === 'flow') markDirty('charts:' + st.cfg.code);
  }).catch(function(){
    /* 腾讯明细异常 → 东财兜底（保持旧路径与旧提醒逻辑） */
    return fetchDetails(st.cfg.secid).then(function(d){
      var parsed = parseDetails(d);
      if(st.detailSrc === 'tx') st.detailInit = false;   /* 腾讯↔东财切换：重置去重表，避免重复提醒 */
      checkBigOrders(st, parsed);
      st.details = parsed;
      st.detailSrc = 'em';
      markDirty('details:' + st.cfg.code);
    }).catch(function(){
      setTimeout(tickDetails, 2500);
    });
  });
});
var tickKline = guarded('kline', function(){
  var st = activeSt();
  var klt = ui.klt;
  return fetchKlineAny(st, klt).then(function(arr){
    if(arr && arr.length){
      if(!st.kCache) st.kCache = {};
      st.kCache[klt] = arr;
      if(klt === 'day'){
        st.chips = calcChipDistribution(arr, 64);   /* 筹码依赖日K，随日K更新 */
        markDirty('ind:' + st.cfg.code);            /* 近端涨幅依赖日K */
      }
      if(ui.view === 'kline') markDirty('charts:' + st.cfg.code);
      return true;
    }
    setTimeout(tickKline, 4000);
    return false;
  });
});
/* 日K低频刷新（浏览其他周期时后台更新筹码/统计） */
var tickKDay = guarded('kday', function(){
  if(ui.klt === 'day') return Promise.resolve(true);
  var st = activeSt();
  return fetchKlineAny(st, 'day').then(function(arr){
    if(arr && arr.length){
      if(!st.kCache) st.kCache = {};
      st.kCache.day = arr;
      st.chips = calcChipDistribution(arr, 64);
      markDirty('ind:' + st.cfg.code);
    }
    return true;
  }).catch(function(){ return false; });
});
var tickFFlow = guarded('fflow', function(){
  var st = activeSt();
  return fetchFFlow(st.cfg.secid).then(function(d){
    st.fflow = parseFFlow(d);
    st.fflowSeries = parseFFlowSeries(d);
    st.fflowFail = 0;
    liveFlowSetBase(st, st.fflow);       /* ★ 实时资金流挂上东财全天基线（3 秒级增量叠加其上） */
    if(!liveFlowView(st)) checkMainFlow(st);   /* 实时引擎不可用时才走旧检测（避免重复提醒） */
    markDirty('ind:' + st.cfg.code);
    if(ui.view === 'trend' && ui.sub2 === 'flow') markDirty('charts:' + st.cfg.code);
  }).catch(function(){
    st.fflowFail = (st.fflowFail || 0) + 1;
    /* 东财资金流不可用时逐步退避，避免持续刷错误请求 */
    setTimeout(tickFFlow, Math.min(60000, 4000 * st.fflowFail));
  });
});
/* 财务/基本面数据（低频，5 分钟一次） */
var tickFund = guarded('fund', function(){
  var st = activeSt();
  return fetchFund(st.cfg.secid).then(function(d){
    st.fund = parseFund(d);
    markDirty('ind:' + st.cfg.code);
  }).catch(function(){
    setTimeout(tickFund, 8000);
  });
});

/* 侧栏信号日线：低频（30 分钟一轮）拉取各自选股日K，供信号引擎计算 */
var sigKlAt = 0, sigKlBusy = false;
var SIG_KL_CYCLE = 30 * 60 * 1000;
function tickSignalKlines(force){
  var now = Date.now();
  if(sigKlBusy) return;
  if(!force && now - sigKlAt < SIG_KL_CYCLE) return;
  sigKlAt = now; sigKlBusy = true;
  var todo = [];
  watchlist.forEach(function(cfg){
    var st = state.stocks[cfg.code];
    if(!st) return;
    if(st.kCache && st.kCache.day && st.kCache.day.length) return;   /* 已有日线 */
    todo.push(cfg);
  });
  if(!todo.length){ sigKlBusy = false; return; }
  var i = 0;
  (function step(){
    if(i >= todo.length){ sigKlBusy = false; return; }
    var cfg = todo[i++], st = state.stocks[cfg.code];
    if(!st){ setTimeout(step, 60); return; }
    fetchKlineAny(st, 'day').then(function(arr){
      if(arr && arr.length){
        if(!st.kCache) st.kCache = {};
        st.kCache.day = arr;
        st.sigStamp = null;
        markDirty('side:' + cfg.code);
      }
    }).catch(function(){}).then(function(){ setTimeout(step, 100); });
  })();
}

/* 主时钟：固定 1 秒刷新（腾讯主源单请求，压力极小） */
var clockTimer = null;
function startClock(){
  if(clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(function(){
    state.tradePhase = tradePhase();
    tickFast();
    mkTick();              /* 大盘视图实时刷新（仅在大盘视图打开时工作） */
    tickSignalKlines();
    markDirty('status');   /* 状态栏（重连判定/更新时间）保持每秒新鲜 */
    rollTitle();           /* 标签标题轮播（段内数字实时刷新 + 2 秒换段） */
  }, REFRESH_MS);
}

/* ==================== 标签标题轮播（实时 + 后台持续） ====================
   浏览器标签宽度有限，两只票信息一行放不下 → 每 2 秒轮换一只票（完整可读），
   显示期间数字随行情实时刷新；切到其他页面后由 Worker 心跳（不受后台节流）
   继续轮播标题，保证"瞟一眼标签"看到的永远是最新价。 */
var TITLE_SWAP_MS = 2000;
var titleIdx = -1, lastTitleSwap = 0;
function titleSegments(){
  return watchlist.slice(0, 8).map(function(cfg){
    var st = state.stocks[cfg.code];
    if(!st || !st.quote) return { txt: '⚪' + cfg.name + ' --', dir: 0 };
    var px = num(st.quote.f43), pct = num(st.quote.f170);
    var arrow = pct === null ? '' : (pct > 0 ? '↑' : (pct < 0 ? '↓' : '·'));
    /* 标题文字无法着色 → 用彩色圆点做色标：涨红 ● 跌绿 ●（A 股惯例） */
    var dot = pct === null ? '⚪' : (pct > 0 ? '🔴' : (pct < 0 ? '🟢' : '⚪'));
    return {
      txt: dot + cfg.name + ' ' + fmt(px) + ' ' + (pct === null ? '' : arrow + Math.abs(pct).toFixed(2) + '%'),
      dir: (pct === null ? 0 : pct)
    };
  });
}
/* 动态 favicon：标签图标底色随当前轮播票的涨跌变红/绿（涨红跌绿，只在方向变化时重绘） */
var favDir = null, favCanvas = null, favCtx = null;
function paintFavicon(pct){
  var dir = pct > 0 ? 1 : (pct < 0 ? -1 : 0);
  if(dir === favDir) return;
  favDir = dir;
  if(!favCanvas){
    favCanvas = document.createElement('canvas');
    favCanvas.width = favCanvas.height = 32;
    favCtx = favCanvas.getContext('2d');
  }
  var c = favCtx, W = 32, R = 7;
  c.clearRect(0, 0, W, W);
  c.fillStyle = (dir > 0 ? '#e5432d' : (dir < 0 ? '#0e9f5c' : '#8a93a0'));
  c.beginPath();
  c.moveTo(R, 0); c.lineTo(W - R, 0); c.quadraticCurveTo(W, 0, W, R);
  c.lineTo(W, W - R); c.quadraticCurveTo(W, W, W - R, W);
  c.lineTo(R, W); c.quadraticCurveTo(0, W, 0, W - R);
  c.lineTo(0, R); c.quadraticCurveTo(0, 0, R, 0);
  c.closePath(); c.fill();
  c.fillStyle = '#fff';
  c.font = 'bold 22px -apple-system,"Segoe UI",sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(dir > 0 ? '↑' : (dir < 0 ? '↓' : '–'), 16, 17);
  var link = document.getElementById('favicon');
  if(link) link.href = favCanvas.toDataURL('image/png');
}
function rollTitle(){
  var segs = titleSegments();
  if(!segs.length) return;
  var now = Date.now();
  if(titleIdx < 0){ titleIdx = 0; lastTitleSwap = now; }
  else if(now - lastTitleSwap >= TITLE_SWAP_MS - 200){
    titleIdx = (titleIdx + 1) % segs.length;
    lastTitleSwap = now;
  }
  var seg = segs[titleIdx % segs.length];
  if(document.title !== seg.txt) document.title = seg.txt;
  paintFavicon(seg.dir);
}

/* ---- 后台心跳：Worker 每 1 秒唤醒 → 标题每 2 秒轮播；行情请求节流到 3 秒一次 ---- */
var hbBusy = false, hbLastFetch = 0;
function hbTick(){
  var ph = tradePhase();
  if(ph !== 'trading' && ph !== 'auction'){
    rollTitle();   /* 非交易时段：数据不再变化，只轮播标题 */
    return;
  }
  var nowHb = Date.now();
  var hbGap = watchCfg.lowFreq ? 300000 : 2800;
  if(hbBusy || nowHb - hbLastFetch < hbGap){
    rollTitle();   /* 未到取数节拍：只换标题，不重复请求 */
    return;
  }
  hbLastFetch = nowHb;
  hbBusy = true;
  fetchTencentAll().then(function(res){
    if(res){
      watchlist.forEach(function(cfg){
        var q = res.stocks[cfg.code];
        if(q){
          var st0 = state.stocks[cfg.code];
          if(st0){
            st0.quote = q;
            if(q._bid) st0.bid = q._bid;
          }
        }
      });
      INDEXES.forEach(function(ix){
        if(res.indexes[ix.secid]) state.indexes[ix.secid].data = res.indexes[ix.secid];
      });
      state.failure = 0;
      state.lastOkAt = Date.now();
      state.lastTick = Date.now();
      /* 标记脏数据：切回前台时 rAF 一次性渲染出最新画面 */
      markDirty('side'); markDirty('index'); markDirty('status');
      var st = activeSt();
      markDirty('header:' + st.cfg.code);
      markDirty('bids:' + st.cfg.code);
      markDirty('ind:' + st.cfg.code);
    }
  }).catch(function(){}).then(function(){
    hbBusy = false;
    rollTitle();   /* 用最新数据轮播标题 */
  });
}
(function startHeartbeat(){
  try{
    var src = 'setInterval(function(){ postMessage(1); }, 1000);';
    var w = new Worker(URL.createObjectURL(new Blob([src], { type:'application/javascript' })));
    w.onmessage = function(){ if(document.hidden) hbTick(); };   /* 前台交给主时钟 */
  }catch(e){
    /* 降级兜底：主线程定时器（隐藏前 5 分钟内仍有效） */
    setInterval(function(){ if(document.hidden) hbTick(); }, 1000);
  }
})();
/* 低频任务：明细/分时/资金/财务（腾讯主源 + 东财兜底，失败自带快速补拉） */
setInterval(function(){ tickTrends(); }, 10000);
setInterval(function(){ tickDetails(); }, 3000);      /* 腾讯逐笔明细：3 秒（驱动实时资金流） */
setInterval(function(){ tickKline(); }, 60000);      /* 当前周期K线（分钟级需保持新鲜） */
setInterval(function(){ tickKDay(); }, 60000);       /* 日K后台刷新（今日bar/筹码/统计） */
setInterval(function(){ ensureSideSignalData(); }, 4000);  /* 侧栏各股多周期信号数据（轮转加载） */
setInterval(function(){ tickFFlow(); }, 10000);      /* 东财全天基线（实时合成的锚点） */
setInterval(function(){ tickFund(); }, 300000);
setInterval(function(){ if(!document.hidden) ensureHeat(activeSt()); }, 600000);  /* 热度：跨日自动重算 */
setInterval(function(){ if(!document.hidden) prefetchHeat(); }, 15000);          /* 热度：后台逐只预热 */
setInterval(function(){ if(!document.hidden && ui.pane === 'news') tickNews(); }, 60000);

/* 页面从后台恢复：主动"重启"刷新链（不依赖被浏览器节流过的定时器自然恢复） */
document.addEventListener('visibilitychange', function(){
  if(document.hidden) return;
  state.tradePhase = tradePhase();
  /* 1) 清空繁忙标志：后台期间被中止的请求可能永不回调，导致恢复后一直"忙"而跳过刷新 */
  resetBusy();
  /* 2) 重置挂起的渲染帧，立即把已有脏标记画出来 */
  if(rafId !== null){ try{ cancelAnimationFrame(rafId); }catch(e){} rafId = null; }
  flushRender();
  /* 3) 全量补刷：核心行情立即 + 800ms 双发兜底（首轮可能赶上后台期间的连接被回收） */
  tickFast(); tickTrends(); tickDetails();
  setTimeout(function(){ tickFast(); tickFFlow(); tickFund(); }, 800);
  rollTitle();   /* 标题立即用最新数据刷新 */
});

/* 看门狗：前台状态下刷新链停摆超 15 秒 → 强制重启时钟并补刷（兜底一切异常场景：长时间后台、睡眠唤醒、标签冻结） */
setInterval(function(){
  if(document.hidden) return;
  if(state.lastOkAt && Date.now() - state.lastOkAt > 15000){
    resetBusy();
    startClock();
    tickFast();
  }
}, 5000);

/* 窗口尺寸变化重绘 */
var resizeTimer = null;
window.addEventListener('resize', function(){
  if(resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(function(){
    var st = activeSt();
    st.chartSig = '';   /* 尺寸变了，强制重绘 */
    drawStock(st);
  }, 120);
});
