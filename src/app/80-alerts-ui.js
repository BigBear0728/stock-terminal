/* ==================== 提醒面板 UI ==================== */
var watchPanelOpen = false;
function renderWatchLevels(){
  var box = $('#wpLevels');
  if(!box) return;
  var st = activeSt();
  if(!st){ box.innerHTML = '<div class="wp-empty">无数据</div>'; return; }
  var px = st.quote ? num(st.quote.f43) : null;
  var lv = autoKeyLevels(st);
  if(!lv.length){ box.innerHTML = '<div class="wp-empty">等待日K数据…</div>'; return; }
  var h = '';
  for(var i = 0; i < lv.length; i++){
    var L = lv[i];
    var cls = (px && px < L.p) ? 'down' : 'up';
    var gap = px ? ((L.p / px - 1) * 100) : 0;
    h += '<div class="wp-lv ' + cls + '"><b>' + L.p.toFixed(2) + '</b><i>' + L.t + '</i><em>' +
         (gap >= 0 ? '+' : '') + gap.toFixed(1) + '%</em></div>';
  }
  box.innerHTML = h;
  renderCustomLevels();
}
function renderCustomLevels(){
  var box = $('#wpCustom');
  if(!box) return;
  var st = activeSt();
  if(!st){ box.innerHTML = '<div class="wp-empty">无数据</div>'; return; }
  var px = st.quote ? num(st.quote.f43) : null;
  var arr = (watchCfg.custom || {})[st.cfg.code] || [];
  if(!arr.length){ box.innerHTML = '<div class="wp-empty">还没有价位 · 在下面添加</div>'; return; }
  var h = '';
  for(var i = 0; i < arr.length; i++){
    var L = arr[i];
    var cls = (px && px < L.p) ? 'down' : 'up';
    var gap = px ? ((L.p / px - 1) * 100) : 0;
    h += '<div class="wp-lv custom ' + cls + '"><b>' + L.p.toFixed(2) + '</b><i>' + (L.t || '我的价位') + '</i>' +
         '<em>' + (gap >= 0 ? '+' : '') + gap.toFixed(1) + '%</em>' +
         '<span class="wp-del" data-del="' + i + '" title="删除">✕</span></div>';
  }
  box.innerHTML = h;
}
/* 今日提醒汇总（跨股票） */
function renderAlertHistory(){
  var box = $('#wpHist');
  if(!box) return;
  var items = [];
  for(var code in alertHist){
    var arr = alertHist[code] || [];
    var nm = positionName(code);
    for(var i = 0; i < arr.length; i++){
      if(arr[i]) items.push({ code:code, name:nm, rec:arr[i] });
    }
  }
  items.sort(function(a, b){ return a.rec.t < b.rec.t ? 1 : (a.rec.t > b.rec.t ? -1 : 0); });
  if(!items.length){ box.innerHTML = '<div class="wp-empty">暂无提醒</div>'; return; }
  box.innerHTML = items.slice(0, 80).map(function(it){
    var tag = TOAST_TAG[it.rec.type] || ['提醒', ''];
    var cls = tag[1] === 'sell' ? 'sell' : (tag[1] === 'buy' ? 'buy' : 'neu');
    return '<div class="wp-hrow" data-code="' + it.code + '"><span class="t">' + it.rec.t + '</span>' +
      '<span class="n">' + esc(it.name) + '</span><span class="tag ' + cls + '">' + tag[0] + '</span>' +
      '<span class="x" title="' + esc(it.rec.text) + '">' + esc(it.rec.text) + '</span></div>';
  }).join('');
}
function syncWatchUI(){
  var lb = $('#lowFreqBtn'), wb = $('#watchCfgBtn');
  if(lb) lb.classList.toggle('on', watchCfg.lowFreq);
  if(wb) wb.classList.toggle('on', watchPanelOpen);
  function tog(sel, on){ var b = $(sel); if(!b) return; b.textContent = on ? '开' : '关'; b.classList.toggle('on', on); }
  tog('#wpLow', watchCfg.lowFreq);
  tog('#wpKey', watchCfg.keyAlert);
  tog('#wpFund', watchCfg.fundAlert);
  tog('#wpHeat', watchCfg.heatAlert);
  tog('#wpLimit', watchCfg.limitAlert);
  tog('#wpVol', watchCfg.volAlert);
  var nb = $('#wpNotify');
  if(nb){
    var perm = window.Notification ? Notification.permission : 'unsupported';
    nb.textContent = perm === 'granted' ? '已开' : (perm === 'denied' ? '被拒' : '授权');
    nb.classList.toggle('on', perm === 'granted');
  }
  var hint = $('#refreshHint');
  if(hint) hint.textContent = watchCfg.lowFreq ? (document.hidden ? '低频 · 5 分钟' : '低频 · 1 分钟') : '每 1 秒刷新';
}
function bindWatchUI(){
  var lb = $('#lowFreqBtn'), wb = $('#watchCfgBtn'), panel = $('#watchPanel');
  if(lb) lb.addEventListener('click', function(){
    watchCfg.lowFreq = !watchCfg.lowFreq;
    saveWatchCfg(); syncWatchUI();
  });
  if(wb) wb.addEventListener('click', function(){
    watchPanelOpen = !watchPanelOpen;
    if(panel) panel.classList.toggle('on', watchPanelOpen);
    if(watchPanelOpen){
      renderWatchLevels();
      renderAlertHistory();
      alertUnread = 0;
      updateAlertBadge();
    }
    syncWatchUI();
  });
  var cl = $('#wpClose');
  if(cl) cl.addEventListener('click', function(){
    watchPanelOpen = false;
    if(panel) panel.classList.remove('on');
    syncWatchUI();
  });
  function bind(sel, key){
    var b = $(sel);
    if(!b) return;
    b.addEventListener('click', function(){
      watchCfg[key] = !watchCfg[key];
      saveWatchCfg(); syncWatchUI();
    });
  }
  bind('#wpLow', 'lowFreq');
  bind('#wpKey', 'keyAlert');
  bind('#wpFund', 'fundAlert');
  bind('#wpHeat', 'heatAlert');
  bind('#wpLimit', 'limitAlert');
  bind('#wpVol', 'volAlert');
  var nb = $('#wpNotify');
  if(nb) nb.addEventListener('click', function(){
    try{
      if(!window.Notification){ alert('当前浏览器不支持系统通知'); return; }
      Notification.requestPermission().then(function(){ syncWatchUI(); });
    }catch(e){}
  });
  /* 自定义关键位：添加 */
  var addBtn = $('#wpAdd');
  if(addBtn) addBtn.addEventListener('click', function(){
    var st = activeSt();
    if(!st) return;
    var pxEl = $('#wpPx'), nmEl = $('#wpName');
    var pv = parseFloat(pxEl.value);
    if(!(pv > 0)){ alert('请输入有效价格'); return; }
    var m = watchCfg.custom || (watchCfg.custom = {});
    var arr = m[st.cfg.code] || (m[st.cfg.code] = []);
    for(var i = 0; i < arr.length; i++){
      if(Math.abs(arr[i].p - pv) < 0.005){ alert('这个价位已经在列表里了'); return; }
    }
    arr.push({ p:pv, t:(nmEl.value || '').trim() || '我的价位' });
    saveWatchCfg();
    pxEl.value = ''; nmEl.value = '';
    renderCustomLevels();
    renderWatchLevels();
    try{ if(window.DP_PET_SYNC && window.DP_PET_SYNC.tick) window.DP_PET_SYNC.tick(); }catch(e){}
  });
  /* 自定义关键位：删除（事件委托） */
  var cBox = $('#wpCustom');
  if(cBox) cBox.addEventListener('click', function(ev){
    var del = ev.target.closest('.wp-del');
    if(!del) return;
    var st = activeSt();
    if(!st) return;
    var i = parseInt(del.getAttribute('data-del'), 10);
    var m = watchCfg.custom || {};
    var arr = m[st.cfg.code];
    if(arr && arr[i]){ arr.splice(i, 1); saveWatchCfg(); renderCustomLevels(); renderWatchLevels(); try{ if(window.DP_PET_SYNC && window.DP_PET_SYNC.tick) window.DP_PET_SYNC.tick(); }catch(e){} }
  });
  /* 回车快速添加 */
  var pxIn = $('#wpPx'), nmIn = $('#wpName');
  [pxIn, nmIn].forEach(function(el){
    if(el) el.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); if(addBtn) addBtn.click(); } });
  });
  /* 今日提醒：点击切股 / 清空 */
  var hist = $('#wpHist');
  if(hist) hist.addEventListener('click', function(ev){
    var row = ev.target.closest ? ev.target.closest('.wp-hrow') : null;
    if(!row) return;
    var code = row.getAttribute('data-code');
    for(var i = 0; i < watchlist.length; i++){
      if(watchlist[i].code === code){ switchStock(code); break; }
    }
  });
  var clearBtn = $('#wpClearHist');
  if(clearBtn) clearBtn.addEventListener('click', function(){
    alertHist = {};
    saveAlertHist();
    alertUnread = 0;
    updateAlertBadge();
    renderAlertHistory();
  });
  setInterval(function(){ if(watchPanelOpen) renderWatchLevels(); }, 5000);
}
