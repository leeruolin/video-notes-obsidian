# 上线 Obsidian Community 清单

状态：**1.9.3 已由 GitHub Actions 发布（运行 50420278768 成功，`main` `efbc760`、tag `1.9.3`），并已通过 Community 自动审核；[Community 目录](https://community.obsidian.md/plugins/video-side-notes) 的 Current version 已显示 1.9.3**（2026-12-19）。

> 2026-12-19 修复：Community 提交提示“插件 ID 不允许”，因此 1.9.1 起把插件 ID 从
> `video-notes-obsidian` 改为 `video-side-notes`，并同步更新 `package.json`、`versions.json`、
> `src/pro-config.json` 的 Pro 产品标识、测试、README、PRIVACY 与 release 包。
> 仓库 URL <https://github.com/leeruolin/video-notes-obsidian>、旧 tag `1.9.0` 和旧 Release 保留不变。

> 2026-12-19 再次修复：Community 提示 “This name is not allowed in the directory”。原因是 manifest
> `name` “视频旁注”不符合 [Manifest](https://docs.obsidian.md/manifest) 的命名规则（英文、仅 Basic Latin，
> 不能含 Obsidian 或 Plugin，且必须唯一）。1.9.2 起 `name` 改为 `Video Side Notes`；`id`、
> Pro 产品标识、仓库 URL 不变。1.9.1 的 tag / Release 保留。

> 2026-12-19 审核反馈修复（1.9.3）：Community 自动审核指出 `manifest.json` 的 `description`
> 含不允许的 “Obsidian” 且未以标点结尾；设置页仍使用手写 `h2` / `h3` / `h4` 标题；
> `Workspace.revealLeaf` 为 `@since 1.7.2` 的 API，但 `minAppVersion` 仍为 `1.5.0`；
> `onunload` 中分离了插件视图。另有非必要类型断言、事件回调返回 Promise、正则转义、
> `globalThis` 和 `builtin-modules` 依赖等 lint 警告。1.9.3 逐项修复：`description` 改为英文并加句末标点，
> 四个设置标题改用 `Setting.setHeading()`，`minAppVersion` 和 `versions.json["1.9.3"]` 升至 `1.7.2`，
> 移除 `detachLeavesOfType`，并清理上述 lint 警告。`id`、`name`、Pro 产品标识与仓库 URL 不变。

## 官方规则与前置条件

- 新插件需要**公开的 GitHub 仓库**，通过 [community.obsidian.md](https://community.obsidian.md)
  开发者后台连接 GitHub 并提交；目前不接受新的闭源插件。
- 仓库需要 `LICENSE`、`README.md`、`manifest.json`、`versions.json` 和可构建的源码。
  本仓库已选 **MIT License**。
- `manifest.json` 的 `name` 必须符合 [Manifest 命名规则](https://docs.obsidian.md/manifest)：英文、仅 Basic Latin，
  不能含 `Obsidian` 或 `Plugin`，不用 emoji / 特殊标点，并且全目录唯一。
- 发布 GitHub Release 时，**tag 必须与 `manifest.json` 的 `version` 完全一致**（例如 `1.9.3`，不加 `v`）；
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

- [x] `manifest.json`：`id=video-side-notes`、`name=Video Side Notes`、`version=1.9.3`、
  `minAppVersion=1.7.2`、`isDesktopOnly=true`；英文描述不含禁用词并以句点结尾。
- [x] 插件 ID 更正：`id=video-side-notes`（旧 `id=video-notes-obsidian` 被 Community 拒绝），
  Pro 产品标识 `video-side-notes`、安装目录 `.obsidian/plugins/video-side-notes/` 与 README / PRIVACY 同步。
- [x] `versions.json` 包含 `1.9.3 → 1.7.2`；`main.js`、`manifest.json`、`styles.css` 同源构建。
- [x] `README.md` 含安装、功能、隐私、验证环境和已知限制；`docs/` 有截图。
- [x] `PRIVACY.md`；`LICENSE`（MIT）。
- [x] `npm test`、`npm run typecheck`、`npm run build` 通过；自动测试 133 项。
- [x] `.github/workflows/release.yml`：推送版本 tag 后自动测试、构建并创建 GitHub Release。
- [x] Pro 授权层：¥20 买断、离线 VNPRO1 授权码、免费 / Pro 门禁、设置页状态与解锁窗口。
- [x] 公开仓库 <https://github.com/leeruolin/video-notes-obsidian> 已推送 `main`（`efbc760`）和 tag `1.9.3`；
  [GitHub Actions 运行 50420278768](https://github.com/leeruolin/video-notes-obsidian/actions/runs/50420278768)
  成功，[Release 1.9.3](https://github.com/leeruolin/video-notes-obsidian/releases/tag/1.9.3) 的三个附件
  `main.js`、`manifest.json`、`styles.css` 与本机构建逐字节一致。
- [x] Obsidian Community 自动审核通过：<https://community.obsidian.md/plugins/video-side-notes> 显示
  **Current version 1.9.3**、**Compatible with Obsidian 1.7.2**（2026-12-19 检查）。

## 仍需账号持有人处理

1. **Obsidian Community**：1.9.3 的自动审核已通过，目录已将 Current version 更新为 1.9.3，无需再次提交。
   如开发者后台仍显示旧提示，刷新 <https://community.obsidian.md> 查看最新状态。
2. **收款渠道和购买方式**：已配置作者的**支付宝**收款码（¥20，收款方 `林sir(**林)`），
   不走爱发电。源图位于 `docs/alipay-qr.jpg`，插件通过 `src/pro-payment.ts` 内嵌 data URL
   显示，`src/pro-config.json` 中 `paymentPayee` 为收款方说明。
   付款流程：在 Pro 授权窗口扫码付款 ¥20，**付款时在「备注」中填写接收授权码的邮箱** →
   作者核对到账后，用 `scripts/license.mjs` 生成 VNPRO1 码并发送到该邮箱；售后通过邮件回复。
   邮箱由买家在转账时提供，插件不读取、不保存该邮箱。
3. **授权码交付**：每笔订单成功后在作者本机运行
   `node scripts/license.mjs issue --order <支付宝交易号> --buyer <称呼>`，把生成的 `VNPRO1...`
   码发送到买家付款备注中的邮箱。买家在 **设置 → 视频旁注 Pro → 输入 Pro 授权码** 粘贴并保存。
   插件离线校验，不发任何激活请求。脚本和授权码生成私钥能力不放进 Release 附件。
4. **目录标签**：选择 **Optional payments**，README 已写明 ¥20 买断、免费范围与 Pro 范围。

## 已确定的 Pro 方案

- 免费版（MIT / 公开源码）：侧栏网页视频、播放控制、时间戳、截图、页面收藏与书签、
  仅音频、观看记录与续播；学习计时仍会在本地自动记录。
- Pro 版：**¥20 一次性买断**，解锁学习日报 / 周报 / 月报和全部 AI 功能
  （AI 课件、整理笔记与撤销、自定义提示词、联网查证、AI 对话与长期记忆、
  AI 笔记工具、阶段学习计划）。
- 授权方式是离线 VNPRO1 码；这是开源插件里的付费解锁门槛，**不是强 DRM**。
  授权不绑定设备，插件不上传授权码。算法在源码中公开，买家应知悉这一点。
  1.9.1 起授权码内的 Pro 产品标识随插件 ID 改为 `video-side-notes`
  （`src/pro-config.json` 的 `product`，`scripts/license.mjs` 会自动读取）；1.9.0 生成的旧标识
  `video-notes-obsidian` 授权码不会被 1.9.1 接受。此前尚未正式开卖，没有已售授权码需要迁移。
- 使用**支付宝**收款，买家在转账备注中留邮箱，作者核对到账后发授权码到该邮箱，售后通过邮件联系。
  收款码已嵌入插件；GitHub 仓库与 Release 已上线，Community 目录已显示当前版本 1.9.3（自动审核通过）。
  真实付款流程尚待作者核验。

## 提交后的维护

- 每个新版本更新 `manifest.json`、`package.json`、`versions.json` 和 README，重新构建并打新 tag。
- 已把 README 中的审核状态改为 [Obsidian Community 目录](https://community.obsidian.md/plugins/video-side-notes) 安装说明（当前版本 1.9.3）。
