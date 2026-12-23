/* 从 CHANGELOG.md 提取指定版本的更新说明，用于 GitHub Release
 * 用法：node tools/release-notes.js v2.1.1 [输出文件] */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const arg = process.argv[2] || '';
const version = arg.replace(/^v/i, '');
if (!version) {
  console.error('用法：node tools/release-notes.js vX.Y.Z [输出文件]');
  process.exit(1);
}
const text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const lines = text.split('\n');
const headRe = new RegExp('^## v' + version.replace(/\./g, '\\.') + '(\\s|—|$)');
let start = -1;
for (let i = 0; i < lines.length; i++) {
  if (headRe.test(lines[i])) { start = i; break; }
}
if (start < 0) {
  console.error('CHANGELOG.md 中找不到版本 v' + version);
  process.exit(1);
}
let end = lines.length;
for (let i = start + 1; i < lines.length; i++) {
  if (/^## /.test(lines[i])) { end = i; break; }
}
const body = lines.slice(start + 1, end).join('\n').trim();
const out = '## 盯盘台 v' + version + '\n\n' + body +
  '\n\n> 仅供个人学习与技术研究，所有行情、指标与提醒均不构成投资建议。\n';
if (process.argv[3]) {
  const dest = path.resolve(process.argv[3]);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out, 'utf8');
  console.log('已生成 v' + version + ' 更新说明：' + dest + '（' + Buffer.byteLength(out) + ' bytes）');
} else {
  process.stdout.write(out);
}
