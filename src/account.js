
/* ==================== 本机账户系统（登录 / 注册 / 会话） ==================== */
(function(){
'use strict';
/* 运行时错误采集：只保留最近 40 条，供“诊断信息”查看，不写用户业务数据 */
window.__DP_ERRORS = window.__DP_ERRORS || [];
try{
  var __oldErrs = JSON.parse(window.sessionStorage.getItem('dp_error_log_v1') || '[]');
  if(Array.isArray(__oldErrs) && __oldErrs.length){
    window.__DP_ERRORS = __oldErrs.concat(window.__DP_ERRORS).slice(-40);
  }
}catch(e){}
function dpLogError(type, msg){
  try{
    window.__DP_ERRORS.push({ t:new Date().toISOString(), type:type, msg:String(msg || '').slice(0, 400) });
    if(window.__DP_ERRORS.length > 40) window.__DP_ERRORS.shift();
    window.sessionStorage.setItem('dp_error_log_v1', JSON.stringify(window.__DP_ERRORS));
  }catch(e){}
}
window.addEventListener('error', function(ev){
  dpLogError('error', (ev.message || '') + ' @ ' + (ev.filename || '') + ':' + (ev.lineno || ''));
});
window.addEventListener('unhandledrejection', function(ev){
  var r = ev.reason;
  dpLogError('promise', (r && (r.stack || r.message)) || r || 'unhandled rejection');
});
var USERS_KEY = 'dp_users_v1';
var SESSION_KEY = 'dp_session_v1';
var LAST_USER_KEY = 'dp_last_user_v1';
var REMEMBER_DAYS = 30;
var SESSION_HOURS = 12;

function realGet(k, store){ try{ return (store || window.localStorage).getItem(k); }catch(e){ return null; } }
function realSet(k, v, store){ try{ (store || window.localStorage).setItem(k, v); }catch(e){} }
function realDel(k, store){ try{ (store || window.localStorage).removeItem(k); }catch(e){} }
function readUsers(){
  try{ var o = JSON.parse(realGet(USERS_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; }catch(e){ return {}; }
}
function saveUsers(u){ realSet(USERS_KEY, JSON.stringify(u)); }
function userKey(name){ return String(name || '').trim().toLowerCase(); }
function makeSalt(){
  var a = new Uint8Array(16);
  if(window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
  else for(var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
  var s = '';
  for(var j = 0; j < a.length; j++) s += ('0' + a[j].toString(16)).slice(-2);
  return s;
}
function toHex(buf){
  var a = new Uint8Array(buf), s = '';
  for(var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
  return s;
}
/* 密码派生：优先 PBKDF2-SHA256，环境不支持时退化为加盐散列 */
function fallbackHash(pwd, salt){
  var s = salt + '|' + pwd, h1 = 2166136261, h2 = 0x9e3779b9;
  for(var i = 0; i < s.length; i++){
    var c = s.charCodeAt(i);
    h1 ^= c; h1 = (h1 * 16777619) >>> 0;
    h2 = (h2 ^ (c + i * 31)) >>> 0; h2 = (h2 * 2246822519) >>> 0;
  }
  return 'f' + h1.toString(16) + h2.toString(16);
}
function hashPwd(pwd, salt){
  try{
    if(window.crypto && crypto.subtle && crypto.subtle.importKey && window.TextEncoder){
      var enc = new TextEncoder();
      return crypto.subtle.importKey('raw', enc.encode(pwd), { name:'PBKDF2' }, false, ['deriveBits'])
        .then(function(key){
          return crypto.subtle.deriveBits({ name:'PBKDF2', salt:enc.encode(salt), iterations:120000, hash:'SHA-256' }, key, 256);
        })
        .then(toHex)
        .catch(function(){ return fallbackHash(pwd, salt); });
    }
  }catch(e){}
  return Promise.resolve(fallbackHash(pwd, salt));
}
function clearSession(){
  realDel(SESSION_KEY, window.localStorage);
  realDel(SESSION_KEY, window.sessionStorage);
}
function readSession(){
  var raw = realGet(SESSION_KEY, window.localStorage) || realGet(SESSION_KEY, window.sessionStorage);
  if(!raw) return null;
  try{
    var s = JSON.parse(raw);
    if(!s || !s.u || !s.exp || s.exp < Date.now()){ clearSession(); return null; }
    if(!readUsers()[userKey(s.u)]){ clearSession(); return null; }
    return s;
  }catch(e){ clearSession(); return null; }
}
function writeSession(name, remember){
  var ttl = remember ? REMEMBER_DAYS * 864e5 : SESSION_HOURS * 36e5;
  var s = { u:name, exp:Date.now() + ttl, remember:!!remember, at:Date.now() };
  realDel(SESSION_KEY, window.localStorage);
  realDel(SESSION_KEY, window.sessionStorage);
  realSet(SESSION_KEY, JSON.stringify(s), remember ? window.localStorage : window.sessionStorage);
}
/* 首次创建账户时无需迁移：数据自本版本起直接写入账号命名空间 */

var session = readSession();
var current = session ? readUsers()[userKey(session.u)] : null;
if(current) writeSession(current.name, session.remember);   /* 活跃即续期 */

window.DP_AUTH = {
  user: current ? { name:current.name, created:current.created } : null,
  prefix: current ? 'dp_u_' + encodeURIComponent(userKey(current.name)) + '::' : '',
  logout: function(){ clearSession(); location.reload(); },
  changePassword: function(oldPwd, newPwd){
    if(!current) return Promise.reject(new Error('未登录'));
    if(!newPwd || newPwd.length < 6) return Promise.reject(new Error('新密码至少 6 位'));
    var users = readUsers(), key = userKey(current.name), u = users[key];
    if(!u) return Promise.reject(new Error('账户不存在'));
    return hashPwd(oldPwd, u.salt).then(function(h){
      if(h !== u.hash) throw new Error('当前密码不正确');
      var salt = makeSalt();
      return hashPwd(newPwd, salt).then(function(nh){
        u.salt = salt; u.hash = nh; u.updatedAt = Date.now();
        users[key] = u; saveUsers(users);
        return true;
      });
    });
  }
};
if(current) document.body.classList.add('authed');

/* ==================== 登录界面交互 ==================== */
function $(s){ return document.querySelector(s); }
var loginScreen = $('#loginScreen');
if(!loginScreen) return;

var mode = Object.keys(readUsers()).length ? 'login' : 'register';
var busy = false;
var elUser = $('#lgUser'), elPwd = $('#lgPwd'), elPwd2 = $('#lgPwd2'), elPwd2Wrap = $('#lgPwd2Wrap');
var elRemember = $('#lgRemember'), elErr = $('#lgErr'), elSubmit = $('#lgSubmit');
var elTitle = $('#lgTitle'), elSub = $('#lgSub'), elCount = $('#lgUserCount');

var last = realGet(LAST_USER_KEY) || '';
if(last) elUser.value = last;
if(mode === 'register') setTimeout(function(){ elUser.focus(); }, 60);
else setTimeout(function(){ elPwd.focus(); }, 60);

function countText(){
  var n = Object.keys(readUsers()).length;
  elCount.textContent = n ? ('本机已有 ' + n + ' 个账户') : '';
}
function setMode(m){
  mode = m;
  document.querySelectorAll('#lgTabs button').forEach(function(b){
    b.classList.toggle('active', b.getAttribute('data-mode') === m);
  });
  if(m === 'register'){
    elPwd2Wrap.style.display = '';
    elTitle.textContent = '创建本机账户';
    elSub.textContent = '用于区分你的自选、持仓与提醒数据';
    elSubmit.textContent = '创建并进入';
    elPwd.autocomplete = 'new-password';
  } else {
    elPwd2Wrap.style.display = 'none';
    elTitle.textContent = '欢迎回来';
    elSub.textContent = '输入账号密码，进入你的盯盘台';
    elSubmit.textContent = '登 录';
    elPwd.autocomplete = 'current-password';
  }
  elErr.textContent = '';
  countText();
}
document.querySelectorAll('#lgTabs button').forEach(function(b){
  b.addEventListener('click', function(){ if(!busy) setMode(b.getAttribute('data-mode')); });
});
function setBusy(on, label){
  busy = on;
  elSubmit.disabled = on;
  elSubmit.textContent = on ? label : (mode === 'login' ? '登 录' : '创建并进入');
}
function fail(msg){
  setBusy(false);
  elErr.textContent = msg || '操作失败，请重试';
}
$('#lgForm').addEventListener('submit', function(e){
  e.preventDefault();
  if(busy) return;
  if(window.DP_PET && window.DP_PET.running && !window.DP_PET.active){
    elErr.textContent = '请先在桌宠登录或注册账户';
    return;
  }
  elErr.textContent = '';
  var name = elUser.value.trim();
  var pwd = elPwd.value;
  if(name.length < 2 || name.length > 20){ elErr.textContent = '账号需 2-20 个字符'; elUser.focus(); return; }
  if(pwd.length < 6){ elErr.textContent = '密码至少 6 位'; elPwd.focus(); return; }
  if(mode === 'register' && pwd !== elPwd2.value){ elErr.textContent = '两次输入的密码不一致'; elPwd2.focus(); return; }
  var users = readUsers(), key = userKey(name);
  if(mode === 'login'){
    var u = users[key];
    if(!u){ elErr.textContent = '账号或密码不正确'; return; }
    setBusy(true, '登录中…');
    hashPwd(pwd, u.salt).then(function(h){
      if(h !== u.hash) throw new Error('账号或密码不正确');
      writeSession(u.name, elRemember.checked);
      realSet(LAST_USER_KEY, u.name);
      location.reload();
    }).catch(function(ex){ fail(ex.message || '登录失败'); });
  } else {
    if(users[key]){ elErr.textContent = '该账号已存在，请直接登录'; return; }
    setBusy(true, '创建中…');
    var salt = makeSalt();
    hashPwd(pwd, salt).then(function(h){
      var all = readUsers();
      if(all[key]) throw new Error('该账号已存在，请直接登录');
      all[key] = { name:name, salt:salt, hash:h, created:Date.now() };
      saveUsers(all);
      writeSession(name, elRemember.checked);
      realSet(LAST_USER_KEY, name);
      location.reload();
    }).catch(function(ex){ fail(ex.message || '创建失败'); });
  }
});
setMode(mode);
if(window.DP_PET && window.DP_PET.running && !window.DP_PET.active && elErr){
  elErr.textContent = '请先在桌宠登录或注册账户';
}

/* ==================== 账户菜单 / 修改密码 ==================== */
var chip = $('#userChip'), pop = $('#userPop');
if(chip && current){
  $('#userName').textContent = current.name;
  $('#userFullName').textContent = current.name;
  $('#userAvatar').textContent = current.name.slice(0, 1).toUpperCase();
  chip.addEventListener('click', function(e){ e.stopPropagation(); pop.classList.toggle('show'); });
  document.addEventListener('click', function(e){ if(!pop.contains(e.target)) pop.classList.remove('show'); });
  $('#btnLogout').addEventListener('click', function(){
    if(window.confirm('确定退出登录？')) window.DP_AUTH.logout();
  });
  var pm = $('#pwdModal'), pErr = $('#pwdErr');
  var pOld = $('#pwdOld'), pNew = $('#pwdNew'), pNew2 = $('#pwdNew2');
  function closePwd(){ pm.classList.remove('show'); }
  function setPwdBusy(on){
    $('#pwdSave').disabled = on;
    $('#pwdSave').textContent = on ? '保存中…' : '保存';
  }
  $('#btnPwd').addEventListener('click', function(){
    pop.classList.remove('show');
    pErr.textContent = '';
    pOld.value = pNew.value = pNew2.value = '';
    pm.classList.add('show');
    setTimeout(function(){ pOld.focus(); }, 50);
  });
  $('#pwdClose').addEventListener('click', closePwd);
  $('#pwdCancel').addEventListener('click', closePwd);
  pm.addEventListener('click', function(e){ if(e.target === pm) closePwd(); });
  $('#pwdSave').addEventListener('click', function(){
    if($('#pwdSave').disabled) return;
    pErr.textContent = '';
    if(!pOld.value){ pErr.textContent = '请输入当前密码'; pOld.focus(); return; }
    if(pNew.value.length < 6){ pErr.textContent = '新密码至少 6 位'; pNew.focus(); return; }
    if(pNew.value !== pNew2.value){ pErr.textContent = '两次输入的新密码不一致'; pNew2.focus(); return; }
    setPwdBusy(true);
    window.DP_AUTH.changePassword(pOld.value, pNew.value).then(function(){
      pErr.style.color = 'var(--down)';
      pErr.textContent = '密码已更新';
      setPwdBusy(false);
      setTimeout(function(){ pErr.style.color = ''; closePwd(); }, 900);
    }).catch(function(ex){
      setPwdBusy(false);
      pErr.style.color = '';
      pErr.textContent = ex.message || '修改失败';
    });
  });
}
})();
