/* ==================== 卡片构建 ==================== */
function buildCard(st){
  var cfg = st.cfg;
  var el = document.createElement('section');
  el.className = 'stock-card';
  /* 指标组：行情 / 资金 / 基本面（三组切换） */
  var indKeysQuote = [
    ['今开','open'], ['最高','high'], ['最低','low'], ['昨收','preClose'],
    ['成交量','vol'], ['成交额','amount'], ['换手率','turnover'], ['量比','volRatio'],
    ['振幅','amplitude'], ['均价','avgPrice'], ['今涨停','limitUp'], ['今跌停','limitDown'],
    ['外盘','outVol'], ['内盘','inVol'], ['委比','weiBi'], ['委差','weiCha'],
    ['刷新时间','time']
  ];
  var indKeysFund = [
    ['主力净流入','flowMain'], ['超大单','flowHuge'], ['大单','flowBig'], ['中单','flowMid'],
    ['小单','flowSmall'], ['主力占比','flowRatio'], ['内外比','outInRatio'],
    ['5日涨幅','p5'], ['20日涨幅','p20'], ['60日涨幅','p60'],
    ['52周最高','w52h'], ['52周最低','w52l'], ['距52周高','dist52h'], ['距52周低','dist52l']
  ];
  var indKeysFin = [
    ['市盈率(动)','pe'], ['市盈率(TTM)','peT'], ['市净率','pb'], ['每股收益','eps'],
    ['每股净资产','bps'], ['ROE','roe'], ['净利润','netProfit'], ['净利同比','netProfitYoy'],
    ['营业总收入','revenue'], ['营收同比','revenueYoy'], ['毛利率','grossMargin'], ['净利率','netMargin'],
    ['资产负债率','debtRatio'], ['总市值','mktCap'], ['流通市值','floatCap']
  ];
  var indKeysMargin = [
    ['融资余额','mRzye'], ['融资买入','mRzmre'], ['融资净买入','mRzjme'], ['融券余额','mRqye'],
    ['融券余量','mRqyl'], ['两融余额','mRzrqye'], ['融资余额占流通市值','mRzyezb'], ['融资余额环比','mFinGr'],
    ['5日融资买入','mRzmre5d'], ['5日融资净买','mRzjme5d'], ['10日融资净买','mRzjme10d'], ['数据日期','mDate']
  ];
  var indKeysEtf = [
    ['IOPV 实时估值','eIopv'], ['溢价率','ePrem'], ['最新净值 (T-1)','eNav'],
    ['基金份额','eShare'], ['基金规模','eScale'], ['期现状态','eArb']
  ];
  function gridHTML(keys){
    return keys.map(function(it){
      return '<div class="ind-item"><div class="k">' + it[0] + '</div><div class="v" data-ind="' + it[1] + '">--</div></div>';
    }).join('');
  }
  el.innerHTML =
    '<div class="card-head">' +
      '<div class="stock-id"><span class="stock-name" data-el="stockName">--</span>' +
        '<span class="stock-code" data-el="stockCode">--</span>' +
        '<span class="stock-market" data-el="stockMarket">--</span>' +
        '<span class="trade-pill" data-el="tradePill">--</span></div>' +
      '<div class="price-block"><span class="price-now flat" data-el="price">--</span>' +
        '<span class="price-delta flat" data-el="delta"><span data-el="chg">--</span><span data-el="pct">--</span></span></div>' +
      '<div class="sig-panel" data-el="sigPanel" title="点击可编辑该标的持仓（数量@成本）"><span class="sig-badge sig-hold lg">--</span><div class="sig-cols"><span class="sig-detail sig-tfs">技术信号计算中</span><span class="sig-advice">—</span></div></div>' +
      '<span class="live-dot" data-el="livedot"></span>' +
      '<button class="gb-toggle" data-el="gubaBtn" title="打开股吧讨论区">股吧</button>' +
      '<div class="tab-group"><button data-view="trend" class="active">分时</button><button data-view="kline">K线</button><button data-view="heat">热度</button><button data-view="chips">筹码</button></div>' +
    '</div>' +
    '<div class="stock-sectors" data-el="stockSectors"></div>' +
    '<div class="limit-strip" data-el="limitStrip" title="明日涨跌停 = 今日收盘价 × (1 ± 涨跌幅限制)，四舍五入到分。涨跌幅限制优先由今日交易所涨停价反推，缺失时按板块规则估算。">' +
      '<div class="ls-cell up"><span class="ls-k">明日涨停</span><b data-el="tomUp">--</b><i data-el="tomUpDist">--</i></div>' +
      '<div class="ls-mid">' +
        '<div class="ls-stats">' +
          '<span><i>今开</i><b data-el="qsOpen">--</b></span>' +
          '<span><i>最高</i><b data-el="qsHigh">--</b></span>' +
          '<span><i>最低</i><b data-el="qsLow">--</b></span>' +
          '<span><i>成交量</i><b data-el="qsVol">--</b></span>' +
          '<span><i>成交额</i><b data-el="qsAmt">--</b></span>' +
          '<span><i>换手</i><b data-el="qsTurn">--</b></span>' +
          '<span><i>量比</i><b data-el="qsVr">--</b></span>' +
        '</div>' +
        '<div class="ls-track"><span class="ls-marker" data-el="lsMarker"></span></div>' +
        '<div class="ls-note" data-el="lsNote">按最新价推算明日涨跌停</div>' +
      '</div>' +
      '<div class="ls-cell down"><i data-el="tomDownDist">--</i><b data-el="tomDown">--</b><span class="ls-k">明日跌停</span></div>' +
    '</div>' +
    '<div class="card-body">' +
      '<div class="chart-col" data-el="chartCol">' +
        '<div class="kline-bar" data-el="klBar" style="display:none">' +
          '<span class="kb-grp" data-el="kbGrp">' +
            '<button data-klt="m1">1分</button><button data-klt="m5">5分</button>' +
            '<button data-klt="m15">15分</button><button data-klt="m30">30分</button><button data-klt="m60">60分</button>' +
            '<button data-klt="day" class="active">日K</button><button data-klt="week">周K</button><button data-klt="month">月K</button>' +
          '</span>' +
          '<span class="kb-note" title="腾讯前复权数据，最多 250 根">前复权</span>' +
          '<select class="kb-sub3sel" data-el="sub3Sel" title="选择第二个副图指标">' +
            '<option value="">副图二：无</option>' +
            '<option value="macd">副图二：MACD</option><option value="kdj">副图二：KDJ</option>' +
            '<option value="rsi">副图二：RSI</option><option value="wr">副图二：WR</option>' +
            '<option value="cci">副图二：CCI</option><option value="bias">副图二：BIAS</option>' +
            '<option value="atr">副图二：ATR</option><option value="obv">副图二：OBV</option>' +
          '</select>' +
          '<span class="kb-tgl">' +
            '<button data-tgl="ma" class="active">均线</button>' +
            '<button data-tgl="boll">BOLL</button>' +
            '<button data-tgl="reset" title="重置缩放与平移">↺</button>' +
          '</span>' +
        '</div>' +
        '<div class="chart-main" data-el="chartMain"><canvas data-el="cvMain"></canvas><div class="chart-tip" data-el="tip"></div><button class="chip-toggle" data-el="chipToggle">筹码</button></div>' +
        '<div class="chart-sub" data-el="chartSub"><canvas data-el="cvSub"></canvas></div>' +
        '<div class="chart-sub2" data-el="chartSub2"><canvas data-el="cvSub2"></canvas><div class="sub2-tabs" data-el="sub2Tabs"></div></div>' +
        '<div class="chart-sub3" data-el="chartSub3"><div class="sub3-head" data-el="sub3Head">副图二</div><canvas data-el="cvSub3"></canvas></div>' +
        '<div class="heat-wrap" data-el="heatWrap">' +
          '<div class="heat-kpis">' +
            '<div class="heat-kpi"><i>热度（现价量/240日均）</i><b data-el="heatVal">--</b></div>' +
            '<div class="heat-kpi"><i>历史分位</i><b data-el="heatPct">--</b></div>' +
            '<div class="heat-kpi"><i>20日均热度</i><b data-el="heatMa">--</b></div>' +
            '<div class="heat-kpi" title="东财历史接口不可用时按 成交量×均价 估算"><i>成交额估算 / 常态</i><b data-el="heatAmt">--</b></div>' +
          '</div>' +
          '<div class="heat-bar" data-el="heatBar">' +
            '<button data-hw="2176" class="active">全部</button><button data-hw="488">2年</button><button data-hw="244">1年</button>' +
            '<span class="heat-note" data-el="heatNote"></span>' +
          '</div>' +
          '<div class="heat-body" data-el="heatBody"><canvas data-el="cvHeat"></canvas>' +
            '<div class="chart-tip" data-el="heatTip"></div></div>' +
        '</div>' +
        '<div class="heat-wrap" data-el="chipWrap">' +
          '<div class="heat-kpis">' +
            '<div class="heat-kpi"><i>获利比例</i><b data-el="chipProfit">--</b></div>' +
            '<div class="heat-kpi"><i>平均成本</i><b data-el="chipAvg">--</b></div>' +
            '<div class="heat-kpi"><i>90% 成本区间</i><b data-el="chip90">--</b></div>' +
            '<div class="heat-kpi"><i>集中度</i><b data-el="chipConc">--</b></div>' +
          '</div>' +
          '<div class="heat-bar" data-el="chipBar"><button data-cm="evolve" class="active">演变</button><button data-cm="dist">分布</button>' +
            '<span class="heat-note" data-el="chipNote">拖动游标查看任意一天的筹码结构</span></div>' +
          '<div class="heat-body" data-el="chipBody"><canvas data-el="cvChip"></canvas></div>' +
        '</div>' +
      '</div>' +
      '<div class="data-col" data-el="dataCol">' +
        '<div class="panel auction-panel" data-el="aucPanel"><h3><span>集合竞价</span><span class="hint" data-el="aucHint">--</span></h3>' +
          '<div class="auc-grid">' +
            '<div class="auc-cell" title="竞价成交价（即开盘价）"><i>竞价价</i><b data-el="aucPrice">--</b></div>' +
            '<div class="auc-cell" title="相对昨收的竞价涨幅"><i>竞价涨幅</i><b data-el="aucPct">--</b></div>' +
            '<div class="auc-cell" title="竞价量 ÷ 流通股本"><i>竞价换手</i><b data-el="aucTurn">--</b></div>' +
            '<div class="auc-cell" title="09:25 集合竞价成交量（手）"><i>竞价量</i><b data-el="aucVol">--</b></div>' +
            '<div class="auc-cell" title="09:25 集合竞价成交额"><i>竞价额</i><b data-el="aucAmt">--</b></div>' +
            '<div class="auc-cell" title="与上一交易日竞价额的变化"><i>较昨额</i><b data-el="aucVs">--</b></div>' +
          '</div>' +
        '</div>' +
        '<div class="panel"><h3><span>五档盘口</span><span class="hint" data-el="bidTime"></span></h3>' +
          '<div class="bid-state" data-el="bidState"></div><div class="bids" data-el="bids"></div></div>' +
        '<div class="panel"><h3><span>盘口数据</span>' +
          '<div class="ind-tabs" data-el="indTabs"><button class="active" data-ind-tab="quote">行情</button><button data-ind-tab="fund">资金</button><button data-ind-tab="fin">基本面</button><button data-ind-tab="margin">两融</button><button data-ind-tab="etf" data-el="indTabEtf" style="display:none">ETF</button></div>' +
        '</h3>' +
          '<div class="ind-wrap">' +
            '<div class="ind-grid" data-el="indGridQuote">' + gridHTML(indKeysQuote) + '</div>' +
            '<div class="ind-grid" data-el="indGridFund" style="display:none">' + gridHTML(indKeysFund) + '</div>' +
            '<div class="ind-grid" data-el="indGridFin" style="display:none">' + gridHTML(indKeysFin) + '</div>' +
            '<div class="ind-grid" data-el="indGridMargin" style="display:none">' + gridHTML(indKeysMargin) + '</div>' +
            '<div class="ind-grid" data-el="indGridEtf" style="display:none">' + gridHTML(indKeysEtf) + '</div>' +
          '</div></div>' +
        '<div class="detail-panel panel">' +
          '<div class="detail-head">' +
            '<div class="dt-tabs"><button class="pt-btn active" data-pane="dt">分时成交</button>' +
            '<button class="pt-btn" data-pane="al">提醒记录<span class="bdg" data-el="alertBadge" style="display:none">0</span></button>' +
            '<button class="pt-btn" data-pane="news">资讯</button></div>' +
            '<span class="hint" data-el="detailHint">最新在上</span>' +
          '</div>' +
          '<div class="detail-list" data-el="details"><div class="detail-empty">等待数据…</div></div>' +
          '<div class="alert-pane" data-el="alertPane">' +
            '<div class="alert-cfg">' +
              '<label>大单 ≥ <select data-el="cfgBig">' +
                '<option value="500000">50万</option><option value="1000000">100万</option>' +
                '<option value="2000000">200万</option><option value="5000000">500万</option>' +
              '</select></label>' +
              '<label>主力3分钟异动 ≥ <select data-el="cfgMain">' +
                '<option value="2000000">200万</option><option value="5000000">500万</option>' +
                '<option value="10000000">1000万</option><option value="20000000">2000万</option>' +
              '</select></label>' +
              '<label>该股提醒 <button type="button" class="alert-mute" data-el="cfgMute">静音 2 小时</button></label>' +
              '<button class="clr-btn" data-el="clrAlerts">清空记录</button>' +
            '</div>' +
            '<div class="alert-list" data-el="alertList"><div class="alert-empty">暂无提醒</div></div>' +
          '</div>' +
          '<div class="news-pane" data-el="newsPane">' +
            '<div class="news-list" data-el="newsList"><div class="detail-empty">点击加载…</div></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

  /* 缓存元素引用 */
  var els = {};
  el.querySelectorAll('[data-el]').forEach(function(n){ els[n.getAttribute('data-el')] = n; });
  [indKeysQuote, indKeysFund, indKeysFin, indKeysMargin, indKeysEtf].forEach(function(list){
    list.forEach(function(it){
      var n = el.querySelector('[data-ind="' + it[1] + '"]');
      if(n) els['ind_' + it[1]] = n;
    });
  });
  cardEls = els;
  if(els.dataCol) els.dataCol.classList.toggle('pane-focus', ui.pane !== 'dt');

  /* 所属板块条：点击打开对应板块成分股抽屉 */
  if(els.stockSectors) els.stockSectors.addEventListener('click', function(ev){
    var chip = ev.target.closest ? ev.target.closest('.ss-chip') : null;
    if(!chip) return;
    var nm = chip.getAttribute('data-board');
    if(!nm) return;
    if(!openBoardByName(nm)) mkShow(true);
  });

  /* 五档骨架（差分更新用，只建一次） */
  buildBidsSkeleton(st);
  /* 副图2 标记 */
  renderSub2Tabs(st);
  renderChipToggle(st);
  renderKlBar();
  heatBindHover();
  chipBindHover();
  if(els.chipBar){
    els.chipBar.addEventListener('click', function(ev){
      var b = ev.target.closest('button');
      if(!b) return;
      var m = b.getAttribute('data-cm');
      if(CHIP_MODE === m) return;
      CHIP_MODE = m;
      els.chipBar.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === b); });
      chipHmKey = '';
      markDirty('charts:' + activeCode);
    });
  }
  if(els.heatBar){
    els.heatBar.querySelectorAll('button').forEach(function(b){
      b.classList.toggle('active', +b.getAttribute('data-hw') === HEAT.win);
    });
    els.heatBar.addEventListener('click', function(ev){
      var btn = ev.target.closest('button');
      if(!btn) return;
      var w = +btn.getAttribute('data-hw');
      if(HEAT.win === w) return;
      HEAT.win = w;
      try{ localStorage.setItem('dp_heat_win', w); }catch(e){}
      els.heatBar.querySelectorAll('button').forEach(function(x){ x.classList.toggle('active', x === btn); });
      heatHov = -1;
      markDirty('charts:' + activeCode);
    });
  }
  if(ui.view === 'heat') ensureHeat(st);

  /* 视图切换（分时 / K线） */
  el.querySelectorAll('.tab-group button').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(ui.view === btn.getAttribute('data-view')) return;
      ui.view = btn.getAttribute('data-view');
      el.querySelectorAll('.tab-group button').forEach(function(b){ b.classList.toggle('active', b === btn); });
      ui.hover = null;
      renderSub2Tabs();
      renderChipToggle();
      renderKlBar();
      if(ui.view === 'kline' && !klOf(activeSt())) ensureKlineData(activeSt(), ui.klt);   /* 首次进入该周期时拉取 */
      if(ui.view === 'heat'){ heatHov = -1; ensureHeat(activeSt()); }
      if(ui.view === 'chips'){ ensureKlineData(activeSt(), 'day'); }
      markDirty('charts:' + activeCode);
    });
  });

  /* 筹码分布：非"日K+开启"状态点击 → 直达日K并开启筹码；日K已开启状态下点击 → 关闭 */
  els.chipToggle.addEventListener('click', function(){
    var needOn = !(ui.view === 'kline' && ui.klt === 'day' && ui.chipOn);
    if(needOn){
      ui.view = 'kline';
      ui.klt = 'day';
      ui.chipOn = true;
      el.querySelectorAll('.tab-group button').forEach(function(b){
        b.classList.toggle('active', b.getAttribute('data-view') === 'kline');
      });
      ui.hover = null;
      renderSub2Tabs();
      renderKlBar();
      if(!klOf(activeSt())) ensureKlineData(activeSt(), 'day');
    } else {
      ui.chipOn = false;
    }
    kSave();
    renderChipToggle();
    markDirty('charts:' + activeCode);
  });

  /* K线工具栏：周期切换 / 均线 / BOLL / 重置 */
  els.klBar.addEventListener('click', function(ev){
    var btn = ev.target.closest('button');
    if(!btn) return;
    var klt = btn.getAttribute('data-klt');
    if(klt){
      if(ui.klt === klt) return;
      ui.klt = klt;
      ui.koff = 0;
      kSave();
      renderKlBar();
      renderChipToggle();
      markDirty('charts:' + activeCode);
      ensureKlineData(activeSt(), klt);
      /* 分钟周期切换 → 同步刷新多周期超买超卖里的"分钟"档 */
      if(/^m\d+$/.test(klt)){
        ensureKlineData(activeSt(), klt);
        updateSignalPanel(activeSt());
      }
      return;
    }
    var tgl = btn.getAttribute('data-tgl');
    if(tgl === 'ma') ui.maOn = !ui.maOn;
    else if(tgl === 'boll') ui.bollOn = !ui.bollOn;
    else if(tgl === 'reset'){ ui.kbars = null; ui.koff = 0; }
    kSave();
    renderKlBar();
    markDirty('charts:' + activeCode);
  });

  /* 副图2 技术指标切换 */
  els.sub2Tabs.addEventListener('click', function(ev){
    var btn = ev.target.closest('button');
    if(!btn) return;
    ui.sub2 = btn.getAttribute('data-sub2');
    try{ localStorage.setItem(SUB2_KEY, ui.sub2); }catch(e){}
    renderSub2Tabs();
    markDirty('charts:' + activeCode);
  });
  /* 第二个副图选择 */
  if(els.sub3Sel) els.sub3Sel.addEventListener('change', function(){
    ui.sub3 = els.sub3Sel.value || null;
    try{ localStorage.setItem(SUB3_KEY, ui.sub3 || ''); }catch(e){}
    renderKlBar();
    markDirty('charts:' + activeCode);
  });

  /* 指标组切换（行情 / 资金 / 基本面 / 两融 / ETF） */
  els.indTabs.addEventListener('click', function(ev){
    var btn = ev.target.closest('button');
    if(!btn) return;
    var tab = btn.getAttribute('data-ind-tab');
    els.indTabs.querySelectorAll('button').forEach(function(b){ b.classList.toggle('active', b === btn); });
    var grids = { quote:els.indGridQuote, fund:els.indGridFund, fin:els.indGridFin, margin:els.indGridMargin, etf:els.indGridEtf };
    Object.keys(grids).forEach(function(k){
      if(grids[k]) grids[k].style.display = k === tab ? '' : 'none';
    });
  });

  /* 成交明细 / 提醒记录 / 资讯 面板切换 */
  el.querySelectorAll('.dt-tabs .pt-btn').forEach(function(btn){
    btn.addEventListener('click', function(){
      var pane = btn.getAttribute('data-pane');
      if(ui.pane === pane) return;
      ui.pane = pane;
      el.querySelectorAll('.dt-tabs .pt-btn').forEach(function(b){ b.classList.toggle('active', b === btn); });
      /* 提醒记录 / 资讯：右栏进入专注模式，收起上方三块面板，让明细面板占满整栏 */
      if(els.dataCol) els.dataCol.classList.toggle('pane-focus', pane !== 'dt');
      els.details.style.display = pane === 'dt' ? '' : 'none';
      els.alertPane.classList.toggle('show', pane === 'al');
      els.newsPane.classList.toggle('show', pane === 'news');
      els.detailHint.textContent = pane === 'dt' ? '最新在上' : (pane === 'al' ? '自动保存' : '实时资讯');
      if(pane === 'al') activeSt().alertUnread = 0;
      updateAlertPane(activeSt());
      if(pane === 'news') tickNews();
    });
  });

  /* 股吧弹层按钮 */
  els.gubaBtn.addEventListener('click', openGuba);
  /* 信号面板点击 → 编辑该标的持仓 */
  if(els.sigPanel) els.sigPanel.addEventListener('click', editHolding);
  /* 资讯条目点击 → 打开原文 */
  els.newsList.addEventListener('click', function(ev){
    var row = ev.target.closest('.news-row');
    if(!row) return;
    var url = row.getAttribute('data-url');
    if(url && url !== 'null') window.open(url, '_blank');
  });

  /* 提醒阈值配置（按当前标的保存） */
  els.cfgBig.addEventListener('change', function(){
    var cst = activeSt();
    var code = cst.cfg.code;
    stockAlertCfg[code] = stockAlertCfg[code] || {};
    stockAlertCfg[code].big = parseInt(this.value, 10) || alertCfg.big;
    saveStockAlertCfg();
    syncCfgUI();
  });
  els.cfgMain.addEventListener('change', function(){
    var cst = activeSt();
    var code = cst.cfg.code;
    stockAlertCfg[code] = stockAlertCfg[code] || {};
    stockAlertCfg[code].main = parseInt(this.value, 10) || alertCfg.main;
    saveStockAlertCfg();
    syncCfgUI();
  });
  if(els.cfgMute) els.cfgMute.addEventListener('click', function(){
    var cst = activeSt();
    var code = cst.cfg.code;
    stockAlertCfg[code] = stockAlertCfg[code] || {};
    if(stockAlertCfg[code].muteUntil && Date.now() < stockAlertCfg[code].muteUntil){
      stockAlertCfg[code].muteUntil = 0;
    } else {
      stockAlertCfg[code].muteUntil = Date.now() + 2 * 3600 * 1000;
    }
    saveStockAlertCfg();
    syncCfgUI();
  });
  els.clrAlerts.addEventListener('click', function(){
    var cst = activeSt();
    if(!window.confirm('确定清空【' + cst.cfg.name + '】的提醒记录？')) return;
    alertHist[cst.cfg.code] = [];
    saveAlertHist();
    cst.alertUnread = 0;
    updateAlertPane(cst);
  });

  /* 图表 hover */
  var mainBox = els.chartMain;
  mainBox.addEventListener('mousemove', function(ev){
    var rect = mainBox.getBoundingClientRect();
    var x = ev.clientX - rect.left;
    onHoverMove(activeSt(), x);
  });
  mainBox.addEventListener('mouseleave', function(){
    if(ui.hover){ ui.hover = null; markDirty('charts:' + activeCode); }
  });
  return el;
}

