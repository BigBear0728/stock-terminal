/* 桌宠同步：桌宠为主，平台打开/运行期间自动同步桌宠账户与数据，平台改动回写桌宠 */
(function(){
  'use strict';
  var BASE = 'http://127.0.0.1:17321';
  var RAW = window.localStorage;
  var DEFAULT_WL = [
    { code:'600519', name:'贵州茅台' },
    { code:'300750', name:'宁德时代' },
    { code:'510300', name:'沪深300ETF' }
  ];
  var S = window.DP_PET = { running:false, active:'', hasUsers:false, locked:false };
  window.DP_PET_SYNC = { tick:tick };

  var lastSyncedSig = '';
  var lastPushAt = 0;
  var polling = false;

  function lsGet(k){ try{ return RAW.getItem(k); }catch(e){ return null; } }
  function lsSet(k, v){ try{ RAW.setItem(k, v); }catch(e){} }
  function lsDel(k){ try{ RAW.removeItem(k); }catch(e){} }
  function ukey(name){ return String(name == null ? '' : name).trim().toLowerCase(); }
  function clockStr(){
    var d = new Date();
    function p(n){ return (n < 10 ? '0' : '') + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function syncXhr(method, path, body){
    try{
      var x = new XMLHttpRequest();
      x.open(method, BASE + path, false);
      if(body) x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
      x.send(body || null);
      if(x.status >= 200 && x.status < 300) return JSON.parse(x.responseText);
    }catch(e){}
    return null;
  }

  function asyncReq(method, path, body){
    if(!window.fetch) return Promise.resolve(null);
    var opt = { method:method, headers:{} };
    if(body){ opt.headers['Content-Type'] = 'text/plain;charset=UTF-8'; opt.body = body; }
    var ctl = window.AbortController ? new AbortController() : null;
    var to = 0;
    if(ctl){
      opt.signal = ctl.signal;
      to = setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, 1500);
    }
    return fetch(BASE + path, opt).then(function(r){ return r.json(); }).then(function(j){
      if(to) clearTimeout(to);
      return j;
    }).catch(function(){
      if(to) clearTimeout(to);
      return null;
    });
  }

  function sessionUserName(){
    try{
      var raw = lsGet('dp_session_v1') || window.sessionStorage.getItem('dp_session_v1');
      if(!raw) return '';
      var s = JSON.parse(raw);
      if(!s || !s.u || !s.exp || s.exp < Date.now()) return '';
      return String(s.u);
    }catch(e){ return ''; }
  }

  function readUsersRaw(){
    try{ return JSON.parse(lsGet('dp_users_v1') || '{}') || {}; }catch(e){ return {}; }
  }
  function prefixOf(key){ return 'dp_u_' + encodeURIComponent(ukey(key)) + '::'; }

  function readLocalSnapshot(key){
    var pre = prefixOf(key);
    var wl = [], seen = {};
    try{
      var list = JSON.parse(lsGet(pre + 'dp_watchlist_v1') || 'null');
      if(list && list.length){
        list.forEach(function(s){
          if(s && s.code && !seen[s.code]){ seen[s.code] = 1; wl.push({ code:String(s.code), name:String(s.name || '') }); }
        });
      } else {
        DEFAULT_WL.forEach(function(s){ seen[s.code] = 1; wl.push({ code:s.code, name:s.name }); });
      }
    }catch(e){}
    var hs = {};
    try{
      var ho = JSON.parse(lsGet(pre + 'dp_holdings_v1') || '{}') || {};
      for(var c in ho){
        var h = ho[c];
        if(h && h.qty > 0) hs[c] = { qty:h.qty, cost:h.cost || 0 };
      }
    }catch(e){}
    var cash = 100000;
    try{
      var cv = parseFloat(lsGet(pre + 'dp_cash_v1'));
      if(!isNaN(cv)) cash = cv;
    }catch(e){}
    return { watchlist:wl, holdings:hs, cash:cash };
  }

  function normalizePetSnapshot(snap){
    var wl = [], seen = {};
    ((snap && snap.watchlist) || []).forEach(function(w){
      if(w && w.code && !seen[w.code]){ seen[w.code] = 1; wl.push({ code:String(w.code), name:String(w.name || '') }); }
    });
    var hs = {};
    var ho = (snap && snap.holdings) || {};
    for(var c in ho){
      var h = ho[c];
      if(h && h.qty > 0) hs[c] = { qty:h.qty, cost:h.cost || 0 };
    }
    var cash = (snap && snap.cash !== undefined) ? (Number(snap.cash) || 0) : 0;
    return { watchlist:wl, holdings:hs, cash:cash };
  }

  function dataSig(snap){
    if(!snap) return '';
    var wl = (snap.watchlist || []).map(function(w){ return w.code + ':' + (w.name || ''); }).join(',');
    var hs = [];
    var ho = snap.holdings || {};
    Object.keys(ho).sort().forEach(function(c){
      var h = ho[c];
      if(h && h.qty > 0) hs.push(c + ':' + h.qty + ':' + (h.cost || 0));
    });
    return wl + '|' + hs.join(',') + '|' + (Number(snap.cash) || 0);
  }

  function writeLocalSnapshot(key, snap){
    var pre = prefixOf(key);
    lsSet(pre + 'dp_watchlist_v1', JSON.stringify((snap.watchlist || []).map(function(w){
      return { code:w.code, name:w.name || '', market:'' };
    })));
    lsSet(pre + 'dp_holdings_v1', JSON.stringify(snap.holdings || {}));
    lsSet(pre + 'dp_cash_v1', String(snap.cash !== undefined ? snap.cash : 0));
  }

  function ensureLocalUser(user){
    var k = ukey(user.name);
    if(!k) return;
    var users = readUsersRaw();
    var cur = users[k];
    if(!cur || cur.salt !== user.salt || cur.hash !== user.hash || cur.name !== user.name){
      users[k] = { name:user.name, salt:user.salt, hash:user.hash, created:user.created || Date.now() };
      lsSet('dp_users_v1', JSON.stringify(users));
    }
  }

  function adoptPetActive(active){
    var user = active.user;
    var snap = normalizePetSnapshot(active.account || {});
    ensureLocalUser(user);
    writeLocalSnapshot(user.name, snap);
    lsSet('dp_session_v1', JSON.stringify({ u:user.name, exp:Date.now() + 30 * 86400000, remember:true, at:Date.now() }));
    try{ window.sessionStorage.removeItem('dp_session_v1'); }catch(e){}
    lsSet('dp_last_user_v1', user.name);
  }

  function clearLocalSession(){
    lsDel('dp_session_v1');
    try{ window.sessionStorage.removeItem('dp_session_v1'); }catch(e){}
  }

  function collectLocalData(){
    var users = {}, accounts = {};
    var all = readUsersRaw();
    for(var key in all){
      var u = all[key];
      if(!u || !u.name || !u.salt || !u.hash) continue;
      var k = ukey(u.name);
      if(!k) continue;
      users[k] = { name:u.name, salt:u.salt, hash:u.hash, created:u.created || 0 };
      accounts[k] = readLocalSnapshot(k);
    }
    return { users:users, accounts:accounts };
  }

  function updateHint(online){
    var el = document.getElementById('petSyncHint');
    if(!el) return;
    if(online){ el.textContent = '桌宠：已同步 ' + clockStr(); el.classList.add('on'); }
    else { el.textContent = '桌宠：未连接'; el.classList.remove('on'); }
  }

  function showLoginNotice(){
    var err = document.getElementById('lgErr');
    if(err && !err.textContent) err.textContent = '请先在桌宠登录或注册账户';
  }

  function bootstrap(){
    var s = syncXhr('GET', '/session');
    if(!s || !s.ok){
      S.running = false; S.active = ''; S.hasUsers = false; S.locked = false;
      return;
    }
    S.running = true;
    S.hasUsers = !!s.hasUsers;
    var petKeys = (s.users || []).map(ukey);
    S.active = (s.active && s.active.user) ? ukey(s.active.user.name) : '';
    S.locked = !S.active;
    var localName = sessionUserName();
    if(S.active && ukey(localName) !== S.active){
      adoptPetActive(s.active);
      localName = s.active.user.name;
      lastSyncedSig = dataSig(normalizePetSnapshot(s.active.account || {}));
    } else if(S.active){
      lastSyncedSig = dataSig(readLocalSnapshot(localName));
    }
    // 浏览器里已有、桌宠还没有的本机账户：迁移进桌宠（桌宠已有账户时只合并缺失账户）
    var all = readUsersRaw();
    var missingKeys = [];
    for(var bk in all){
      var bu = all[bk];
      if(!bu || !bu.name || !bu.salt || !bu.hash) continue;
      var bkey = ukey(bu.name);
      if(!bkey || petKeys.indexOf(bkey) >= 0) continue;
      missingKeys.push(bkey);
    }
    if(missingKeys.length){
      var pack = collectLocalData();
      var subUsers = {}, subAccounts = {};
      missingKeys.forEach(function(k){
        if(pack.users[k]){ subUsers[k] = pack.users[k]; subAccounts[k] = pack.accounts[k]; }
      });
      if(Object.keys(subUsers).length){
        var body = JSON.stringify({ users:subUsers, accounts:subAccounts, activeUser:(S.hasUsers ? '' : localName) || '' });
        var r = syncXhr('POST', '/import', body);
        if(r && r.ok){
          S.hasUsers = true;
          if(!S.active && r.active){
            S.active = ukey(r.active);
            S.locked = false;
            lastSyncedSig = dataSig(readLocalSnapshot(r.active));
          }
        }
      }
    }
    if(S.active){
      updateHint(true);
      return;
    }
    if(localName) clearLocalSession();
    if(S.running && !S.active) showLoginNotice();
  }

  function tick(){
    if(polling) return;
    polling = true;
    asyncReq('GET', '/session').then(function(s){
      polling = false;
      if(!s || !s.ok){
        S.running = false; S.active = ''; S.hasUsers = false; S.locked = false;
        updateHint(false);
        return;
      }
      S.running = true;
      S.hasUsers = !!s.hasUsers;
      var activeKey = (s.active && s.active.user) ? ukey(s.active.user.name) : '';
      S.active = activeKey;
      S.locked = !activeKey;
      updateHint(true);
      var localName = sessionUserName();
      if(!activeKey){
        if(localName){ clearLocalSession(); location.reload(); return; }
        showLoginNotice();
        return;
      }
      if(ukey(localName) !== activeKey){
        adoptPetActive(s.active);
        location.reload();
        return;
      }
      var petSnap = normalizePetSnapshot(s.active.account || {});
      var localSnap = readLocalSnapshot(localName);
      var petSig = dataSig(petSnap);
      var localSig = dataSig(localSnap);
      if(!lastSyncedSig) lastSyncedSig = localSig;
      if(petSig === localSig){ lastSyncedSig = localSig; return; }
      if(localSig === lastSyncedSig || petSig !== lastSyncedSig){
        writeLocalSnapshot(localName, petSnap);
        lastSyncedSig = petSig;
        location.reload();
        return;
      }
      if(Date.now() - lastPushAt < 600) return;
      lastPushAt = Date.now();
      var body = JSON.stringify({
        user:s.active.user.name,
        watchlist:localSnap.watchlist,
        holdings:localSnap.holdings,
        cash:localSnap.cash
      });
      asyncReq('POST', '/account', body).then(function(r){
        if(r && r.ok) lastSyncedSig = localSig;
      });
    });
  }

  function bindHint(){
    var el = document.getElementById('petSyncHint');
    if(el) el.addEventListener('click', function(){ tick(); });
  }

  bootstrap();
  bindHint();
  setInterval(tick, 2000);
})();
