# Obsidian Community 提交资料（草稿）

状态：**`1.9.2` 未通过 2026-12-19 的 Community 自动审核；`1.9.3` 已发布（[GitHub Actions 运行 50420278768](https://github.com/leeruolin/video-notes-obsidian/actions/runs/50420278768) 成功，[Release 1.9.3](https://github.com/leeruolin/video-notes-obsidian/releases/tag/1.9.3) 已上线），待重新提交审核**。下一步用 Obsidian 账号登录
<https://community.obsidian.md>，在插件开发者后台更新条目并重新提交本仓库。

## 基本信息

- 插件名：**Video Side Notes**
- 插件 ID：`video-side-notes`
- 仓库：`https://github.com/leeruolin/video-notes-obsidian`
- 作者：`liruolin`
- 最低 Obsidian 版本：`1.7.2`（`Workspace.revealLeaf` 自 1.7.2 起提供）
- 仅桌面端：`true`（使用 Obsidian 桌面端的内嵌网页视图）
- 许可证：MIT
- 版本：`1.9.3`；tag 与 `manifest.json` 一致（`1.9.3`，不加 `v`）
- 插件 ID 变更：旧 ID `video-notes-obsidian` 被 Community 拒为“插件 ID 不允许”，
  1.9.1 起使用 `video-side-notes`；仓库 URL 与旧 tag `1.9.0` 保持不变。
- 插件名变更：原 manifest `name` “视频旁注”被 Community 提示 “This name is not allowed in the directory”；
  按 [Manifest 命名规则](https://docs.obsidian.md/manifest)（英文、仅 Basic Latin、唯一），1.9.2 起 `name`
  改为 `Video Side Notes`。中文说明和界面文案中的“视频旁注”保留；`id` 与仓库 URL 不变。
- 1.9.3 审核修复：重写 manifest 的英文描述并以句点结尾（不含 Obsidian / Plugin）；
  设置页四个手动 `h2` / `h3` / `h4` 标题改用 `Setting.setHeading()`；`minAppVersion` 升至 `1.7.2`；
  `onunload` 不再分离插件视图；并修复回调返回 Promise、非必要类型断言、正则转义、`globalThis`
  和 `builtin-modules` 依赖等 lint 警告。`id`、`name`、Pro 产品标识和仓库 URL 不变。

## 简介

在 Obsidian 侧栏里一边看网页视频，一边写带时间戳的 Markdown 笔记；支持截图、
页面收藏、学习时间统计、AI 学习助手（课件、忠实整理与可撤销、联网查证、
AI 对话与长期记忆）和学习日报 / 周报 / 月报。核心浏览与笔记功能免费，
学习报告和全部 AI 功能为 **¥20 一次性买断**的 Pro 功能。

## 收费披露（供审核）

- 选择目录标签：**Optional payments**。
- 免费范围：侧栏网页视频、播放控制、左右切换、时间戳、截图、页面收藏与书签同步、
  仅音频、观看记录与续播；学习计时也会在本地自动记录。
- Pro 范围：学习日报 / 周报 / 月报和全部 AI 功能，**¥20 一次性买断**，不是订阅。
- 购买方式：**支付宝**扫码付款，**¥20 一次性买断**；插件 Pro 购买窗口内嵌作者的支付宝收款码。
  购买者在付款备注中填写接收邮箱，作者核对到账后把授权码发送到该邮箱，售后也通过邮件联系。
- 授权码交付：购买者凭付款备注中的邮箱领取 `VNPRO1...` 离线授权码，在插件设置内本地校验；
  插件不上传授权码，不绑定设备，不依赖作者服务器。校验算法在公开源码中，属于
  开源插件里的付费解锁门槛，不是强 DRM。

## 评审附注

- 不收集遥测，不需要作者账号或服务器。
- 联网场景均为用户操作触发：打开用户指定的网页、用户配置的 AI 服务商 API，
  以及 Pro 用户开启联网查证时搜索可信站点。搜索词是学习笔记的短摘要。
- 网页视频由桌面端内嵌浏览器渲染，适用 `isDesktopOnly: true`。
- 公开仓库、`1.9.3` Release、手动安装包与支付宝收款码已上线；
  Obsidian Community 重新提交及真实付款核验仍待完成。
- 发布附件必须且只需：`main.js`、`manifest.json`、`styles.css`。

已确认 tag `1.9.3` 的 GitHub Actions 运行 50420278768 成功，Release 包含
`main.js`、`manifest.json`、`styles.css` 三个附件，且与本机构建逐字节一致。
下一步用 Obsidian 账号登录 Community 开发者后台，在 1.9.2 的审核条目上更新版本、重新提交。
