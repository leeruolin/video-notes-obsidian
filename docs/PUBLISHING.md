# 上线 Obsidian Community 清单

状态：**准备中，尚未提交到 Obsidian Community 目录**（2026-12-19）。

## 官方规则与前置条件

- 新插件需要**公开的 GitHub 仓库**，通过 [community.obsidian.md](https://community.obsidian.md)
  开发者后台连接 GitHub 并提交；目前不接受新的闭源插件。
- 仓库需要 `LICENSE`、`README.md`、`manifest.json`、`versions.json` 和可构建的源码。
  本仓库已选 **MIT License**。
- 发布 GitHub Release 时，**tag 必须与 `manifest.json` 的 `version` 完全一致**（例如 `1.8.0`，不加 `v`）；
  Release 附件应包含 `main.js`、`manifest.json` 和 `styles.css`。
- Obsidian Community 目录没有内置支付，支持在 README 中披露外部支付机制。
  可选标签：Free / Optional payments / Paid。免费开放核心功能并提供付费 Pro 功能时，
  应如实标为 **Optional payments**；README 必须写明哪些功能需要付费。
- 官方参考：
  [提交插件](https://docs.obsidian.md/plugins/releasing/submit-plugin)、
  [提交要求](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)、
  [开发者政策](https://docs.obsidian.md/Developer+policies)、
  [2026 年新目录与付费插件说明](https://obsidian.md/blog/future-of-plugins/)。

## 已完成的本地准备

- [x] `manifest.json`：`id=video-notes-obsidian`、`name=视频旁注`、`version=1.8.0`、
  `isDesktopOnly=true`，描述已覆盖全部主要功能。
- [x] `versions.json` 包含 `1.8.0`；`main.js`、`manifest.json`、`styles.css` 同源构建。
- [x] `README.md` 含安装、功能、隐私、验证环境和已知限制；`docs/` 有截图。
- [x] `PRIVACY.md`；`LICENSE`（MIT）。
- [x] `npm test`、`npm run typecheck`、`npm run build` 通过；自动测试 124 项。
- [x] `.github/workflows/release.yml`：推送版本 tag 后自动测试、构建并创建 GitHub Release。

## 还需要账号持有人执行

1. **GitHub**：登录 GitHub，新建公开仓库（建议 `video-notes-obsidian`），然后在本机授权：
   `gh auth login` 或提供可用的仓库地址/推送方式；之后推送 `main` 和 tag `1.8.0`。
2. 确认 `.github/workflows/release.yml` 在 GitHub Actions 成功运行，并检查 Release 附件
   是否正好是 `main.js`、`manifest.json`、`styles.css`。
3. **Obsidian Community**：用 Obsidian 账号登录 <https://community.obsidian.md>，
   在开发者后台连接 GitHub、添加插件，填写仓库地址并提交审核。
4. **Pro（¥20）方案**：确认免费/付费功能边界与收款渠道后，在 README 做确切的价格披露
   并接入 license key。**在收款渠道和授权码交付流程落地前，不应把 Pro 标成已售或已解锁。**

## 建议的 Pro 发布方案（待确认）

- 免费版（MIT / 公开源码）：侧栏网页视频、播放控制、时间戳、截图、收藏、
  仅音频、观看记录、学习时长与日报/周报/月报。
- Pro 版：**¥20 买断**，面向全部 AI 功能（AI 课件、整理笔记与引用、
  撤销整理、AI 对话与长期记忆、AI 笔记工具、阶段学习计划）。
- 目录标签用 **Optional payments**，README 明确列明“Pro 需外部购买授权码”。
- 收款、授权码生成、客服与退款说明需要用户自己的支付账号或明确授权的第三方渠道。

## 提交后的维护

- 每个新版本更新 `manifest.json`、`package.json`、`versions.json` 和 README，重新构建并打新 tag。
- 审核通过后把 README 顶部“尚未提交”改为社区目录安装说明，补上目录链接。
