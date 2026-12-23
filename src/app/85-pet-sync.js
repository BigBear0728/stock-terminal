/* 桌宠同步：登录后把当前账户自选 / 持仓推给本机桌宠（127.0.0.1:17321），失败静默 */
var PET_SYNC_URL = 'http://127.0.0.1:17321/sync';
var petSync = { online:false, lastOkAt:0, lastTryAt:0, lastSig:'', sending:false, timer:0 };

function petSyncPayload(){
  var wl = [], seen = {};
  for(var i = 0; i < watchlist.length; i++){
    var s = watchlist[i];
    if(!s || !s.code || seen[s.code]) continue;
    seen[s.code] = 1;
    wl.push({ code:s.code, name:s.name || marketName(s.code) });
  }
  var hs = {};
  for(var code in holdings){
    var h = holdings[code];
    if(!h || !(h.qty > 0)) continue;
    hs[code] = { qty:h.qty, cost:h.cost || 0 };
    if(!seen[code]){
      seen[code] = 1;
      var eq = state.extraQuotes && state.extraQuotes[code];
      wl.push({ code:code, name:(eq && eq.f58) ? String(eq.f58) : '' });
    }
  }
  return {
    v:1,
    user:(AUTH && AUTH.user && AUTH.user.name) || '',
    watchlist:wl,
    holdings:hs,
    cash:accountCash
  };
}

function petSyncHint(){
  var el = document.getElementById('petSyncHint');
  if(!el) return;
  if(petSync.online){
    el.textContent = '桌宠：已同步 ' + clockStr(new Date(petSync.lastOkAt));
    el.classList.add('on');
  } else {
    el.textContent = '桌宠：未连接';
    el.classList.remove('on');
  }
}

function petSyncTick(force){
  try{
    if(!window.fetch || petSync.sending) return;
    var body = JSON.stringify(petSyncPayload());
    var now = Date.now();
    var changed = (body !== petSync.lastSig);
    if(!force && !changed){
      var wait = petSync.online ? 20000 : 5000;
      if(now - petSync.lastTryAt < wait) return;
    }
    petSync.lastSig = body;
    petSync.lastTryAt = now;
    petSync.sending = true;
    var ctl = window.AbortController ? new AbortController() : null;
    var to = ctl ? setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, 1500) : 0;
    var opt = { method:'POST', headers:{ 'Content-Type':'text/plain;charset=UTF-8' }, body:body };
    if(ctl) opt.signal = ctl.signal;
    fetch(PET_SYNC_URL, opt).then(function(r){ return r.json(); }).then(function(j){
      if(to) clearTimeout(to);
      petSync.sending = false;
      if(!j || !j.ok) throw new Error('bad response');
      petSync.online = true;
      petSync.lastOkAt = Date.now();
      petSyncHint();
    }).catch(function(){
      if(to) clearTimeout(to);
      petSync.sending = false;
      if(petSync.online){
        petSync.online = false;
        petSyncHint();
      }
    });
  }catch(e){ petSync.sending = false; }
}

function startPetSync(){
  if(petSync.timer) return;
  petSyncHint();
  var el = document.getElementById('petSyncHint');
  if(el) el.addEventListener('click', function(){ petSyncTick(true); });
  petSyncTick(true);
  petSync.timer = setInterval(petSyncTick, 2000);
}
startPetSync();
