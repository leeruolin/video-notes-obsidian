# 上线 Obsidian Community 清单

状态：**1.9.4「全部功能免费」已由 GitHub Actions 发布并创建 GitHub Release（运行 50444291332 成功，`main` `ee45c60`、tag `1.9.4`）；[Community 目录](https://community.obsidian.md/plugins/video-side-notes) 当时仍显示 Current version 1.9.3，等待自动审核 / 刷新。** 上一版 1.9.3 已通过 Community 自动审核（2026-12-19）。

## 本次变更：1.9.4 全部功能免费

2026-12-19 作者决定停止收费，把全部功能免费开放，作为吸引用户和给仓库引流的版本。

- 移除 Pro 授权层：删除 `src/pro.ts`、`src/pro-modal.ts`、`src/pro-payment.ts`、`src/pro-config.json`、`scripts/license.mjs`、支付宝收款码和付款截图；移除 `proLicenseKey` 设置、所有 `requirePro` / `isProUnlocked` 门禁、Pro 设置区、PRO 徽标和对应样式。
- 学习日报 / 周报 / 月报和全部 AI 功能直接可用，不再需要授权码、付费、订阅或解锁窗口。旧版 `data.json` 中残留的授权码字段会被设置归一化忽略。
- AI 功能仍使用用户自己的 API 地址、Key 和模型，插件不内置模型或 API 额度，第三方 API 费用由用户向所选服务商支付。
- 同步更新 `manifest.json`、`package.json`、`package-lock.json`、`versions.json`、测试、README、PRIVACY 和本发布文档；版本统一为 **1.9.4**，最低 Obsidian 版本仍为 **1.7.2**，`id=video-side-notes`、`name=Video Side Notes`、仓库 URL 和此前所有 tag / Release 不变。
- Obsidian Community 目录标签应从付费相关选项改为 **Free**；README、隐私政策和提交资料中不再披露任何付费渠道、授权码或购买流程。

## 历史修复记录（保留）

- **1.9.1**：Community 提示插件 ID 不允许，`id` 从 `video-notes-obsidian` 改为 `video-side-notes`，并同步 package、versions、测试、README、PRIVACY 和 release 包。仓库 URL、旧 tag `1.9.0` 和旧 Release 保留；当时同步修改的 `src/pro-config.json` 产品标识为 `video-side-notes`（该文件已在 1.9.4 删除）。
- **1.9.2**：Community 提示名称不允许，`name` 从「视频旁注」改为符合 Manifest 命名规则的 `Video Side Notes`。
- **1.9.3**：根据 Community 自动审核反馈，修改 `description` 为英文并加句末标点；四个手写设置标题改用 `Setting.setHeading()`；`minAppVersion` 升为 `1.7.2`（`Workspace.revealLeaf` 自 1.7.2 起提供）；移除 `onunload` 中的 `detachLeavesOfType`；修复事件回调返回 Promise、非必要类型断言、正则转义、`globalThis` 和 `builtin-modules` 依赖等 lint 问题。

## 官方规则与前置条件

- 仓库需要公开、包含 `LICENSE`（本仓库为 MIT）、`README.md`、`manifest.json`、`versions.json` 和可构建源码。
- `manifest.json` 的 `name` 须英文、仅 Basic Latin、全目录唯一，不能含 Obsidian 或 Plugin。
- 发布 GitHub Release 时 tag 必须与 `manifest.json` 的 `version` 完全一致（如 `1.9.4`，不加 `v`）；Release 附件为 `main.js`、`manifest.json`、`styles.css`。
- 全部功能免费后不提供付费内容，Obsidian Community 目录标签应选择 **Free**，不得再宣传外部支付。
- 官方参考：[提交插件](https://docs.obsidian.md/plugins/releasing/submit-plugin)、[提交要求](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)、[开发者政策](https://docs.obsidian.md/Developer+policies)。

## 已完成（本地）

- [x] `manifest.json`：`id=video-side-notes`、`name=Video Side Notes`、`version=1.9.4`、`minAppVersion=1.7.2`、`isDesktopOnly=true`；英文描述以句点结尾，不含 Obsidian / Plugin，并注明 “All features are free.”。
- [x] `versions.json` 包含 `1.9.4 → 1.7.2`；`package.json` / `package-lock.json` 的版本同为 1.9.4。
- [x] `npm test`（128 项全部通过）、`npm run typecheck`、`npm run build`。
- [x] `.github/workflows/release.yml`：推送版本 tag 后自动测试、构建，并创建带三个必需附件的 GitHub Release。
- [x] README 与 PRIVACY 改为全部功能免费；源码、测试、构建和文档中不再有付费门禁或购买入口。
- [x] 已推送 `main` 与 tag `1.9.4`；[GitHub Actions 运行 50444291332](https://github.com/leeruolin/video-notes-obsidian/actions/runs/50444291332) 成功，[Release 1.9.4](https://github.com/leeruolin/video-notes-obsidian/releases/tag/1.9.4) 非草稿、非预发布，三个附件与本地构建逐字节一致：`main.js`（204083 字节，sha256 `4459e04f240593cfcc9711f3ae724dce2e1c0d5ec20d66ff05c793803f025ff8`）、`manifest.json`（359 字节，sha256 `4d09fab921a21b67fba95b8171d5f1fd5da2a1e6d3d61e2a82e20f68edbe4195`）、`styles.css`（52183 字节，sha256 `58d6c166ebbd03f08250b89f3cabb7ca773775816c9173333bf1d9ddf2c021b7`）。手动安装包为 `release/video-side-notes-1.9.4.zip`。
- [ ] 在 Community 目录确认当前版本更新为 1.9.4，并把目录标签确认为 Free。

## 提交后的维护

- 每个新版本更新 `manifest.json`、`package.json`、`package-lock.json`、`versions.json`、README 与测试，重新构建并打新 tag；不要覆盖或删除已有 tag / Release。
- 状态以 [Community 目录](https://community.obsidian.md/plugins/video-side-notes) 与 [GitHub Releases](https://github.com/leeruolin/video-notes-obsidian/releases) 的公开页面为准。