/* ==================== 单票工作区：切换与身份更新 ==================== */
function updateIdentity(st){
  var e = cardEls;
  if(!e) return;
  setText(e.stockName, st.cfg.name);
  setText(e.stockCode, st.cfg.code);
  setText(e.stockMarket, st.cfg.market);
  /* 视图按钮同步（全局视图状态） */
  document.querySelectorAll('.tab-group button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-view') === ui.view);
  });
  renderSub2Tabs();
  renderChipToggle();
  syncCfgUI();
}
/* 强制重渲染当前股票的全部面板（切换/删除后调用） */
function refreshCard(){
  var st = activeSt();
  try{ localStorage.setItem(LAST_CODE_KEY, activeCode); }catch(e){}
  st.chartSig = '';
  ui.hover = null;
  ui.koff = 0;   /* 切股重置平移位置 */
  /* 明细列表重置（防止跨股票差分错位） */
  if(cardEls && cardEls.details){
    cardEls.details.__empty = 0;
    cardEls.details.innerHTML = '<div class="detail-empty">加载中…</div>';
  }
  /* 资讯列表重置（若正在看资讯） */
  if(ui.pane === 'news' && cardEls && cardEls.newsList){
    cardEls.newsList.innerHTML = '<div class="detail-empty">加载中…</div>';
  }
  st.renderedKeys = [];
  updateIdentity(st);
  markDirty('header:' + activeCode);
  markDirty('bids:' + activeCode);
  markDirty('ind:' + activeCode);
  markDirty('details:' + activeCode);
  markDirty('alerts:' + activeCode);
  markDirty('charts:' + activeCode);
  renderSideActive();
  renderKlBar();
  renderChipToggle();
  /* ETF 页签只对 ETF / LOF 显示；从 ETF 切回股票时退回行情页签 */
  var etfBtn = cardEls && cardEls.indTabEtf;
  if(etfBtn){
    var isEtf = isEtfCode(activeCode);
    etfBtn.style.display = isEtf ? '' : 'none';
    if(!isEtf && etfBtn.classList.contains('active')){
      var qb = cardEls.indTabs.querySelector('[data-ind-tab="quote"]');
      if(qb) qb.click();
    }
  }
  /* 立即拉取该股票详情数据（分时/明细/资金流/财务/K线） */
  tickTrends(); tickDetails(); tickFFlow(); tickFund();
  ensureStockBoards(st);
  renderStockSectors(st);
  ensureSignalData(st);                        /* 日K + 周K + 分钟周期（多周期超买超卖） */
  if(ui.klt !== 'day') ensureKlineData(st, ui.klt);
  if(ui.pane === 'news') tickNews();
}
function switchStock(code){
  if(code === activeCode) return;
  var s = null;
  for(var i = 0; i < watchlist.length; i++){ if(watchlist[i].code === code){ s = watchlist[i]; break; } }
  if(!s) return;
  activeCode = code;
  try{ localStorage.setItem(LAST_CODE_KEY, code); }catch(e){}
  ensureState(s);
  /* 切股后 2.5 秒内不补报历史提醒；大单/主力异动只把切股期间的空档作为新基线 */
  var nst = state.stocks[code];
  if(nst){
    nst.muteUntil = Date.now() + 2500;
    if(nst.liveFlow) nst.liveFlow.catchup = true;
    nst.flowInit = false;
    nst.detailInit = false;
    nst.seenDetail = null;
  }
  refreshCard();
}

