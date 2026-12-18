/* ==================== 初始化 ==================== */
function init(){
  buildIndexBar();
  /* 详情卡（单卡复用，切换股票时更新内部数据） */
  var detail = $('#detail');
  var card = buildCard(activeSt());
  detail.appendChild(card);
  bindKlineHoverY(activeSt());
  updateIdentity(activeSt());
  drawStock(activeSt());       /* 首屏立即绘制占位，避免空白画布 */
  updateAlertPane(activeSt()); /* 恢复当日提醒记录与未读角标 */
  /* 自选股侧栏 */
  renderSideList();
  bindSide();
  bindAddUI();
  /* 账户总览（现金 / 持仓市值 / 距目标） */
  bindAccountPanel();
  updateAccountPanel();
  bindDataBackup();           /* 导出 / 导入本机数据 */
  bindDiag();                 /* 诊断信息 */
  if(navigator.storage && navigator.storage.persist){
    try{ navigator.storage.persist().catch(function(){}); }catch(e){}
  }
  bindMainNav();              /* 盯盘 / 大盘 视图切换 */
  mkBindHover();              /* 大盘图表游标 */
  bindWheel();
  bindChartZoom();
  bindGlobalKDrag();
  /* 股吧弹层 */
  $('#gubaClose').addEventListener('click', closeGuba);
  $('#gubaReload').addEventListener('click', function(){
    var f = $('#gubaFrame');
    var src = f.src;
    f.src = 'about:blank';
    setTimeout(function(){ f.src = src; }, 80);
  });
  $('#gubaModal').addEventListener('click', function(ev){ if(ev.target === this) closeGuba(); });
  syncCfgUI();                /* 恢复提醒阈值设置 */
  bindWatchUI();              /* 低频模式 / 关键位提醒 */
  syncWatchUI();
  seedAlertBadge();           /* 今日提醒未读数 */
  updateStatusBar();
  rollTitle();                /* 标题轮播初始化 */
  /* 首屏全量拉取 */
  tickFast();
  tickTrends();
  tickDetails();
  ensureSignalData(activeSt());      /* 日K+周K+分钟周期（多周期超买超卖） */
  if(ui.klt !== 'day') ensureKlineData(activeSt(), ui.klt);
  tickFFlow();
  tickFund();
  ensureStockBoards(activeSt());
  startClock();
}

if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
