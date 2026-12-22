# puce-system · 中职公共基础课普测学习答题系统

[![CI](https://github.com/wwwlllccc0909/puce-system/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwlllccc0909/puce-system/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wwwlllccc0909/puce-system?color=3D7A1C)](https://github.com/wwwlllccc0909/puce-system/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **English Summary:** An open-source full-stack exam & practice web platform built with **React 19, TypeScript, Vite 8, Tailwind CSS v4, Express, PostgreSQL, KaTeX, and Three.js**. It features a structured 120-minute / 200-point / 93-question exam blueprint, real-time draft auto-save with deadline-synced countdown, LaTeX math rendering, salted `scrypt` authentication with rate limiting & cloud score sync, and three switchable high-translucency **Liquid Glass** animated themes (Daytime Winter Snowfall, 3D Asteroid Belt with Shooting Stars, and Classic Light).

基于 **React + TypeScript + Tailwind CSS + Express + PostgreSQL** 构建的全栈学习答题系统，内置 120 分钟 / 200 分 / 93 题标准试卷蓝图与六科目动态抽题判分机制，并提供三套高透液态玻璃（Liquid Glass）动态背景主题。

## 核心特性

- **标准试卷结构与多模式练习**
  - 内置 120 分钟、200 分、93 题的六科目（思想政治、语文、历史、数学、英语、信息技术）四题型（单选、多选、判断、简答）标准蓝图。
  - 支持综合模拟考试、学习测试（即时出答案与解析）、随机 10 题小测、分科目专项测验与自定义题量。
- **考中草稿防丢与精准计时**
  - 按账号隔离的本地答题草稿自动暂存，误刷新或意外关闭页面后可一键继续答题或放弃草稿。
  - 基于截止时间戳（`deadlineAt - Date.now()`）精准校时，监听 `visibilitychange` 防止后台/息屏降频漂移，并内置 `beforeunload` 误刷新拦截。
- **LaTeX 数学公式渲染与快捷操作**
  - 集成 KaTeX，支持题干与选项中行内/块级公式混排渲染。
  - 支持键盘快捷键（`A`-`D` 选项、方向键切题），并在输入或弹窗状态下自动屏蔽。
- **账号系统、云端同步与安全加固**
  - 使用 `scrypt` 加盐哈希存储密码，支持会话令牌 30 天过期自动清理、登录/注册接口滑动窗口限流、常量时间管理员令牌校验。
  - 成绩记录与简答题手动评分自动同步至 PostgreSQL；支持删除二次确认、考试资格远程监听与管理员消息通知。
- **三套高透液态玻璃动态主题（可一键循环切换）**
  - **冬季白天雪景（默认）**：晴朗蓝空、冬日暖阳、柔和飘云、平滑分层雪山与三景深雪松林，搭配冷蓝衬底高可见度飘雪、六角冰晶与雪地微闪。
  - **3D 小行星带星空**：按需懒加载 Three.js 实时渲染的陨石坑行星与 4200 颗开普勒轨道翻滚岩石，叠加 Canvas 多色温闪烁繁星与不定时斜角划过的流星。
  - **经典浅色**：清雅晨雾纸面与纯净无玻璃风格。
- **性能优化**
  - 首页优先调用轻量聚合统计接口 `GET /api/questions/stats`（兼容回退全量统计）。
  - `ExamRoomView`、`RecordsView`、`ResultView`、`RichMathText`、`AsteroidBeltPlanet` 均已按需拆包懒加载。

## 技术栈

- **前端**：React 19、TypeScript、Vite 8、Tailwind CSS v4、KaTeX、Three.js、Lucide Icons
- **后端**：Express 4、Node.js（`tsx` 运行时）、PostgreSQL（`pg` 连接池，适配 Neon Postgres）
- **测试**：Node.js 内置测试运行器（`tsx --test`）

## 项目结构

```text
puce-system/
├─ db/
│  └─ migration-001-exam-eligibility.sql  # 数据库迁移参考脚本（服务端启动也会自动 ensureSchema）
├─ public/                                # 静态资源与站点图标
├─ src/
│  ├─ components/                         # 业务视图、弹窗与三套动态背景组件
│  │  ├─ AsteroidBeltPlanet.tsx           # Three.js 3D 小行星带星球场景
│  │  ├─ SpacePlanetField.tsx             # 星球主题（含闪烁繁星与流星）
│  │  ├─ WinterSnowField.tsx              # 冬季白天雪景主题（SVG 雪山雪松 + Canvas 飘雪）
│  │  ├─ ExamRoomView.tsx                 # 答题室（精准计时、草稿暂存、快捷键）
│  │  ├─ HomeView.tsx                     # 首页考试大纲与测验入口
│  │  ├─ RecordsView.tsx                  # 成绩记录列表（含删除二次确认）
│  │  ├─ ResultView.tsx                   # 成绩详情与错题复盘
│  │  └─ ...
│  ├─ data/blueprint.ts                   # 考试蓝图与科目/题型定义
│  ├─ services/                           # 前端 API 与账号/同步/草稿存取封装
│  ├─ types/exam.ts                       # TypeScript 类型定义
│  ├─ utils/
│  │  ├─ examEngine.ts                    # 组卷、适配、判分与快捷键纯逻辑
│  │  └─ examEngine.test.ts               # 单元测试
│  ├─ App.tsx                             # 应用入口与主题/会话/懒加载调度
│  └─ index.css                           # 液态玻璃样式与三套主题视觉变量
├─ server.ts                              # Express API 与静态托管服务
├─ .env.example                           # 环境变量示例
├─ vite.config.ts
└─ package.json
```

## 快速启动

### 环境要求

- Node.js 20+
- PostgreSQL 数据库（仅在启动全栈后端 `server.ts` 时需要；若仅预览前端界面与主题效果，可跳过数据库配置）

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env` 并填写真实配置：

```bash
cp .env.example .env
```

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 全栈必填 | PostgreSQL 连接串（如 Neon Postgres） |
| `PORT` | 可选 | 后端监听端口，默认 `8000` |
| `ADMIN_TOKEN` | 管理接口必填 | 调用 `/api/admin/eligibility` 时使用的管理员令牌 |
| `VITE_EXAM_API_BASE_URL` | 可选 | 外部题库 API 基地址，留空默认使用同源 `/api` |

### 3. 启动项目

- **全栈开发模式**（需要已配置 `DATABASE_URL`）：

```bash
npm run dev
```

- **仅前端预览模式**（无需数据库，可查看界面布局与动态主题效果）：

```bash
npx vite --host 0.0.0.0 --port 5173
```

## 测试与构建

```bash
# 运行核心引擎单元测试
npm test

# TypeScript 类型检查
npm run lint

# 生产构建
npm run build
```

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
