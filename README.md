# 🏆 个人成就展示网站

一个基于 Astro 构建的个人成就展示网站，用于记录和展示玩过的游戏、看过的电影、读过的书籍。

## ✨ 特性

- 📝 **双数据源支持**：
  - Markdown + Front Matter（适合技术用户，版本控制）
  - Notion 数据库（适合非技术用户，可视化编辑）
- 🎨 简洁现代的 UI 设计，响应式布局
- ⚡ 基于 Astro 的静态站点生成，速度快、性能优
- 🚀 通过 GitHub Actions 自动部署到 GitHub Pages
- 📊 自动统计和展示数据分析
- 🏷️ 支持标签、评分、封面等丰富元数据
- 🔄 可设置定时自动从 Notion 拉取最新数据

## 📦 技术栈

- **框架**: [Astro](https://astro.build/) - 静态站点生成器
- **语言**: TypeScript
- **数据源**:
  - Markdown + YAML Front Matter
  - [Notion API](https://developers.notion.com/) (可选)
- **部署**: GitHub Pages + GitHub Actions
- **样式**: 原生 CSS（使用 CSS 变量）

## 🚀 快速开始

### 前置要求

- Node.js 18+
- npm 或 yarn

### 安装依赖

```bash
npm install
```

### 本地开发

```bash
npm run dev
```

访问 `http://localhost:4321/games` 查看游戏列表。

如果需要在本地调用 `/api/*`（Vercel Serverless Functions）并访问 Notion，请先安装 Vercel CLI，再使用：

```bash
npm i -g vercel
```

```bash
vercel dev
```

为什么要装 Vercel CLI：
1. `astro dev` 不会启动 `api/` 下的 Vercel Serverless Functions，导致本地无法访问 Notion。
2. `vercel dev` 会在本地模拟 Vercel 运行环境，能够正常代理 `/api/*`，与线上行为一致。
3. 统一本地与线上调试路径，减少部署后才发现的问题。

### 构建生产版本

```bash
npm run build
```

构建产物将生成在 `dist/` 目录。

### 预览生产版本

```bash
npm run preview
```

## 📁 项目结构

```
life-achievements/
├── .github/
│   └── workflows/
│       └── deploy.yml          # GitHub Actions 自动部署
├── src/
│   ├── content/
│   │   ├── config.ts           # Content Collections 配置
│   │   ├── games/              # 游戏 Markdown 文件
│   │   ├── movies/             # 电影 Markdown 文件
│   │   └── books/              # 书籍 Markdown 文件
│   ├── lib/
│   │   └── notion.ts           # Notion API 集成模块
│   ├── layouts/
│   │   └── Layout.astro        # 基础页面布局
│   ├── components/
│   │   ├── Header.astro        # 导航栏
│   │   └── Card.astro          # 卡片组件
│   └── pages/
│       ├── index.astro         # 首页
│       ├── games.astro         # 游戏列表页 (Markdown)
│       ├── games/[slug].astro  # 游戏详情页 (Markdown)
│       ├── games-notion.astro  # 游戏列表页 (Notion)
│       ├── games-notion/[slug].astro  # 游戏详情页 (Notion)
│       ├── movies.astro        # 电影列表页
│       ├── movies/[slug].astro # 电影详情页
│       ├── books.astro         # 书籍列表页
│       └── books/[slug].astro  # 书籍详情页
├── public/
│   └── images/                 # 静态资源（封面图片等）
├── astro.config.mjs            # Astro 配置
├── tsconfig.json               # TypeScript 配置
└── package.json
```

## 📝 如何添加游戏

### 添加游戏的完整流程（实时更新，无需部署！）

**步骤 1：在 Notion 中添加游戏**
1. 打开你的 Notion 游戏数据库
2. 点击 **"+ New"** 或按 `Ctrl/Cmd + N`
3. 填写游戏信息：
   - **Name**: 游戏名称（必填）
   - **平台**: 下拉选择 PC/Switch/PS5 等
   - **评分**: 选择 ⭐~⭐⭐⭐⭐⭐
   - **开始日期**: 选择日期（可选）
   - **完成日期**: 选择日期（可选）
   - **完成状态**: 自动生成（Formula，无需手动填写）
   - **标签**: 多选标签，如 RPG, 开放世界
   - **最爱**: 勾选表示最爱 ❤️
   - **链接**: 粘贴平台页面 URL（可选）
   - **封面**: 上传图片（可选）
   - **评价**: 写下你的游戏体验（可选）
4. 保存

**步骤 2：查看更新**

✅ **无需任何操作！** 刷新网页即可看到最新数据！

- 本地：`http://localhost:4321/games`
- 线上：`https://life-achievements.vercel.app/games`

**实时更新原理**：
- 使用 Vercel Serverless Function 实时调用 Notion API
- 每次访问页面都获取最新数据，0 延迟
- Token 安全存储在 Vercel 环境变量中
- 完全免费（Vercel 免费额度对个人使用足够）

---

### Notion 数据库字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| Name | Title | ✅ | 游戏名称 |
| 平台 | Select | ✅ | 游戏平台，选项：PC, Switch, PS5, PS4, Xbox |
| 评分 | Select | ✅ | 评分，选项：⭐, ⭐⭐, ⭐⭐⭐, ⭐⭐⭐⭐, ⭐⭐⭐⭐⭐ |
| 开始日期 | Date | ❌ | 开始游玩的日期 |
| 完成日期 | Date | ❌ | 完成日期 |
| 完成状态 | Formula | ✅ | 公式：`not empty(prop("完成日期"))` |
| 标签 | Multi-select | ❌ | 游戏标签，如：RPG, 开放世界, 动作 |
| 最爱 | Checkbox | ❌ | 勾选表示这是你最爱的游戏 ❤️ |
| 链接 | URL | ❌ | 平台页面链接（Steam/主机商店等） |
| 封面 | Files | ❌ | 游戏封面图片 |
| 评价 | Rich Text | ❌ | 你的详细游戏评价和体验 |

---

### 首次配置 Notion 集成

如果你还没有配置 Notion：

1. **创建 Integration**: https://www.notion.so/my-integrations
2. **创建游戏数据库**并添加上述字段
3. **连接 Integration**: 数据库右上角 `•••` → "Add connections" → 选择你的 Integration
4. **配置凭据**: 将 Token 和 Database ID 添加到 `.env` 文件
5. **测试连接**: `npm run test:notion`
6. **配置 GitHub Secrets**: 在仓库设置中添加 `NOTION_TOKEN` 和 `NOTION_GAMES_DB_ID`

---

## 📝 如何添加电影和书籍

### 添加电影

在 `src/content/movies/` 目录下创建新的 `.md` 文件：


```markdown
---
title: "电影名称"
director: "导演名字"
year: 2024
rating: 5
watchDate: "2024-01-01"
tags: [科幻, 动作]
cover: "/images/movie-poster.jpg"
favorite: true
---

## 观影感受

在这里写下你的观影体验。
```

## 📝 添加电影和书籍

目前电影和书籍使用 Markdown 文件管理。

### 添加电影

在 `src/content/movies/` 目录下创建新的 `.md` 文件：

```markdown
---
title: "书名"
author: "作者名字"
rating: 5
readDate: "2024-01-01"
tags: [小说, 科幻]
cover: "/images/book-cover.jpg"
favorite: true
---

## 阅读感受

在这里写下你的阅读笔记和思考。
```

## 🚀 部署到 Vercel（推荐，实时更新）

### 一键部署

1. **推送代码到 GitHub**
   ```bash
   git add .
   git commit -m "迁移到 Vercel"
   git push
   ```

2. **导入到 Vercel**
   - 访问：https://vercel.com/new
   - 选择你的 GitHub 仓库
   - Framework Preset 自动识别为 "Astro"
   - 点击 **"Deploy"**

3. **配置环境变量**

   部署后，在 Vercel 项目设置中添加环境变量：
   - Settings → Environment Variables
   - 添加：
     - `NOTION_TOKEN` = 你的 Notion Token
     - `NOTION_GAMES_DB_ID` = 你的数据库 ID
   - 点击 Save

4. **重新部署**
   - Deployments → 点击最新部署右侧的 `...` → Redeploy

5. **完成！**
   - 访问你的 Vercel 域名（如 `https://life-achievements.vercel.app`）
   - 现在 Notion 更新后刷新网页即可看到最新数据！

---

## 🌐 备选：部署到 GitHub Pages（静态，需手动/定时构建）

### 方式一：部署到根域名（推荐）

**最简单的方式，本地和线上完全一致！**

1. **创建仓库**：仓库名必须是 `your-username.github.io`
2. **配置已完成**：`astro.config.mjs` 中 base 已注释，无需修改
3. **推送代码**：
   ```bash
   git remote set-url origin https://github.com/your-username/your-username.github.io.git
   git push -u origin main
   ```
4. **启用 Pages**：Settings → Pages → Source 选择 "GitHub Actions"
5. **访问**：`https://your-username.github.io`

### 方式二：部署到子路径

如果仓库名是 `life-achievements`：

1. **修改配置**：编辑 `astro.config.mjs`，取消注释：
   ```javascript
   base: '/life-achievements',  // 取消注释这一行
   ```
2. **推送代码**：
   ```bash
   git add .
   git commit -m "Add base path"
   git push origin main
   ```
3. **启用 Pages**：Settings → Pages → Source 选择 "GitHub Actions"
4. **访问**：`https://your-username.github.io/life-achievements`

💡 **详细步骤**：查看 `DEPLOYMENT_GUIDE.md`

## 🎨 自定义样式

所有全局样式定义在 `src/layouts/Layout.astro` 中，使用 CSS 变量方便自定义：

```css
:root {
  --color-primary: #3b82f6;      /* 主题色 */
  --color-bg: #ffffff;           /* 背景色 */
  --color-text: #1f2937;         /* 文字色 */
  /* ... 更多变量 */
}
```

## 📊 数据统计

网站会自动统计和展示：

- 游戏/电影/书籍总数
- 平均评分
- 最爱内容数量
- 游戏总时长
- 最近添加的内容

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

## 📄 许可

MIT License

## 🙏 致谢

- [Astro](https://astro.build/) - 出色的静态站点生成器
- [GitHub Pages](https://pages.github.com/) - 免费的静态网站托管服务

---

⭐ 如果这个项目对你有帮助，请给它一个 Star！

## Diary 打卡

本机运行 `npm run dev`，打开 `http://localhost:4321/todo`。使用 `/todo?demo=1` 可以在当前标签页体验，不会写入 Notion。真实模式使用 `NOTION_TOKEN`，对应的集成需要连接 Diary 和 Diary Tasks 两张表。正文保存在 Diary 页面里，任务通过 Diary 关联。

部署前在 Vercel 的目标环境设置独立的随机密码 `DIARY_PASSWORD`，并确保已配置 `NOTION_TOKEN`。线上通过 HTTPS 打开打卡页时，浏览器会要求登录，用户名为 `diary`。请勿使用 Notion 账号密码或把凭证提交到 Git。未设置访问密码时，生产构建会拒绝访问打卡页面和接口。旧版 `/api/todo-*` 接口也需要同一凭证。

运行 `node --test tests/*.test.js` 检查日记与任务逻辑，运行 `npm run build` 完成类型检查和生产构建。
