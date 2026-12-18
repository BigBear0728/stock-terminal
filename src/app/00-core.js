
(function(){
'use strict';
var APP_VERSION = '2.0.1';

/* 未登录不启动主应用：登录后刷新页面再按账号命名空间加载数据 */
var AUTH = window.DP_AUTH || null;
if(!AUTH || !AUTH.user) return;
/* 按账号隔离本地存储：所有 localStorage 读写自动加上账号前缀 */
var localStorage = (function(real, prefix){
  var p = prefix || '';
  return {
    getItem: function(k){ try{ return real.getItem(p + k); }catch(e){ return null; } },
    setItem: function(k, v){ try{ real.setItem(p + k, v); }catch(e){} },
    removeItem: function(k){ try{ real.removeItem(p + k); }catch(e){} }
  };
})(window.localStorage, AUTH.prefix || '');

/* ==================== 演示默认配置（不含任何个人账户 / 持仓 / 本机信息） ==================== */
var APP_DEFAULTS = {
  watchlist: [
    { code:'600519', name:'贵州茅台', market:'沪市主板' },
    { code:'300750', name:'宁德时代', market:'创业板' },
    { code:'510300', name:'沪深300ETF', market:'沪市ETF' }
  ],
  cash: 100000,
  target: 200000,
  holdings: {},
  presetCustom: {}
};
/* ==================== 配置：自选股（可添加/删除/排序，本地持久化） ==================== */
var WL_KEY = 'dp_watchlist_v1';
var MAX_WL = 30;   /* 自选股上限（腾讯行情单请求限制） */
var DEFAULT_WL = APP_DEFAULTS.watchlist;
function codePrefix(code){
  if(/^(60|68|9|5)/.test(code)) return 'sh';
  if(/^(4|8)/.test(code)) return 'bj';
  return 'sz';
}
function marketName(code){
  if(code.indexOf('68') === 0) return '科创板';
  if(code.indexOf('30') === 0) return '创业板';
  if(/^(4|8)/.test(code)) return '北交所';
  if(code.indexOf('5') === 0) return '沪市ETF';
  return codePrefix(code) === 'sh' ? '沪市主板' : '深市主板';
}
/* ETF / LOF：沪市 5 开头，深市 15x / 16x / 18x */
function isEtfCode(code){
  return /^5\d{5}$/.test(code) || /^1[568]\d{4}$/.test(code);
}
function normStock(s){
  var pre = codePrefix(s.code);
  return { code:s.code, name:s.name, market:s.market || marketName(s.code),
           tx:pre + s.code, secid:(pre === 'sh' ? '1.' : '0.') + s.code };
}
var watchlist = (function(){
  try{
    var raw = JSON.parse(localStorage.getItem(WL_KEY));
    if(raw && raw.length) return raw.map(normStock);
  }catch(e){}
  return DEFAULT_WL.map(normStock);
})();
function saveWL(){
  try{
    localStorage.setItem(WL_KEY, JSON.stringify(watchlist.map(function(s){
      return { code:s.code, name:s.name, market:s.market };
    })));
  }catch(e){}
}
var INDEXES = [
  { secid:'1.000001', tx:'sh000001', name:'上证指数', top:true },
  { secid:'0.399001', tx:'sz399001', name:'深证成指', top:true },
  { secid:'0.399006', tx:'sz399006', name:'创业板指', top:true },
  { secid:'1.000300', tx:'sh000300', name:'沪深300', top:true },
  { secid:'1.000688', tx:'sh000688', name:'科创50', top:true },
  { secid:'1.000016', tx:'sh000016', name:'上证50' },
  { secid:'1.000905', tx:'sh000905', name:'中证500' },
  { secid:'1.000852', tx:'sh000852', name:'中证1000' },
  { secid:'0.899050', tx:'bj899050', name:'北证50' }
];
var EM_UT = 'fa5fd1943c7b386f172d6893dbfba10b';
var FFLOW_UT = 'b2884a393a59ad64002292a3e90d46a5';

/* ==================== 工具 ==================== */
var $ = function(s, r){ return (r||document).querySelector(s); };
var seq = 0;
function num(v){ if(v === '-' || v === null || v === undefined || v === '') return null; var n = parseFloat(v); return isNaN(n) ? null : n; }
function fmt(v, d){ d = (d === undefined) ? 2 : d; return (v === null || v === undefined || isNaN(v)) ? '--' : v.toFixed(d); }
function fmtSigned(v, d){ d = (d === undefined) ? 2 : d; if(v === null || v === undefined || isNaN(v)) return '--'; return (v > 0 ? '+' : '') + v.toFixed(d); }
function fmtPct(v){ if(v === null || v === undefined || isNaN(v)) return '--'; return (v > 0 ? '+' : '') + v.toFixed(2) + '%'; }
function fmtVol(hand){
  if(hand === null || hand === undefined || isNaN(hand)) return '--';
  if(hand >= 1e8) return (hand/1e8).toFixed(2) + '亿手';
  if(hand >= 1e4) return (hand/1e4).toFixed(2) + '万手';
  return hand + '手';
}
/* 盘口/盘口摘要用的紧凑数值（单位：手 / 元） */
function fmtVolShort(hand){
  if(hand === null || hand === undefined || isNaN(hand)) return '--';
  if(hand >= 1e8) return (hand/1e8).toFixed(2) + '亿';
  if(hand >= 1e4) return (hand/1e4).toFixed(2) + '万';
  return String(Math.round(hand));
}
function fmtAmountShort(yuan){
  if(yuan === null || yuan === undefined || isNaN(yuan)) return '--';
  var abs = Math.abs(yuan);
  if(abs >= 1e8) return (yuan/1e8).toFixed(2) + '亿';
  if(abs >= 1e4) return (yuan/1e4).toFixed(0) + '万';
  return yuan.toFixed(0);
}
function fmtMoney(yuan){
  if(yuan === null || yuan === undefined || isNaN(yuan)) return '--';
  var abs = Math.abs(yuan);
  if(abs >= 1e12) return (yuan/1e12).toFixed(2) + '万亿';
  if(abs >= 1e8)  return (yuan/1e8).toFixed(2) + '亿';
  if(abs >= 1e5)  return Math.round(yuan/1e4) + '万';
  if(abs >= 1e4)  return (yuan/1e4).toFixed(1) + '万';
  return yuan.toFixed(0);
}
function clsOf(v, base){
  if(v === null || v === undefined || isNaN(v) || base === null || base === undefined || isNaN(base)) return 'flat';
  if(v > base) return 'up';
  if(v < base) return 'down';
  return 'flat';
}
function pad2(n){ return (n < 10 ? '0' : '') + n; }
function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
  });
}
function clockStr(d){ d = d || new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
/* 差分 DOM 更新：值/类未变则不动 DOM，避免无谓重排 */
function setText(el, txt){
  if(!el || el.__t === txt) return false;
  el.__t = txt; el.textContent = txt; return true;
}
function setCls(el, cls){
  if(!el || el.__c === cls) return false;
  el.__c = cls; el.className = cls; return true;
}
/* 数字变化闪烁（dir>0 红闪 / dir<0 绿闪） */
function flashEl(el, dir){
  if(!el || !dir) return;
  el.classList.remove('flash-up', 'flash-down');
  void el.offsetWidth;
  el.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
}