/* ==================== 自选股侧栏 ==================== */
var sideRefs = {};   /* code -> {row, price, pct, last} */
function renderSideList(){
  var box = $('#sideList');
  if(!box) return;
  setText($('#wlCount'), String(watchlist.length));
  sideRefs = {};
  var frag = document.createDocumentFragment();
  watchlist.forEach(function(s){
    var row = document.createElement('div');
    row.className = 'wl-item' + (s.code === activeCode ? ' active' : '');
    row.setAttribute('data-code', s.code);
    row.draggable = true;
    row.innerHTML = '<div class="wl-line1"><span class="wl-name">' + s.name + '</span><span class="wl-code">' + s.code + '</span></div>' +
      '<div class="wl-line2"><span class="wl-price flat">--</span><span class="wl-pct flat">--</span></div>' +
      '<div class="wl-line3"><span class="wl-turn">--</span><span class="wl-amt">--</span></div>' +
      '<div class="wl-line4"><span class="sig-badge sig-hold">--</span><span class="wl-sigtxt">信号计算中</span></div>' +
      '<button class="wl-del" title="删除">✕</button>';
    frag.appendChild(row);
    sideRefs[s.code] = {
      row: row,
      price: row.querySelector('.wl-price'),
      pct: row.querySelector('.wl-pct'),
      turn: row.querySelector('.wl-turn'),
      amt: row.querySelector('.wl-amt'),
      sig: row.querySelector('.sig-badge'),
      sigtxt: row.querySelector('.wl-sigtxt'),
      last: null
    };
  });
  box.innerHTML = '';
  box.appendChild(frag);
  updateSideList();
}
function updateSideList(){
  var upN = 0, dnN = 0, flN = 0, waitN = 0;
  watchlist.forEach(function(s){
    var ref = sideRefs[s.code];
    if(!ref) return;
    var st = state.stocks[s.code];
    var q = st && st.quote;
    if(!q){ waitN++; return; }
    var px = num(q.f43), pct = num(q.f170), pre = num(q.f60);
    var c = clsOf(px, pre);
    if(c === 'up') upN++; else if(c === 'down') dnN++; else flN++;
    var changed = setText(ref.price, fmt(px));
    ref.price.className = 'wl-price ' + c;
    setText(ref.pct, (pct === null ? '--' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%'));
    ref.pct.className = 'wl-pct ' + c;
    /* 第三行：换手率 + 成交额（信息密度增强） */
    if(ref.turn) setText(ref.turn, '换手 ' + fmt(num(q.f168)) + '%');
    if(ref.amt) setText(ref.amt, '额 ' + fmtMoney(num(q.f48)));
    if(changed && ref.last !== null && px !== ref.last){
      flashEl(ref.price, px > ref.last ? 1 : -1);
    }
    ref.last = px;
    /* 第四行：超买超卖徽章（多周期最极端）+ 持仓盈亏 + 指标简读 */
    var sg = signalOf(st);
    if(ref.sig){
      if(sg){
        ref.sig.className = 'sig-badge ' + sg.cls;
        setText(ref.sig, sg.label);
        if(ref.sigtxt){
          var hold = holdingOf(s.code);
          var head = '';
          if(hold && hold.qty && hold.cost > 0 && px !== null){
            var pnl = (px - hold.cost) / hold.cost * 100;
            head = '<b class="' + (pnl >= 0 ? 'up' : 'down') + '">' + (pnl >= 0 ? '+' : '') +
                   pnl.toFixed(1) + '%</b> · ';
          }
          ref.sigtxt.innerHTML = head + sg.tfs.map(function(t){
            var c = t.sg.level === 'oversold' ? 'up' : (t.sg.level === 'overbought' ? 'down' : '');
            return '<span class="' + c + '">' + t.label + ' ' + t.sg.label + '</span>';
          }).join(' · ');
          ref.sigtxt.title = sg.tfs.map(function(t){
            return t.label + '：' + t.sg.label + ' | 评分 ' + t.sg.score + '\n  ' + t.sg.detail;
          }).join('\n') + (hold ? '\n持仓 ' + hold.qty + ' 股 @' + hold.cost : '\n未记录持仓');
        }
      } else {
        ref.sig.className = 'sig-badge sig-hold';
        setText(ref.sig, '--');
        if(ref.sigtxt) setText(ref.sigtxt, '数据加载中');
      }
    }
  });
  var sum = $('#sideSum');
  if(sum){
    var html = '<span><i class="ss-dot up"></i>涨 <b class="up">' + upN + '</b></span>' +
      '<span><i class="ss-dot flat"></i>平 <b>' + flN + '</b></span>' +
      '<span><i class="ss-dot down"></i>跌 <b class="down">' + dnN + '</b></span>' +
      (waitN ? '<span style="margin-left:auto;color:#b0bac7">加载 ' + waitN + '</span>' : '');
    if(sum.__t !== html){ sum.__t = html; sum.innerHTML = html; }
  }
}
function renderSideActive(){
  watchlist.forEach(function(s){
    var ref = sideRefs[s.code];
    if(ref) ref.row.classList.toggle('active', s.code === activeCode);
  });
}
function spotOf(code){
  for(var i = 0; i < watchlist.length; i++){ if(watchlist[i].code === code) return watchlist[i]; }
  return null;
}
/* 添加股票：输入 6 位代码 → 腾讯接口验证并取名称 → 入列表 */
function addStockFlow(){
  var input = $('#addInput'), hint = $('#addHint');
  var code = (input.value || '').trim();
  if(!/^\d{6}$/.test(code)){ setText(hint, '输入代码或从候选列表中选择'); return; }
  if(spotOf(code)){ setText(hint, '已在自选列表中'); switchStock(code); clearAddInput(); return; }
  if(watchlist.length >= MAX_WL){ setText(hint, '最多 ' + MAX_WL + ' 只'); return; }
  setText(hint, '验证中…');
  fetchTencentOne(codePrefix(code) + code).then(function(q){
    if(!q || !q.f58){ setText(hint, '未找到该股票，请检查代码'); return; }
    doAdd({ code:code, name:q.f58 });
  });
}
/* 搜索候选点击 / 快速添加 */
function addSpot(x){ doAdd(x); }
function doAdd(x){
  if(spotOf(x.code)){ setText($('#addHint'), '已在自选列表中'); switchStock(x.code); clearAddInput(); return; }
  if(watchlist.length >= MAX_WL){ setText($('#addHint'), '最多 ' + MAX_WL + ' 只'); return; }
  var s = normStock({ code:x.code, name:x.name, market:x.market });
  watchlist.push(s);
  saveWL();
  ensureState(s);
  renderSideList();
  clearAddInput();
  $('#sideAdd').classList.remove('show');
  switchStock(x.code);
}
function clearAddInput(){
  var i = $('#addInput');
  if(i) i.value = '';
  hideSug();
  sugItems = [];
  setText($('#addHint'), '');
}
function hideSug(){ var l = $('#sugList'); if(l) l.classList.remove('show'); }
function removeStock(code){
  var s = spotOf(code);
  if(!s) return;
  if(watchlist.length <= 1){ alert('至少保留一只自选股'); return; }
  if(!window.confirm('从自选列表删除【' + s.name + '】？')) return;
  var idx = watchlist.indexOf(s);
  watchlist.splice(idx, 1);
  saveWL();
  delete state.stocks[code];
  renderSideList();
  if(activeCode === code){
    activeCode = watchlist[Math.min(idx, watchlist.length - 1)].code;
    refreshCard();
  }
}
function bindSide(){
  var box = $('#sideList');
  /* 点击：切换股票 / 删除 */
  box.addEventListener('click', function(ev){
    var del = ev.target.closest('.wl-del');
    if(del){ ev.stopPropagation(); removeStock(del.closest('.wl-item').getAttribute('data-code')); return; }
    var item = ev.target.closest('.wl-item');
    if(item) switchStock(item.getAttribute('data-code'));
  });
  /* 拖拽排序 */
  var dragCode = null;
  box.addEventListener('dragstart', function(ev){
    var item = ev.target.closest('.wl-item');
    if(!item) return;
    dragCode = item.getAttribute('data-code');
    item.classList.add('dragging');
    try{ ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', dragCode); }catch(e){}
  });
  box.addEventListener('dragend', function(ev){
    var item = ev.target.closest('.wl-item');
    if(item) item.classList.remove('dragging');
    box.querySelectorAll('.wl-item').forEach(function(n){ n.classList.remove('drag-over-top', 'drag-over-bottom'); });
    dragCode = null;
  });
  box.addEventListener('dragover', function(ev){
    if(!dragCode) return;
    ev.preventDefault();
    try{ ev.dataTransfer.dropEffect = 'move'; }catch(e){}
    var item = ev.target.closest('.wl-item');
    if(!item || item.getAttribute('data-code') === dragCode) return;
    var rect = item.getBoundingClientRect();
    var before = (ev.clientY - rect.top) < rect.height / 2;
    box.querySelectorAll('.wl-item').forEach(function(n){ n.classList.remove('drag-over-top', 'drag-over-bottom'); });
    item.classList.add(before ? 'drag-over-top' : 'drag-over-bottom');
  });
  box.addEventListener('drop', function(ev){
    if(!dragCode) return;
    ev.preventDefault();
    var item = ev.target.closest('.wl-item');
    if(!item) return;
    var targetCode = item.getAttribute('data-code');
    if(targetCode === dragCode) return;
    var rect = item.getBoundingClientRect();
    var before = (ev.clientY - rect.top) < rect.height / 2;
    var fromIdx = -1, toIdx = -1, i;
    for(i = 0; i < watchlist.length; i++){ if(watchlist[i].code === dragCode) fromIdx = i; }
    if(fromIdx < 0) return;
    var moved = watchlist.splice(fromIdx, 1)[0];
    for(i = 0; i < watchlist.length; i++){ if(watchlist[i].code === targetCode) toIdx = i; }
    if(!before) toIdx++;
    watchlist.splice(toIdx, 0, moved);
    saveWL();
    renderSideList();
  });
}
var sugTimer = null, sugItems = [];
function bindAddUI(){
  var box = $('#sideAdd'), input = $('#addInput'), list = $('#sugList');
  $('#addBtn').addEventListener('click', function(){
    box.classList.toggle('show');
    if(box.classList.contains('show')) input.focus();
    else clearAddInput();
  });
  $('#addCancel').addEventListener('click', function(){
    box.classList.remove('show');
    clearAddInput();
  });
  /* 输入即搜（防抖 350ms，支持中文/拼音/代码模糊搜索） */
  input.addEventListener('input', function(){
    var v = (input.value || '').trim();
    if(sugTimer) clearTimeout(sugTimer);
    if(!v){ hideSug(); return; }
    sugTimer = setTimeout(function(){
      fetchSuggest(v).then(function(items){
        sugItems = items;
        if(!items.length){ hideSug(); return; }
        list.innerHTML = items.map(function(x, i){
          return '<div class="sug-item" data-i="' + i + '"><span class="sug-name">' + esc(x.name) + '</span>' +
            '<span class="sug-code">' + x.code + '</span><span class="sug-mkt">' + esc(x.market) + '</span></div>';
        }).join('');
        list.classList.add('show');
      }).catch(function(){ hideSug(); });
    }, 350);
  });
  /* 候选点击 */
  list.addEventListener('click', function(ev){
    var it = ev.target.closest('.sug-item');
    if(!it) return;
    var x = sugItems[parseInt(it.getAttribute('data-i'), 10)];
    if(x) addSpot(x);
  });
  /* 回车：6 位代码直接添加；否则取第一个候选 */
  input.addEventListener('keydown', function(ev){
    if(ev.key !== 'Enter') return;
    ev.preventDefault();
    var v = (input.value || '').trim();
    if(/^\d{6}$/.test(v)){ addStockFlow(); return; }
    if(sugItems.length) addSpot(sugItems[0]);
    else setText($('#addHint'), '无匹配结果，可直接输入 6 位代码');
  });
  $('#addOk').addEventListener('click', function(){
    var v = (input.value || '').trim();
    if(/^\d{6}$/.test(v)){ addStockFlow(); return; }
    if(sugItems.length === 1){ addSpot(sugItems[0]); return; }
    if(sugItems.length > 1){ setText($('#addHint'), '请从下方候选中点选'); return; }
    setText($('#addHint'), '输入代码或名称后搜索');
  });
}
/* 滚轮切换股票：详情区滚动即切换上一只/下一只（可滚动面板滚到边界后同样触发） */
var wheelAcc = 0, wheelLockAt = 0;
function stepActive(dir){
  var idx = -1;
  for(var i = 0; i < watchlist.length; i++){ if(watchlist[i].code === activeCode){ idx = i; break; } }
  var next = idx + dir;
  if(next < 0 || next >= watchlist.length) return;
  switchStock(watchlist[next].code);
}
/* 判断鼠标是否位于"实际可滚动"的模块内（明细/提醒/资讯/侧栏列表）——是则不切换股票 */
function inScrollableModule(target){
  var el = target;
  while(el && el !== document.body && el.nodeType === 1){
    var style = getComputedStyle(el);
    if(/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 4) return true;
    el = el.parentElement;
  }
  return false;
}
function bindWheel(){
  var app = $('.app');
  if(!app) return;
  app.addEventListener('wheel', function(ev){
    var now = Date.now();
    if(now - wheelLockAt < 480) return;
    /* K线视图下图表区自行处理缩放（chart-col 内已拦截冒泡，此处双保险） */
    if(ui.view === 'kline' && ev.target && ev.target.closest && ev.target.closest('.chart-col')) return;
    /* 鼠标在可滚模块内 → 只滚动该模块（即使滚到边界也不切换股票） */
    if(inScrollableModule(ev.target)) return;
    wheelAcc += ev.deltaY;
    if(Math.abs(wheelAcc) >= 50){
      wheelAcc = 0;
      wheelLockAt = now;
      stepActive(ev.deltaY > 0 ? 1 : -1);
      ev.preventDefault();
    }
  }, { passive:false });
}

/* ==================== K线缩放 / 平移（滚轮缩放 · 拖动平移 · 双击重置） ==================== */
var kdrag = null;
function klineIW(box){ return Math.max(60, box.clientWidth - 6 - 56); }
function bindChartZoom(){
  var col = cardEls.chartCol;
  var box = cardEls.chartMain;
  if(!col || !box) return;
  /* 滚轮缩放（仅 K 线视图；拦截冒泡避免触发股票切换） */
  col.addEventListener('wheel', function(ev){
    if(ui.view !== 'kline') return;
    ev.preventDefault();
    ev.stopPropagation();
    var all = klOf(activeSt());
    if(!all || !all.length) return;
    var kv = klineView(all, klineIW(box));
    if(!kv) return;
    var cur = ui.kbars != null ? ui.kbars : kv.bars.length;
    var next = ev.deltaY > 0 ? cur * 1.15 : cur / 1.15;
    var v = Math.max(20, Math.min(all.length, Math.round(next)));
    if(v === cur) return;
    ui.kbars = v;
    kSave();
    markDirty('charts:' + activeCode);
  }, { passive:false });
  /* 拖动平移：向右拖 → 查看更早历史 */
  box.addEventListener('mousedown', function(ev){
    if(ui.view !== 'kline' || ev.button !== 0) return;
    kdrag = { x: ev.clientX, off: ui.koff || 0 };
    box.classList.add('dragging');
    ev.preventDefault();
  });
  /* 双击 → 重置缩放与平移 */
  box.addEventListener('dblclick', function(){
    if(ui.view !== 'kline') return;
    ui.kbars = null; ui.koff = 0;
    kSave();
    markDirty('charts:' + activeCode);
  });
}
/* 全局拖动跟随（init 时挂一次） */
function bindGlobalKDrag(){
  window.addEventListener('mousemove', function(ev){
    if(!kdrag) return;
    var box = cardEls && cardEls.chartMain;
    if(!box) return;
    var all = klOf(activeSt());
    if(!all || !all.length) return;
    var kv = klineView(all, klineIW(box));
    if(!kv) return;
    var d = Math.round((ev.clientX - kdrag.x) / Math.max(1, kv.slot));
    var nextOff = Math.max(0, Math.min(kdrag.off + d, kv.maxOff));
    if(nextOff !== (ui.koff || 0)){
      ui.koff = nextOff;
      markDirty('charts:' + activeCode);
    }
  });
  window.addEventListener('mouseup', function(){
    if(!kdrag) return;
    var box = cardEls && cardEls.chartMain;
    if(box) box.classList.remove('dragging');
    kdrag = null;
  });
}

/* ==================== 渲染：头部价格 ==================== */
function updateHeader(st){
  var q = st.quote, e = cardEls;
  if(!q) return;
  var now = num(q.f43), pre = num(q.f60), chg = num(q.f169), pct = num(q.f170);
  var c = clsOf(now, pre);
  var changed = setText(e.price, fmt(now, 2));
  if(changed){
    var dir = (st.shownPrice != null && now != null) ? (now - st.shownPrice) : 0;
    e.price.className = 'price-now ' + c + (dir > 0 ? ' flash-up' : (dir < 0 ? ' flash-down' : ''));
    if(now != null) st.shownPrice = now;
    /* 刷新脉冲点 */
    if(st.lastQuoteAt && e.livedot){
      e.livedot.classList.remove('fresh'); void e.livedot.offsetWidth; e.livedot.classList.add('fresh');
    }
  }
  setText(e.pct, fmtPct(pct));
  setCls(e.delta, 'price-delta ' + c);
  var up = (pct !== null && pct > 0) ? '▲' : (pct !== null && pct < 0 ? '▼' : '·');
  setText(e.chg, up + ' ' + fmtSigned(chg));
  if(e.ind_time) setText(e.ind_time, clockStr());
  st.lastPrice = now; st.lastQuoteAt = Date.now();
  if(e.tradePill){
    var ph = state.tradePhase || tradePhase();
    setText(e.tradePill, phaseText(ph));
    setCls(e.tradePill, 'trade-pill' + ((ph === 'trading' || ph === 'auction') ? ' on' : ''));
  }
  updateSignalPanel(st);
}
/* 信号面板：多周期超买超卖 + 指标读数 + 结合持仓的解读 */
function updateSignalPanel(st){
  var e = cardEls;
  if(!e || !e.sigPanel) return;
  var badge = e.sigPanel.querySelector('.sig-badge');
  var detail = e.sigPanel.querySelector('.sig-detail');
  var advice = e.sigPanel.querySelector('.sig-advice');
  var tfsEl = e.sigPanel.querySelector('.sig-tfs');
  var sg = signalOf(st);
  if(!sg){
    if(badge){ badge.className = 'sig-badge sig-hold lg'; setText(badge, '--'); }
    if(detail) setText(detail, '数据加载中');
    if(advice) setText(advice, '—');
    if(tfsEl) tfsEl.innerHTML = '';
    return;
  }
  if(badge){
    badge.className = 'sig-badge ' + sg.cls + ' lg';
    setText(badge, sg.label);
    badge.title = '多周期技术评分（分时/分钟/日线/周线）\n' +
      sg.tfs.map(function(t){ return t.label + '  ' + t.sg.label + '  评分' + t.sg.score + '\n  ' + t.sg.why.join(' / '); }).join('\n');
  }
  if(detail){
    detail.innerHTML = sg.tfs.map(function(t){
      var c = t.sg.level === 'oversold' ? 'sig-oversold' : (t.sg.level === 'overbought' ? 'sig-overbought' : 'sig-hold');
      return '<span class="sig-tf"><i>' + t.label + '</i><b class="' + c + '">' + t.sg.label + '</b></span>';
    }).join('');
    detail.title = '综合技术评分 ' + sg.score + '（主周期：' + sg.mainLabel + '）\n' +
      sg.tfs.map(function(t){ return t.label + '：评分 ' + t.sg.score + ' | ' + t.sg.detail; }).join('\n') +
      '\n\n规则：RSI/乖离/均线/MACD 综合打分，≥34 判超卖，≤-34 判超买，之间为中性。\n纯技术面读数，非投资建议。';
  }
  /* 结合持仓动态解读（仅位置感，不含买卖建议） */
  var code = st.cfg ? st.cfg.code : '';
  var hold = holdingOf(code);
  var px = st.quote ? num(st.quote.f43) : null;
  sg.holdQty = hold ? hold.qty : 0;
  if(advice){
    var txt = sigAdvice(sg, hold, px);
    if(hold && hold.qty && hold.cost > 0 && px){
      var need = (hold.cost - px) / px * 100;
      txt += ' · 成本 ' + hold.cost.toFixed(3) + '，回本需 ' + (need > 0 ? '+' : '') + need.toFixed(1) + '%';
    }
    setText(advice, txt);
    advice.title = txt + '\n（点击此处可修改该标的持仓）';
  }
}
/* 点击信号面板 → 编辑当前标的持仓（数量@成本，留空=清空） */
function editHolding(){
  var st = activeSt();
  if(!st) return;
  var code = st.cfg.code, name = st.cfg.name;
  var hold = holdingOf(code);
  var cur = hold ? (hold.qty + '@' + hold.cost) : '';
  var s = window.prompt('编辑持仓：' + name + '（' + code + '）\n格式 数量@成本，例如 1000@10.00\n留空表示清空该标的持仓',
    cur);
  if(s === null) return;
  s = String(s).trim();
  if(!s){ delete holdings[code]; saveHoldings(); return; }
  var m = s.match(/^([0-9]*\.?[0-9]+)\s*[@＠]\s*([0-9]*\.?[0-9]+)$/);
  if(!m){ window.alert('格式不对，请用 数量@成本'); return; }
  holdings[code] = { qty:parseFloat(m[1]), cost:parseFloat(m[2]) };
  saveHoldings();
}

/* ==================== 渲染：指标（三组：行情/资金/基本面） ==================== */
function fmtSignedMoney(v){
  return (v === null || v === undefined || isNaN(v)) ? '--' : (v > 0 ? '+' : '') + fmtMoney(v) + '元';
}
/* ==================== 明日涨跌停 ====================
   明日涨跌停 = 今日收盘价（盘中为最新价）× (1 ± 幅动限制)，四舍五入到分。
   幅度优先由今日交易所涨停价 / 昨收反推，可自动覆盖 ST、创业板、科创板、北交所与 ETF；
   今日涨跌停价缺失时按板块规则估算。 */
function roundPrice(v){ return Math.round((v + Number.EPSILON) * 100) / 100; }
/* 涨停价反推的幅度会有四舍五入误差，贴近常见档位时归正，展示更直观 */
function snapLimitPct(p){
  var known = [0.05, 0.10, 0.20, 0.30];
  for(var i = 0; i < known.length; i++){
    if(Math.abs(p - known[i]) < 0.004) return known[i];
  }
  return p;
}
function boardLimitPct(code, name){
  if(/^(4|8|92)/.test(code)) return 0.30;       /* 北交所 */
  if(/^(688|689)/.test(code)) return 0.20;       /* 科创板 */
  if(/^(300|301)/.test(code)) return 0.20;       /* 创业板 */
  if(/ST/i.test(name || '')) return 0.05;        /* 主板 ST */
  return 0.10;                                    /* 主板 */
}
function tomorrowLimits(st){
  var q = st && st.quote;
  if(!q) return null;
  var px = num(q.f43), pre = num(q.f60);
  if(px === null || px <= 0) return null;
  var lu = num(q.f51), ld = num(q.f52);
  var upPct = null, downPct = null;
  if(pre > 0 && lu && ld && lu >= px && ld <= px){
    var a = lu / pre - 1, b = 1 - ld / pre;
    if(a > 0.01 && a < 0.5 && b > 0.01 && b < 0.5){ upPct = snapLimitPct(a); downPct = snapLimitPct(b); }
  }
  var byRule = false;
  if(upPct === null){
    var p = boardLimitPct(st.cfg.code, st.cfg.name);
    upPct = p; downPct = p; byRule = true;
  }
  var up = roundPrice(px * (1 + upPct)), down = roundPrice(px * (1 - downPct));
  if(!(up > px) || !(down < px) || down <= 0) return null;
  /* 今日价格在今日涨跌停区间中的位置（0=跌停 100=涨停） */
  var todayPos = (lu && ld && lu > ld) ? Math.max(0, Math.min(100, (px - ld) / (lu - ld) * 100)) : null;
  return { up:up, down:down, upPct:upPct * 100, downPct:downPct * 100, close:px, todayPos:todayPos, byRule:byRule };
}
function updateLimitStrip(st){
  var e = cardEls;
  if(!e || !e.tomUp) return;
  var L = tomorrowLimits(st);
  if(!L){
    setText(e.tomUp, '--'); setText(e.tomDown, '--');
    setText(e.tomUpDist, '--'); setText(e.tomDownDist, '--');
    if(e.lsMarker){ e.lsMarker.style.left = '50%'; e.lsMarker.style.opacity = '0'; }
    setText(e.lsNote, '暂无涨跌停数据');
    return;
  }
  setText(e.tomUp, L.up.toFixed(2));
  setText(e.tomDown, L.down.toFixed(2));
  setText(e.tomUpDist, '+' + L.upPct.toFixed(2) + '%');
  setText(e.tomDownDist, '-' + L.downPct.toFixed(2) + '%');
  if(e.lsMarker){
    e.lsMarker.style.left = (L.todayPos === null ? 50 : L.todayPos).toFixed(1) + '%';
    e.lsMarker.style.opacity = L.todayPos === null ? '0' : '1';
  }
  var note = '按现价 ' + L.close.toFixed(2) + ' 推算';
  if(L.todayPos !== null) note += ' · 今日区间 ' + L.todayPos.toFixed(0) + '%';
  if(L.byRule) note += ' · 按板块规则估算';
  setText(e.lsNote, note);
}
/* ==================== 集合竞价面板 ====================
   优先用当日快照（09:15-09:30 采集或逐笔回填）；未采集时只给开盘价与竞价涨幅。 */
function updateAuction(st){
  var e = cardEls;
  if(!e || !e.aucPrice) return;
  var q = st.quote;
  var rec = auctionOfToday(st.cfg.code);
  var pre = (rec && rec.pre) ? rec.pre : (q ? num(q.f60) : null);
  var px = rec ? rec.p : (q ? num(q.f46) : null);
  var pct = (px && pre) ? (px - pre) / pre * 100 : null;
  var vol = rec ? rec.vol : null, amt = rec ? rec.amt : null;
  var turn = null;
  if(vol && q){
    var fcap = num(q.f117), cur = num(q.f43);
    var shares = (fcap && cur) ? fcap / cur : null;      /* 流通股本(股) */
    if(shares) turn = vol * 100 / shares * 100;
  }
  var prev = auctionOfPrev(st.cfg.code);
  var vs = (amt && prev && prev.rec.amt) ? (amt / prev.rec.amt - 1) * 100 : null;
  function put(el, txt, cls){ if(!el) return; setText(el, txt); setCls(el, cls || ''); }
  put(e.aucPrice, px ? fmt(px) : '--', (px && pre) ? clsOf(px, pre) : '');
  put(e.aucPct, pct === null ? '--' : fmtPct(pct), pct === null ? '' : clsOf(pct, 0));
  put(e.aucTurn, turn === null ? '--' : (turn < 0.01 ? turn.toFixed(3) : turn.toFixed(2)) + '%', '');
  put(e.aucVol, vol ? fmtVol(vol) : '--', '');
  put(e.aucAmt, amt ? fmtMoney(amt) + '元' : '--', '');
  put(e.aucVs, vs === null ? '--' : fmtPct(vs), vs === null ? '' : clsOf(vs, 0));
  if(auctionRunning()){
    setText(e.aucHint, '竞价中');
    e.aucPanel && (e.aucPanel.title = '竞价撮合中 · 每 3 秒刷新 · 09:25 后为最终撮合结果');
  } else if(rec){
    setText(e.aucHint, '已采集');
    e.aucPanel && (e.aucPanel.title = (rec.src === 'tick' ? '逐笔回补 ' : '快照 ') + (rec.t || '') +
      (prev ? ' · 对比 ' + prev.day.slice(5) : ''));
  } else {
    setText(e.aucHint, '未采集');
    e.aucPanel && (e.aucPanel.title = '今日未采集：开盘前 09:15-09:30 打开页面即可采集');
  }
}
/* ==================== 个股所属板块 ====================
   东财 slist 返回该股票所属行业 / 概念 / 地域板块及实时涨跌，点击可打开对应板块成分股。 */
function renderStockSectors(st){
  var el = cardEls && cardEls.stockSectors;
  if(!el) return;
  var list = st && st.boards;
  var html;
  if(!list){
    html = '<span class="ss-label">所属板块</span><span class="ss-empty">加载中…</span>';
  } else if(!list.length){
    html = '<span class="ss-label">所属板块</span><span class="ss-empty">暂无板块归属数据</span>';
  } else {
    /* 过滤 融资融券 / 沪深300 / 沪股通 等宽基与通道类归属，只保留行业与题材板块 */
    var kept = list;
    if(typeof MK_CON_BAD !== 'undefined'){
      var fl = list.filter(function(b){ return !MK_CON_BAD.test(b.name); });
      if(fl.length) kept = fl;
    }
    var sorted = kept.slice().sort(function(a, b){ return (b.pct || 0) - (a.pct || 0); });
    html = '<span class="ss-label">所属板块</span>' + sorted.slice(0, 10).map(function(b){
      return '<span class="ss-chip" data-board="' + esc(b.name) + '" title="点击查看 ' + esc(b.name) + ' 板块成分股">' +
        esc(b.name) + ' <em class="' + clsOf(b.pct, 0) + '">' + fmtPct(b.pct) + '</em></span>';
    }).join('') + (sorted.length > 10 ? '<span class="ss-more">+' + (sorted.length - 10) + '</span>' : '');
  }
  mkSetHTML(el, html);
}
function ensureStockBoards(st){
  if(!st || st.boards) return;
  var day = todayStr(), now = Date.now();
  if(st.boardsDay === day && st.boardsAt && now - st.boardsAt < 3600000) return;
  st.boardsDay = day; st.boardsAt = now;
  fetchStockBoards(st.cfg.secid).then(function(list){
    st.boards = list || [];
    if(activeCode === st.cfg.code) markDirty('ind:' + st.cfg.code);
  }).catch(function(){
    st.boards = [];
    if(activeCode === st.cfg.code) markDirty('ind:' + st.cfg.code);
  });
}
function updateIndicators(st){
  updateAuction(st);
  renderStockSectors(st);
  var q = st.quote, e = cardEls;
  if(!q) return;
  var pre = num(q.f60);
  var qs = function(el, txt, cls){
    if(!el) return;
    setText(el, txt);
    el.className = cls || '';
  };
  /* —— 头部核心行情条 —— */
  var qOpen = num(q.f46), qHi = num(q.f44), qLo = num(q.f45);
  qs(e.qsOpen, fmt(qOpen), clsOf(qOpen, pre));
  qs(e.qsHigh, fmt(qHi), clsOf(qHi, pre));
  qs(e.qsLow, fmt(qLo), clsOf(qLo, pre));
  qs(e.qsVol, fmtVolShort(num(q.f47)) + '手', '');
  qs(e.qsAmt, fmtMoney(num(q.f48)), '');
  qs(e.qsTurn, fmt(num(q.f168)) + '%', '');
  qs(e.qsVr, fmt(num(q.f50)), '');
  var set = function(key, text, cls){
    var n = e['ind_' + key];
    if(!n) return;
    setText(n, text);
    setCls(n, 'v' + (cls ? ' ' + cls : ''));
  };
  /* —— 行情组 —— */
  set('open', fmt(num(q.f46)), clsOf(num(q.f46), pre));
  set('high', fmt(num(q.f44)), clsOf(num(q.f44), pre));
  set('low', fmt(num(q.f45)), clsOf(num(q.f45), pre));
  set('preClose', fmt(pre));
  var vol = num(q.f47), amt = num(q.f48);
  set('vol', fmtVol(vol));
  set('amount', fmtMoney(amt) + '元');
  set('turnover', fmt(num(q.f168)) + '%');
  set('volRatio', fmt(num(q.f50)));
  set('amplitude', fmt(num(q.f171)) + '%');
  set('limitUp', fmt(num(q.f51)), 'up');
  set('limitDown', fmt(num(q.f52)), 'down');
  set('avgPrice', fmt((vol && amt && vol > 0) ? amt / (vol * 100) : null));
  set('outVol', q._out == null ? '--' : fmtVol(q._out), 'up');
  set('inVol', q._in == null ? '--' : fmtVol(q._in), 'down');
  if(st.bid && st.bid.bids && st.bid.asks){
    var bs = 0, as = 0;
    st.bid.bids.forEach(function(x){ if(x.vol) bs += x.vol; });
    st.bid.asks.forEach(function(x){ if(x.vol) as += x.vol; });
    var tot = bs + as, wc = bs - as;
    var wb = tot > 0 ? wc / tot * 100 : null;
    set('weiBi', wb === null ? '--' : (wb > 0 ? '+' : '') + wb.toFixed(1) + '%', wb === null ? '' : clsOf(wb, 0));
    set('weiCha', tot > 0 ? (wc > 0 ? '+' : '') + wc + '手' : '--', tot > 0 ? clsOf(wc, 0) : '');
  } else {
    set('weiBi', '--'); set('weiCha', '--');
  }
  /* —— 资金组（优先"实时合成"：东财全天基线 + 腾讯逐笔增量，3 秒级刷新）—— */
  var lfv = liveFlowView(st);
  var fm = lfv || st.fflow;
  if(fm){
    set('flowMain', fmtSignedMoney(fm.main), clsOf(fm.main, 0));
    set('flowHuge', fmtSignedMoney(fm.huge), clsOf(fm.huge, 0));
    set('flowBig', fmtSignedMoney(fm.big), clsOf(fm.big, 0));
    set('flowMid', fmtSignedMoney(fm.mid), clsOf(fm.mid, 0));
    set('flowSmall', fmtSignedMoney(fm.small), clsOf(fm.small, 0));
    var fr = (fm.main !== null && amt && amt > 0) ? fm.main / amt * 100 : null;
    set('flowRatio', fr === null ? '--' : (fr > 0 ? '+' : '') + fr.toFixed(2) + '%', fr === null ? '' : clsOf(fr, 0));
    var fmEl = cardEls && cardEls.ind_flowMain;
    if(fmEl){
      fmEl.title = lfv
        ? (lfv.full ? '实时合成：东财全天基线 + 腾讯逐笔增量（每 3 秒更新）'
                    : '腾讯逐笔实时统计（自打开页面起，未取得全天基线）')
        : '数据时间 ' + ((st.fflow && st.fflow.time) || '').slice(11);
    }
  } else {
    ['flowMain','flowHuge','flowBig','flowMid','flowSmall','flowRatio'].forEach(function(k){ set(k, '--'); });
  }
  var oir = (q._out != null && q._in) ? q._out / q._in : null;
  set('outInRatio', oir === null ? '--' : oir.toFixed(2), oir === null ? '' : clsOf(oir, 1));
  var ks = klineStats(st.kCache && st.kCache.day);
  set('p5',  ks && ks.p5  !== null ? fmtPct(ks.p5)  : '--', ks && ks.p5  !== null ? clsOf(ks.p5, 0)  : '');
  set('p20', ks && ks.p20 !== null ? fmtPct(ks.p20) : '--', ks && ks.p20 !== null ? clsOf(ks.p20, 0) : '');
  set('p60', ks && ks.p60 !== null ? fmtPct(ks.p60) : '--', ks && ks.p60 !== null ? clsOf(ks.p60, 0) : '');
  /* —— 52周位置 —— */
  var cur = num(q.f43), fd = st.fund || {};
  var w52h = fd.w52h != null ? fd.w52h : null, w52l = fd.w52l != null ? fd.w52l : null;
  set('w52h', w52h != null ? fmt(w52h) : '--');
  set('w52l', w52l != null ? fmt(w52l) : '--');
  var d52h = (cur && w52h) ? (cur - w52h) / w52h * 100 : null;
  var d52l = (cur && w52l) ? (cur - w52l) / w52l * 100 : null;
  set('dist52h', d52h === null ? '--' : fmtPct(d52h), d52h === null ? '' : 'down');
  set('dist52l', d52l === null ? '--' : fmtPct(d52l), d52l === null ? '' : 'up');
  /* —— 基本面组 —— */
  set('pe', fmt(num(q.f162), 2));
  set('peT', fd.peT != null ? fmt(fd.peT) : '--');
  set('pb', fmt(num(q.f167), 2));
  set('eps', fd.eps != null ? fmt(fd.eps, 3) + '元' : '--');
  set('bps', fd.bps != null ? fmt(fd.bps, 2) + '元' : '--');
  set('roe', fd.roe != null ? fmt(fd.roe) + '%' : '--');
  set('netProfit', fd.netProfit != null ? fmtMoney(fd.netProfit) + '元' : '--');
  set('netProfitYoy', fd.netProfitYoy != null ? fmtPct(fd.netProfitYoy) : '--', fd.netProfitYoy != null ? clsOf(fd.netProfitYoy, 0) : '');
  set('revenue', fd.revenue != null ? fmtMoney(fd.revenue) + '元' : '--');
  set('revenueYoy', fd.revenueYoy != null ? fmtPct(fd.revenueYoy) : '--', fd.revenueYoy != null ? clsOf(fd.revenueYoy, 0) : '');
  set('grossMargin', fd.grossMargin != null ? fmt(fd.grossMargin) + '%' : '--');
  set('netMargin', fd.netMargin != null ? fmt(fd.netMargin) + '%' : '--');
  set('debtRatio', fd.debtRatio != null ? fmt(fd.debtRatio) + '%' : '--');
  set('mktCap', fmtMoney(num(q.f116)) + '元');
  set('floatCap', fmtMoney(num(q.f117)) + '元');
  /* —— 两融组（交易所 T-1 数据） —— */
  var mg = st.margin;
  if(mg){
    var mv = function(v){ return (v === null || v === undefined) ? '--' : fmtMoney(v) + '元'; };
    var sv = function(v){ return (v === null || v === undefined) ? '--' : (v > 0 ? '+' : (v < 0 ? '-' : '')) + fmtMoney(Math.abs(v)) + '元'; };
    set('mRzye', mv(mg.RZYE));
    set('mRzmre', mv(mg.RZMRE));
    set('mRzjme', sv(mg.RZJME), mg.RZJME == null ? '' : clsOf(mg.RZJME, 0));
    set('mRqye', mv(mg.RQYE));
    set('mRqyl', mg.RQYL == null ? '--' : (mg.RQYL >= 1e8 ? (mg.RQYL / 1e8).toFixed(2) + '亿股' : (mg.RQYL / 1e4).toFixed(2) + '万股'));
    set('mRzrqye', mv(mg.RZRQYE));
    set('mRzyezb', mg.RZYEZB == null ? '--' : mg.RZYEZB.toFixed(2) + '%');
    set('mFinGr', mg.FIN_BALANCE_GR == null ? '--' : fmtPct(mg.FIN_BALANCE_GR), mg.FIN_BALANCE_GR == null ? '' : clsOf(mg.FIN_BALANCE_GR, 0));
    set('mRzmre5d', mv(mg.RZMRE5D));
    set('mRzjme5d', sv(mg.RZJME5D), mg.RZJME5D == null ? '' : clsOf(mg.RZJME5D, 0));
    set('mRzjme10d', sv(mg.RZJME10D), mg.RZJME10D == null ? '' : clsOf(mg.RZJME10D, 0));
    set('mDate', (mg.DATE || '').slice(0, 10) || '--');
  } else {
    ['mRzye','mRzmre','mRzjme','mRqye','mRqyl','mRzrqye','mRzyezb','mFinGr','mRzmre5d','mRzjme5d','mRzjme10d'].forEach(function(k){ set(k, '--'); });
    set('mDate', st.marginDay ? '无两融数据' : '加载中…');
  }
  /* —— ETF 组（ETF / LOF 行情自带 _etf） —— */
  var et = q._etf;
  if(et){
    var prem = et.prem != null ? et.prem : ((et.iopv && cur) ? (cur - et.iopv) / et.iopv * 100 : null);
    set('eIopv', et.iopv ? fmt(et.iopv, 3) : '--');
    set('ePrem', prem == null ? '--' : fmtPct(prem), prem == null ? '' : clsOf(prem, 0));
    set('eNav', et.nav ? fmt(et.nav, 4) : '--');
    set('eShare', et.share ? (et.share / 1e8).toFixed(2) + '亿份' : '--');
    set('eScale', et.scale ? et.scale.toFixed(2) + '亿元' : '--');
    set('eArb', prem == null ? '--' : (prem > 0.1 ? '溢价 · 可申购套利' : (prem < -0.1 ? '折价 · 可赎回套利' : '贴近净值')));
  }
  /* 时间 */
  if(e.ind_time) setText(e.ind_time, clockStr());
  /* 明日涨跌停 */
  updateLimitStrip(st);
}

/* ==================== 渲染：五档 ==================== */
/* 骨架只建一次：卖五→卖一，分隔线，买一→买五 */
function buildBidsSkeleton(st){
  var box = cardEls.bids;
  if(!box) return;
  var labels = ['卖五','卖四','卖三','卖二','卖一','__sep__','买一','买二','买三','买四','买五'];
  var frag = document.createDocumentFragment();
  bidRefs = [];
  labels.forEach(function(lb){
    if(lb === '__sep__'){
      var sep = document.createElement('div');
      sep.className = 'bid-sep';
      bidSep = sep;
      frag.appendChild(sep);
      return;
    }
    var row = document.createElement('div');
    row.className = 'bid-row';
    var bl = document.createElement('span'); bl.className = 'bl'; bl.textContent = lb;
    var bp = document.createElement('span'); bp.className = 'bp flat'; bp.textContent = '--';
    var bv = document.createElement('span'); bv.className = 'bv'; bv.textContent = '--';
    var bar = document.createElement('div'); bar.className = 'bid-bar';
    row.appendChild(bl); row.appendChild(bp); row.appendChild(bv); row.appendChild(bar);
    frag.appendChild(row);
    bidRefs.push({ row:row, p:bp, v:bv, bar:bar, side:(lb.charAt(0) === '买' ? 'up' : 'down'), w:-1 });
  });
  box.innerHTML = '';
  box.appendChild(frag);
}
function updateBids(st){
  var e = cardEls, b = st.bid;
  if(!b || !bidRefs) return;
  var q = st.quote || {};
  var pre = num(q.f60), px = num(q.f43), lu = num(q.f51), ld = num(q.f52);
  var atUp = px !== null && lu !== null && Math.abs(px - lu) < 0.005;
  var atDown = px !== null && ld !== null && Math.abs(px - ld) < 0.005;
  /* 涨跌停封板提示：盘口一侧全空是正常状态，不再显示成 0.00 */
  if(e.bidState){
    if(atUp){
      var sv = (b.bids[0] && b.bids[0].vol) || 0;
      e.bidState.className = 'bid-state show up';
      e.bidState.innerHTML = '<b>涨停封板</b><span>买一 ' + fmtVolShort(sv) + '手 · 封单约 ' + fmtAmountShort(sv * 100 * (px || 0)) + '元</span>';
    } else if(atDown){
      var sv2 = (b.asks[0] && b.asks[0].vol) || 0;
      e.bidState.className = 'bid-state show down';
      e.bidState.innerHTML = '<b>跌停封板</b><span>卖一 ' + fmtVolShort(sv2) + '手 · 封单约 ' + fmtAmountShort(sv2 * 100 * (px || 0)) + '元</span>';
    } else {
      e.bidState.className = 'bid-state';
      e.bidState.innerHTML = '';
    }
  }
  var allVol = [1];
  b.asks.forEach(function(x){ if(x.vol) allVol.push(x.vol); });
  b.bids.forEach(function(x){ if(x.vol) allVol.push(x.vol); });
  var maxVol = Math.max.apply(null, allVol);
  /* 封板时隐藏空的一侧，避免整列 0.00 占空间 */
  if(bidSep) bidSep.style.display = (atUp || atDown) ? 'none' : '';
  var seq = [], i;
  for(i = 4; i >= 0; i--) seq.push(b.asks[i]);   /* 卖五→卖一 */
  for(i = 0; i < 5; i++) seq.push(b.bids[i]);    /* 买一→买五 */
  for(var k = 0; k < 10; k++){
    var ref = bidRefs[k], d = seq[k];
    var sealed = (atUp && ref.side === 'down') || (atDown && ref.side === 'up');
    if(ref.row){
      ref.row.style.display = sealed ? 'none' : '';
      ref.row.classList.toggle('seal', (atUp && k === 5) || (atDown && k === 4));
    }
    var empty = !d || d.price === null || d.price === undefined || !(d.price > 0);
    if(empty){
      setText(ref.p, '—'); setCls(ref.p, 'bp flat');
      setText(ref.v, sealed ? '封板' : '—');
      if(ref.w !== 0){ ref.w = 0; ref.bar.style.width = '0%'; }
      continue;
    }
    setText(ref.p, fmt(d.price));
    setCls(ref.p, 'bp ' + clsOf(d.price, pre));
    var vol = d.vol;
    setText(ref.v, (vol === null || vol === undefined) ? '—' : fmtVolShort(vol));
    if(ref.v) ref.v.title = (vol === null || vol === undefined) ? '' : (vol + ' 手');
    var w = Math.max(2, Math.round((vol || 0) / maxVol * 100));
    if(ref.w !== w){
      ref.w = w;
      ref.bar.style.width = w + '%';
      ref.bar.style.background = ref.side === 'up' ? 'rgba(229,67,45,.17)' : 'rgba(14,159,92,.17)';
    }
  }
  if(e.bidTime && b.time && b.time.length >= 14){
    setText(e.bidTime, '源时间 ' + b.time.slice(8,10) + ':' + b.time.slice(10,12) + ':' + b.time.slice(12,14));
  }
}

/* ==================== 渲染：成交明细（增量更新，保持滚动位置） ==================== */
function makeDetailRow(x, pre){
  var row = document.createElement('div');
  row.className = 'dt-row';
  var c = clsOf(x.price, pre);
  var dirTxt = x.dir === 2 ? '买' : (x.dir === 1 ? '卖' : '竞');
  var dirCls = x.dir === 2 ? 'buy' : (x.dir === 1 ? 'sell' : 'neu');
  row.innerHTML = '<span class="dt-time">' + x.t + '</span>' +
    '<span class="dt-price ' + c + '">' + fmt(x.price) + '</span>' +
    '<span class="dt-vol">' + (x.vol === null || x.vol === undefined ? '--' : x.vol) + '</span>' +
    '<span class="dt-dir ' + dirCls + '">' + dirTxt + '</span>';
  return row;
}
function updateDetails(st){
  var e = cardEls;
  if(!e.details || !st.details) return;
  var pre = st.quote ? num(st.quote.f60) : null;
  var rows = st.details.slice(0, 60);
  if(!rows.length){
    if(e.details.__empty !== 1){
      e.details.innerHTML = '<div class="detail-empty">暂无成交数据</div>';
      e.details.__empty = 1;
    }
    return;
  }
  var list = e.details;
  var keyOf = detailKey;
  var oldKeys = st.renderedKeys || [];
  var newKeys = rows.map(keyOf);
  var anchorIdx = (oldKeys.length && list.children.length && !e.details.__empty) ? newKeys.indexOf(oldKeys[0]) : -1;
  if(anchorIdx === -1){
    /* 无法增量（首屏 / 窗口整体替换）→ 全量重建 */
    e.details.__empty = 0;
    list.innerHTML = '';
    var frag = document.createDocumentFragment();
    for(var i = 0; i < rows.length; i++) frag.appendChild(makeDetailRow(rows[i], pre));
    list.appendChild(frag);
  } else {
    /* 顶部新增若干行（滚动锚定由浏览器接管，不跳动） */
    for(var j = anchorIdx - 1; j >= 0; j--){
      list.insertBefore(makeDetailRow(rows[j], pre), list.firstChild);
    }
    while(list.children.length > rows.length) list.removeChild(list.lastChild);
  }
  st.renderedKeys = newKeys;
}

/* ==================== 渲染：提醒记录面板 ==================== */
function updateAlertPane(st){
  var e = cardEls;
  if(!e || !e.alertBadge) return;
  var unread = st.alertUnread || 0;
  if(unread > 0){ e.alertBadge.style.display = ''; setText(e.alertBadge, String(unread)); }
  else e.alertBadge.style.display = 'none';
  if(ui.pane !== 'al' || !e.alertList) return;
  var arr = alertHist[st.cfg.code] || [];
  if(!arr.length){
    if(e.alertList.__empty !== 1){
      e.alertList.innerHTML = '<div class="alert-empty">暂无提醒 · 大单 / 主力异动将实时弹出并记录于此</div>';
      e.alertList.__empty = 1;
    }
    return;
  }
  e.alertList.__empty = 0;
  e.alertList.innerHTML = arr.slice(0, 120).map(function(x){
    var tm = TOAST_TAG[x.type] || ['提醒', 'buy'];
    return '<div class="alert-row"><span class="a-time">' + x.t + '</span>' +
      '<span class="a-tag ' + tm[1] + '">' + tm[0] + '</span>' +
      '<span class="a-text">' + x.text + '</span></div>';
  }).join('');
}
function syncCfgUI(){
  if(cardEls && cardEls.cfgBig){
    var ac = alertCfgOf(activeSt());
    cardEls.cfgBig.value = String(ac.big);
    cardEls.cfgMain.value = String(ac.main);
    if(cardEls.cfgMute){
      var m = stockMuted(activeSt());
      cardEls.cfgMute.textContent = m ? '取消静音' : '静音 2 小时';
      cardEls.cfgMute.className = 'alert-mute' + (m ? ' on' : '');
      cardEls.cfgMute.title = m ? '该股提醒已静音，点击恢复' : '该股大单/资金/关键位提醒静音 2 小时';
    }
  }
}

/* ==================== 资讯面板（新闻 + 公告，JSONP 直连东财） ==================== */
var newsCache = {};   /* code -> { items, at } */
function tickNews(){
  var st = activeSt();
  var code = st.cfg.code;
  var cached = newsCache[code];
  if(cached && Date.now() - cached.at < 55000){ renderNews(); return; }
  if(cached) renderNews();   /* 有旧数据先显示，同时后台刷新 */
  var name = st.cfg.name;
  var newsUrl = 'https://search-api-web.eastmoney.com/search/jsonp?param=' + encodeURIComponent(JSON.stringify({
    uid:'', keyword:name, type:['cmsArticleWebOld'], client:'web', clientType:'web', clientVersion:'curr',
    param:{ cmsArticleWebOld:{ searchScope:'default', sort:'time', pageIndex:1, pageSize:10, preTag:'', postTag:'' } }
  }));
  var annUrl = 'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=8&page_index=1&ann_type=A&client_source=web&stock_list=' + code;
  Promise.all([
    jsonp(newsUrl).catch(function(){ return null; }),
    jsonp(annUrl).catch(function(){ return null; })
  ]).then(function(res){
    var items = [];
    var news = res[0] && res[0].result && res[0].result.cmsArticleWebOld;
    if(news) news.forEach(function(x){
      items.push({ t:'news', title:x.title, time:(x.date || '').slice(0, 16), src:x.mediaName || '', url:x.url });
    });
    var anns = res[1] && res[1].data && res[1].data.list;
    if(anns) anns.forEach(function(x){
      items.push({ t:'ann', title:x.title, time:(x.notice_date || '').slice(0, 10), src:'交易所公告',
        url:'https://data.eastmoney.com/notices/detail/' + code + '/' + x.art_code + '.html' });
    });
    items.sort(function(a, b){ return (b.time || '').localeCompare(a.time || ''); });
    if(items.length) newsCache[code] = { items:items.slice(0, 30), at: Date.now() };
    renderNews();
  });
}
function renderNews(){
  if(ui.pane !== 'news' || !cardEls || !cardEls.newsList) return;
  var st = activeSt();
  var cached = newsCache[st.cfg.code];
  if(!cached || !cached.items.length) return;   /* 保持占位 */
  cardEls.newsList.innerHTML = cached.items.map(function(x){
    return '<div class="news-row" data-url="' + esc(x.url) + '">' +
      '<span class="n-tag' + (x.t === 'ann' ? ' ann' : '') + '">' + (x.t === 'ann' ? '公告' : '资讯') + '</span>' +
      '<div class="n-body"><div class="n-title">' + esc(x.title) + '</div>' +
      '<div class="n-sub">' + esc(x.src) + (x.time ? ' · ' + esc(x.time) : '') + '</div></div></div>';
  }).join('');
}

/* ==================== 股吧弹层（iframe 直嵌东财股吧页，实时同步） ==================== */
function openGuba(){
  var st = activeSt();
  $('#gubaTitle').textContent = st.cfg.name + '（' + st.cfg.code + '）股吧';
  $('#gubaFrame').src = 'https://guba.eastmoney.com/list,' + st.cfg.code + '.html';
  $('#gubaModal').classList.add('show');
}
function closeGuba(){
  $('#gubaModal').classList.remove('show');
  setTimeout(function(){ try{ $('#gubaFrame').src = 'about:blank'; }catch(e){} }, 250);
}
