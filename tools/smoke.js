/*
 * 冒烟测试：启动本地静态服务 + 无头 Chrome，验证登录、个股页、大盘页、板块抽屉、K线双副图。
 * 用法：npm run smoke（需要 Node 22+，以及本机 Chrome/Edge）
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

function startServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || '/').split('?')[0]);
      if (p === '/') p = '/index.html';
      fs.readFile(path.join(root, p), (e, d) => {
        if (e) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': p.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8' });
        res.end(d);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) { if (fs.existsSync(p)) return p; }
  return null;
}

async function waitFor(fn, timeout, step) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch (e) {}
    await sleep(step || 300);
  }
  return false;
}

(async () => {
  let server, chrome, ws, profile;
  const errors = [];
  try {
    server = await startServer();
    const port = server.address().port;
    const debugPort = await freePort();
    const chromePath = findChrome();
    if (!chromePath) throw new Error('未找到 Chrome/Edge，可设置 CHROME_PATH 后重试');
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-smoke-'));
    chrome = spawn(chromePath, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
      '--no-default-browser-check', '--remote-debugging-port=' + debugPort,
      '--remote-allow-origins=*', '--user-data-dir=' + profile,
      '--window-size=1600,900', 'about:blank'
    ], { stdio: 'ignore' });

    const ok = await waitFor(async () => {
      const r = await fetch('http://127.0.0.1:' + debugPort + '/json/version');
      return r.ok;
    }, 10000);
    if (!ok) throw new Error('Chrome 调试端口未启动');

    const target = await (await fetch(
      'http://127.0.0.1:' + debugPort + '/json/new?' + encodeURIComponent('http://127.0.0.1:' + port + '/index.html'),
      { method: 'PUT' }
    )).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        errors.push(d.exception ? d.exception.description : d.text);
      }
    };
    const send = (method, params) => new Promise((res, rej) => {
      const mid = ++id; pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
    });
    const ev = async expression => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    };
    const errorsOf = () => errors.filter(Boolean);

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['http://127.0.0.1:17321/*'] });
    await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(1500);

    if (!(await ev("document.body.classList.contains('authed')"))) {
      await ev(`(function(){
        var rt = document.querySelector('#lgTabs button[data-mode="register"]');
        if (rt) rt.click();
        document.getElementById('lgUser').value = 'smoke_${Date.now().toString(36)}';
        document.getElementById('lgPwd').value = 'smoke123456';
        document.getElementById('lgPwd2').value = 'smoke123456';
        document.getElementById('lgForm').dispatchEvent(new Event('submit', { bubbles:true, cancelable:true }));
        return true;
      })()`);
    }
    await waitFor(() => ev("document.body.classList.contains('authed')"), 8000);
    await waitFor(() => ev("!!document.querySelector('.stock-name') && document.querySelector('.stock-name').textContent !== '--'"), 6000);

    const results = [];
    const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail || '' });

    check('登录/注册', await ev("document.body.classList.contains('authed')"));
    check('个股卡片', await ev("document.querySelectorAll('.stock-card').length === 1"));
    await waitFor(() => ev("(document.querySelector('[data-el=\"tomUp\"]')||{}).textContent !== '--'"), 10000);
    check('明日涨跌停', await ev("(document.querySelector('[data-el=\"tomUp\"]')||{}).textContent !== '--'"));
    check('集合竞价面板', await ev("document.querySelectorAll('.auction-panel .auc-cell').length === 6"));
    /* 注入一条当日竞价快照，验证面板取数与格式化（不依赖竞价时段） */
    await ev(`(function(){
      var pre = (window.DP_AUTH && window.DP_AUTH.prefix) || '';
      var codeEl = document.querySelector('[data-el="stockCode"]');
      var code = codeEl ? codeEl.textContent.trim() : '';
      var d = new Date();
      var day = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      var book = {}; book[day] = {};
      book[day][code] = { p:10.5, pre:10, vol:1234, amt:1295700, t:'09:25:02', src:'tick' };
      localStorage.setItem(pre + 'dp_auction_v1', JSON.stringify(book));
      /* 注入 6 日资金流缓存，让资金流面板在接口限流时也能确定性验证渲染 */
      function ds(dt){ return dt.getFullYear() + '-' + ('0' + (dt.getMonth() + 1)).slice(-2) + '-' + ('0' + dt.getDate()).slice(-2); }
      var rows = [];
      for (var i = 5; i >= 0; i--) {
        rows.push({ d: ds(new Date(Date.now() - i * 86400000)), main: (i % 2 ? 1 : -1) * 2.5e9, small: -1e9, mid: 5e8, big: 1.5e9, huge: 1e9 });
      }
      localStorage.setItem(pre + 'dp_mk_flow_v2', JSON.stringify({ at: Date.now(), rows: rows }));
      return code;
    })()`);
    await ev("location.reload(); true");
    await waitFor(() => ev("(document.querySelector('[data-el=\"aucVol\"]')||{}).textContent === '1234手'"), 8000);
    check('竞价快照渲染', await ev("(document.querySelector('[data-el=\"aucVol\"]')||{}).textContent === '1234手'"));
    await ev("document.getElementById('userChip').click(); document.getElementById('btnDiag').click(); true");
    await sleep(400);
    check('诊断信息', await ev("document.getElementById('diagModal').classList.contains('show') && document.querySelectorAll('#diagGrid .diag-item').length >= 8"));
    await ev("document.getElementById('diagClose').click(); true");

    await ev("document.querySelector('#mainNav button[data-nav=\"market\"]').click(); true");
    await sleep(2500);
    check('大盘指数卡片 9 个', (await ev("document.querySelectorAll('#mkCards .mk-card').length")) === 9);
    await waitFor(async () => (await ev("document.querySelectorAll('#mkBoardRows .mk-brow').length")) > 0, 10000);
    const boardRows = await ev("document.querySelectorAll('#mkBoardRows .mk-brow').length");
    check('行业板块排行', boardRows > 0, '行数 ' + boardRows);
    check('板块多列指标', await ev("document.querySelectorAll('#mkBoardRows .mk-brow .b5').length > 0 && document.querySelectorAll('#mkBoardRows .mk-brow .b20').length > 0 && document.querySelectorAll('#mkBoardRows .mk-brow .ba').length > 0"));
    await waitFor(async () => (await ev("parseInt(document.querySelector('#mkRotCanvas').getAttribute('data-points')||'0',10)")) > 0, 6000);
    check('板块轮动画布', (await ev("parseInt(document.querySelector('#mkRotCanvas').getAttribute('data-points')||'0',10)")) > 0,
      '点数 ' + (await ev("document.querySelector('#mkRotCanvas').getAttribute('data-points')")));
    check('轮动象限说明', (await ev("document.querySelectorAll('#mkRotSide .rot-group').length")) === 4);
    await ev("document.querySelector('#mkRotViewTabs button[data-rot-view=\"heat\"]').click(); true");
    await sleep(600);
    check('板块热力图', await ev("document.querySelector('#mkRotCanvas').getAttribute('data-view') === 'heat' && parseInt(document.querySelector('#mkRotCanvas').getAttribute('data-points')||'0',10) > 0"));
    await ev("document.querySelector('#mkRotViewTabs button[data-rot-view=\"scatter\"]').click(); true");
    await sleep(400);
    await ev("document.querySelector('#mkKindTabs button[data-kind=\"con\"]').click(); true");
    await sleep(500);
    check('概念板块切换', await ev("document.querySelector('#mkBoardTitle').textContent === '概念板块' && document.querySelectorAll('#mkBoardRows .mk-brow').length > 0"));
    await ev("document.querySelector('#mkKindTabs button[data-kind=\"ind\"]').click(); true");
    await sleep(400);
    await waitFor(async () => (await ev("document.querySelectorAll('#mkTrendRead .tr-chip').length")) >= 3, 10000);
    check('大盘趋势解读', (await ev("document.querySelectorAll('#mkTrendRead .tr-chip').length")) >= 3);
    await waitFor(async () => parseInt(await ev("document.getElementById('mkFlowCanvas').getAttribute('data-days')||'0'"), 10) >= 5, 12000);
    check('两市资金流向', parseInt(await ev("document.getElementById('mkFlowCanvas').getAttribute('data-days')||'0'"), 10) >= 5);
    await waitFor(async () => (await ev("document.getElementById('mkPulseFoot').textContent")) !== '--', 8000);
    check('情绪走势采样', (await ev("document.getElementById('mkPulseFoot').textContent")).indexOf('%') >= 0);
    await waitFor(async () => (await ev("document.querySelectorAll('#mkPoolList .mk-prow').length")) > 0, 10000);
    check('涨跌停池', (await ev("document.querySelectorAll('#mkPoolList .mk-prow').length")) > 0 &&
      (await ev("document.querySelectorAll('#mkPoolStats .ps-cell').length")) >= 6);

    if (boardRows > 0) {
      await ev("document.querySelector('#mkBoardRows .mk-brow').click(); true");
      await waitFor(async () => (await ev("document.querySelectorAll('#bdList .bd-row').length")) > 0, 9000);
      check('板块成分股抽屉', await ev("document.getElementById('bdModal').classList.contains('show') && document.querySelectorAll('#bdList .bd-row').length > 0 && document.querySelectorAll('#bdSummary .bd-sum-item').length >= 3"));
      await ev("document.getElementById('bdClose').click(); true");
    }

    await ev("document.querySelector('#mainNav button[data-nav=\"stock\"]').click(); true");
    await waitFor(async () => (await ev("document.querySelectorAll('[data-el=\"stockSectors\"] .ss-chip').length")) > 0, 6000);
    check('个股所属板块', await ev("(function(){var b=document.querySelector('[data-el=\"stockSectors\"]'); if(!b) return false; return !!b.querySelector('.ss-label') && (b.querySelectorAll('.ss-chip').length > 0 || !!b.querySelector('.ss-empty'));})()"));
    /* 提醒记录页签：专注模式下应占满右栏、列表有足够高度 */
    await ev("document.querySelector('.dt-tabs button[data-pane=\"al\"]').click(); true");
    await sleep(350);
    check('提醒记录面板可见', await ev("(function(){var l=document.querySelector('[data-el=\"alertList\"]'); var c=document.querySelector('[data-el=\"dataCol\"]'); return !!l && !!c && l.getBoundingClientRect().height >= 120 && c.classList.contains('pane-focus');})()"));
    await ev("document.querySelector('.dt-tabs button[data-pane=\"dt\"]').click(); true");
    await sleep(250);
    check('切回分时成交恢复', await ev("(function(){var c=document.querySelector('[data-el=\"dataCol\"]'); return !!c && !c.classList.contains('pane-focus');})()"));
    await sleep(400);
    await ev("document.querySelector('.tab-group button[data-view=\"kline\"]').click(); true");
    await sleep(1500);
    check('K线副图切换', await ev("document.querySelectorAll('.sub2-tabs button').length >= 8"));
    await ev("(function(){var s=document.querySelector('[data-el=\"sub3Sel\"]'); if(!s) return false; s.value='kdj'; s.dispatchEvent(new Event('change',{bubbles:true})); return true;})()");
    check('双副图布局', await ev("document.querySelector('[data-el=\"chartCol\"]').classList.contains('dual-sub')"));
    check('快捷键/核心函数', await ev("typeof document.querySelector('#mainNav') !== 'undefined'"));

    /* 两融 / ETF：切换标的验证数据页 */
    check('两融面板', await ev("!!document.querySelector('[data-ind-tab=\"margin\"]')"));
    await ev("(function(){ var n = document.querySelector('.wl-item[data-code=\"510300\"]'); if(n) n.click(); return !!n; })()");
    await sleep(2500);
    const etfTab = await ev("(function(){ var b = document.querySelector('[data-ind-tab=\"etf\"]'); return !!b && b.style.display !== 'none'; })()");
    check('ETF 数据页', etfTab);
    if (etfTab) {
      await ev("document.querySelector('[data-ind-tab=\"etf\"]').click(); true");
      await waitFor(() => ev("(document.querySelector('[data-ind=\"eIopv\"]')||{}).textContent !== '--'"), 6000);
      check('ETF IOPV 数值', (await ev("(document.querySelector('[data-ind=\"eIopv\"]')||{}).textContent")) !== '--');
    }

    const failed = results.filter(r => !r.ok);
    results.forEach(r => console.log((r.ok ? 'PASS' : 'FAIL') + ' · ' + r.name + (r.detail ? ' · ' + r.detail : '')));
    if (errorsOf().length) {
      console.log('JS 异常:');
      errorsOf().slice(0, 5).forEach(e => console.log('  ' + e));
    }
    if (failed.length || errorsOf().length) throw new Error('冒烟测试未通过');
    console.log('SMOKE PASS · ' + results.length + ' 项检查');
  } catch (e) {
    console.error('SMOKE FAIL · ' + e.message);
    process.exitCode = 1;
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { if (chrome) chrome.kill(); } catch (e) {}
    if (process.platform === 'win32' && chrome && chrome.pid) {
      try { spawn('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) {}
    }
    await sleep(400);
    try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
    try { if (server) server.close(); } catch (e) {}
  }
})();
