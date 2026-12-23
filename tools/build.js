/* 构建：把 src/ 下的样式与脚本内联回单文件 index.html */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

function insert(html, marker, content) {
  if (html.indexOf(marker) < 0) throw new Error('构建模板缺少占位符: ' + marker);
  return html.replace(marker, () => content);
}

const tpl = read('src/index.template.html');
const css = read('src/app.css');
const petBoot = read('src/pet-boot.js');
const account = read('src/account.js');
const appDir = path.join(root, 'src/app');
const appFiles = fs.readdirSync(appDir).filter(f => f.endsWith('.js')).sort();
if (!appFiles.length) {
  console.error('src/app/ 下没有找到 JavaScript 模块');
  process.exit(1);
}
const app = appFiles.map(f => fs.readFileSync(path.join(appDir, f), 'utf8')).join('\n');
const version = require(path.join(root, 'package.json')).version;
if(app.indexOf("var APP_VERSION = '" + version + "'") < 0) {
  console.error('版本号不一致：src/app/ 模块中的 APP_VERSION 与 package.json (' + version + ') 不一致');
  process.exit(1);
}
if(tpl.indexOf('盯盘台 v' + version) < 0) {
  console.error('版本号不一致：页脚版本与 package.json (' + version + ') 不一致');
  process.exit(1);
}

try {
  new Function(petBoot);
  new Function(account);
  new Function(app);
} catch (e) {
  console.error('JavaScript 语法检查失败:', e.message);
  process.exit(1);
}

let out = insert(tpl, '/*__BUILD_CSS__*/', css);
out = insert(out, '/*__BUILD_PET__*/', petBoot);
out = insert(out, '/*__BUILD_ACCOUNT__*/', account);
out = insert(out, '/*__BUILD_APP__*/', app);
if(/__BUILD_(CSS|PET|ACCOUNT|APP)__/.test(out)) {
  console.error('构建结果仍包含未替换的占位符');
  process.exit(1);
}
const ids = {};
const idRe = /\sid="([^"]+)"/g;
let im;
while ((im = idRe.exec(out))) ids[im[1]] = (ids[im[1]] || 0) + 1;
const dup = Object.keys(ids).filter(k => ids[k] > 1);
if (dup.length) {
  console.error('HTML 存在重复 id: ' + dup.join(', '));
  process.exit(1);
}
fs.writeFileSync(path.join(root, 'index.html'), out, 'utf8');
console.log('已生成 index.html ·', Buffer.byteLength(out), 'bytes');
