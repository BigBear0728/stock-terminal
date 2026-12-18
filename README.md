<div align="center">

# 盯盘台

**单文件 A 股行情终端 —— 不用安装、不用后端，双击 `index.html` 就能看盘**

[![Release](https://img.shields.io/github/v/release/BigBear0728/stock-terminal?style=flat-square&color=2ea44f&label=release)](https://github.com/BigBear0728/stock-terminal/releases)
[![Last commit](https://img.shields.io/github/last-commit/BigBear0728/stock-terminal?style=flat-square)](https://github.com/BigBear0728/stock-terminal/commits/dev)
[![Dependencies](https://img.shields.io/badge/dependencies-none-brightgreen?style=flat-square)](#项目结构)
[![Node](https://img.shields.io/badge/node-%3E%3D%2022-339933?style=flat-square&logo=node.js&logoColor=white)](#开发)
[![Single file](https://img.shields.io/badge/dist-single%20html-blue?style=flat-square)](#项目结构)

[快速开始](#快速开始) · [功能](#功能) · [项目结构](#项目结构) · [开发](#开发) · [数据存储](#数据存储) · [免责声明](#免责声明)

</div>

---

## 简介

盯盘台是一个面向 A 股个人投资者的实时行情终端。它把大盘、板块、个股、持仓和提醒收在一个页面里，构建产物是**一个自包含的 HTML 文件**：没有安装步骤，没有账号服务器，没有依赖目录，拷到 U 盘或放到任意静态服务器都能直接打开。

- 行情直连腾讯 / 新浪 / 东方财富公开接口，浏览器内完成，不经中转
- 账户、自选、持仓等数据保存在浏览器本地，按账户隔离
- 源码拆成 10 个模块维护，一条命令构建、一条命令自检

## 功能

| 模块 | 能力 |
| :--- | :--- |
| **大盘概览** | 上证、深证、创业板、沪深300、科创50、上证50、中证500、中证1000、北证50 九大指数实时卡片；指数分时 / 日K 切换；市场温度（涨跌比、情绪分档、两市成交、涨跌停家数）；涨跌分布；行业与概念板块涨跌幅双榜并可下钻成分股；涨停 / 跌停池与连板梯队 |
| **个股行情** | 分时图与 1 / 5 / 15 / 30 / 60 分钟、日、周多周期 K 线；成交量与量能均线；MACD、KDJ、RSI、WR、CCI、BIAS、ATR、OBV、资金流副图，支持双副图并排；筹码分布；盘口五档；次日涨跌停价推算 |
| **集合竞价** | 09:15-09:30 实时撮合快照：竞价价、竞价涨幅、竞价量 / 额、竞价换手，并与上一交易日竞价额对比；盘后用逐笔回补当日结果 |
| **两融数据** | 个股融资余额、融资买入、融资净买入、融券余额与余量、两融余额占流通市值、5 / 10 日融资净买入（交易所 T-1）；大盘页展示两市融资余额与融资净买入 |
| **ETF 数据** | 场内基金 IOPV 实时估值、溢价率、最新净值、基金份额与规模；盘口数据面板为 ETF 提供独立页签 |
| **技术读数** | 多周期综合打分给出超买 / 中性 / 超卖读数与依据（RSI、乖离、均线排列、MACD 状态），纯技术指标，不含买卖建议 |
| **自选与持仓** | 自选股增删排序、侧栏涨跌概览；持仓数量与成本、市值与浮动盈亏、当日盈亏；账户现金与目标总资产、仓位进度 |
| **提醒** | 关键位到价提醒（自定义价位与备注）；涨停 / 跌停、大单、主力资金异动提醒；提醒中心回看历史记录 |
| **工程** | 一键构建单文件产物；构建期校验版本号、占位符、重复 id、JS 语法；无头 Chrome 跑 15 项冒烟检查；数据导出 / 导入；内置诊断面板 |

## 快速开始

**方式一：直接用**

```text
下载仓库，双击 index.html
```

**方式二：本地静态服务**（个别浏览器对 `file://` 有限制时使用）

```bash
git clone https://github.com/BigBear0728/stock-terminal.git
cd stock-terminal
npx serve .
```

首次打开会要求创建一个**本机账户**（用户名 + 密码），用于区分不同使用者的自选、持仓与提醒数据。账户只存在本机浏览器里，没有注册服务器。

## 项目结构

```text
index.html              构建产物：单文件应用，勿直接编辑
package.json            版本与脚本
src/
├─ index.template.html  页面骨架与构建占位符
├─ app.css              样式
├─ account.js           本机账户：注册 / 登录 / 会话 / 改密
└─ app/                 应用逻辑，按文件名前缀顺序拼接
   ├─ 00-core.js        配置、工具函数、自选
   ├─ 10-analysis.js    技术指标计算与账户总览
   ├─ 20-data.js        行情抓取、K 线、筹码、持仓、备份
   ├─ 30-state.js       运行状态与数据调度
   ├─ 40-ui.js          主界面渲染
   ├─ 50-charts.js      分时 / K 线 / 筹码绘制
   ├─ 60-market.js      大盘指数与板块
   ├─ 70-schedule.js    盘前盘后时钟与刷新节奏
   ├─ 80-alerts-ui.js   提醒中心
   └─ 90-init.js        启动流程
tools/
├─ build.js             构建与静态校验
└─ smoke.js             无头浏览器冒烟测试
```

## 开发

需要 Node.js >= 22；冒烟测试需要本机可用的 Chrome。

| 命令 | 作用 |
| :--- | :--- |
| `npm run build` | 拼接 `src/` 生成 `index.html`，并校验版本号、占位符、重复 id、JS 语法 |
| `npm run smoke` | 起本地服务 + 无头 Chrome，执行 15 项冒烟检查 |
| `npm run check` | 等价于 `build` + `smoke`，提交前跑这个 |

约定：

- 只改 `src/` 与 `tools/`，`index.html` 由构建生成
- `package.json` 的 `version`、`APP_VERSION`、页脚版本号三处必须一致，构建会拦截不一致
- 新增 `src/app/*.js` 时，文件名前缀决定拼接顺序

分支模型：

| 分支 | 用途 |
| :--- | :--- |
| `main` | 已发布版本，对应仓库 Release |
| `dev` | 日常开发，改动先合到这里，验收后再进 `main` |

## 数据存储

自选、持仓、现金、提醒、竞价快照与界面设置保存在浏览器本地，按账户相互隔离；应用本身不连接后端，也不会上传这些数据。清除站点数据会同时清空本地记录，可用内置的导出 / 导入功能做迁移。

## 行情来源

腾讯、新浪、东方财富的公开行情接口，由浏览器直连。接口可用性与字段可能随时变化，页面已做多源回退、失败计数与自动重试，但仍可能出现延迟或缺失。

## 免责声明

> 本项目仅供个人学习与技术研究，所有行情、指标与提醒均不构成投资建议。据此操作，风险自负。
