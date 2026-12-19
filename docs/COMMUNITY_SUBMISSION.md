# Obsidian Community 提交资料

状态：**1.9.4「全部功能免费」已发布（GitHub Actions 运行 50444291332 成功，tag `1.9.4`，`main` `ee45c60`），等待 Community 目录自动刷新。** 上一版 1.9.3 已通过 Community 自动审核（2026-12-19）。

## 基本信息

- 插件名：**Video Side Notes**
- 插件 ID：`video-side-notes`
- 仓库：`https://github.com/leeruolin/video-notes-obsidian`
- 作者：`liruolin`
- 最低 Obsidian 版本：`1.7.2`（`Workspace.revealLeaf` 自 1.7.2 起提供）
- 仅桌面端：`true`（使用 Obsidian 桌面端的内嵌网页视图）
- 许可证：MIT
- 版本：`1.9.4`；tag 与 `manifest.json` 一致（`1.9.4`，不加 `v`）
- 目录标签：**Free**
- 插件 ID 变更：旧 ID `video-notes-obsidian` 被 Community 拒为“插件 ID 不允许”，1.9.1 起使用 `video-side-notes`；仓库 URL 与旧 tag `1.9.0` 保持不变。
- 插件名变更：原 manifest `name` “视频旁注”被 Community 提示 “This name is not allowed in the directory”；按 [Manifest 命名规则](https://docs.obsidian.md/manifest)（英文、仅 Basic Latin、唯一），1.9.2 起 `name` 改为 `Video Side Notes`。中文说明和界面文案中的“视频旁注”保留；`id` 与仓库 URL 不变。
- 1.9.3 审核修复：重写 manifest 的英文描述并以句点结尾（不含 Obsidian / Plugin）；设置页四个手动标题改用 `Setting.setHeading()`；`minAppVersion` 升至 `1.7.2`；`onunload` 不再分离插件视图；并修复回调返回 Promise、非必要类型断言、正则转义、`globalThis` 和 `builtin-modules` 依赖等 lint 警告。

## 简介

在 Obsidian 侧栏里一边看网页视频，一边写带时间戳的 Markdown 笔记；支持截图、
页面收藏、学习时间统计、AI 学习助手（课件、忠实整理与可撤销、联网查证、
AI 对话与长期记忆）和学习日报 / 周报 / 月报。自 1.9.4 起全部功能免费。

## 免费声明（供审核）

- 目录标签：**Free**。
- 自 1.9.4 起所有功能均可免费使用：侧栏网页视频、播放控制、左右切换、时间戳、截图、页面收藏与书签同步、仅音频、观看记录与续播、学习日报 / 周报 / 月报，以及全部 AI 功能。没有 Pro 版、付费、订阅、内购、授权码或解锁窗口。
- 插件不提供内置模型或 API 额度；AI 功能使用用户自己配置的 API 地址、Key 和模型，第三方 API 可能由用户自行向服务商付费。
- 插件已删除全部收费入口、授权码校验和付款图片；仓库与文档不再提供任何购买或支付方式。

## 评审附注

- 不收集遥测，不需要作者账号或服务器。
- 联网场景均为用户操作触发：打开用户指定的网页、用户配置的 AI 服务商 API，以及用户开启联网查证时搜索可信站点。搜索词是学习笔记的短摘要。
- 网页视频由桌面端内嵌浏览器渲染，适用 `isDesktopOnly: true`。
- 发布附件必须且只需：`main.js`、`manifest.json`、`styles.css`。
- 历史记录：1.9.1 修复插件 ID，1.9.2 修复插件名称，1.9.3 修复 Community 自动审核发现的问题，1.9.4 改为全部功能免费。
- 1.9.4 已发布：[GitHub Actions 运行 50444291332](https://github.com/leeruolin/video-notes-obsidian/actions/runs/50444291332) 成功，[Release 1.9.4](https://github.com/leeruolin/video-notes-obsidian/releases/tag/1.9.4) 的三个附件 `main.js`、`manifest.json`、`styles.css` 与本机构建逐字节一致。
