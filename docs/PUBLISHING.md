# 上线 Obsidian Community 清单

状态：**准备中，尚未提交到 Obsidian Community 目录**（2026-12-19）。

## 官方规则与前置条件

- 新插件需要**公开的 GitHub 仓库**，通过 [community.obsidian.md](https://community.obsidian.md)
  开发者后台连接 GitHub 并提交；目前不接受新的闭源插件。
- 仓库需要 `LICENSE`、`README.md`、`manifest.json`、`versions.json` 和可构建的源码。
  本仓库已选 **MIT License**。
- 发布 GitHub Release 时，**tag 必须与 `manifest.json` 的 `version` 完全一致**（例如 `1.9.0`，不加 `v`）；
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

- [x] `manifest.json`：`id=video-notes-obsidian`、`name=视频旁注`、`version=1.9.0`、
  `isDesktopOnly=true`，描述已覆盖全部主要功能。
- [x] `versions.json` 包含 `1.9.0`；`main.js`、`manifest.json`、`styles.css` 同源构建。
- [x] `README.md` 含安装、功能、隐私、验证环境和已知限制；`docs/` 有截图。
- [x] `PRIVACY.md`；`LICENSE`（MIT）。
- [x] `npm test`、`npm run typecheck`、`npm run build` 通过；自动测试 129 项。
- [x] `.github/workflows/release.yml`：推送版本 tag 后自动测试、构建并创建 GitHub Release。
- [x] Pro 授权层：¥20 买断、离线 VNPRO1 授权码、免费 / Pro 门禁、设置页状态与解锁窗口。

## 还需要账号持有人执行

1. **GitHub**：作者已提供用户名 `leeruolin`。截至 2026-12-19，该账号还没有公开仓库，
   请登录 GitHub 新建公开空仓库 `video-notes-obsidian`（不要初始化 README），然后在本机授权
   GitHub 推送（`gh auth login` 或配置 SSH / HTTPS 凭据）；之后推送 `main` 和 tag `1.9.0`。
2. 确认 `.github/workflows/release.yml` 在 GitHub Actions 成功运行，并检查 Release 附件
   是否正好是 `main.js`、`manifest.json`、`styles.css`。
3. **Obsidian Community**：用 Obsidian 账号登录 <https://community.obsidian.md>，
   在开发者后台连接 GitHub、添加插件，填写仓库地址并提交审核。
4. **收款渠道和购买链接**：爱发电的赞助方案按月，但「售卖商品 → 上架新商品 → 关联动态」
   可以发布 **一次性付费动态**（买家购买后永久查看，见官方指南
   <https://guide.afdian.com/creator/sell-post>）。请用这个入口上架
   **「视频旁注 Pro · 永久授权」¥20** 的商品，不要用 ¥20/月方案；商品说明请写明
   「一次性买断，凭订单号领取 VNPRO1 授权码，不续费」。把商品页链接提供给开发助手，
   以更新 README、`src/pro-config.json` 和发布地址。**在商品页可购买、授权码能实际交付之前，
   不要对外发布 Pro 或声称已可购买。**
5. **授权码交付**：每笔订单成功后在作者本机运行
   `node scripts/license.mjs issue --order <订单号> --buyer <称呼>`，把生成的 `VNPRO1...`
   码私信发给买家。买家在 **设置 → 视频旁注 Pro → 输入 Pro 授权码** 粘贴并保存。
   插件离线校验，不发任何激活请求。脚本和授权码生成私钥能力不放进 Release 附件。
6. **目录标签**：选择 **Optional payments**，README 已写明 ¥20 买断、免费范围与 Pro 范围。

## 已确定的 Pro 方案

- 免费版（MIT / 公开源码）：侧栏网页视频、播放控制、时间戳、截图、页面收藏与书签、
  仅音频、观看记录与续播；学习计时仍会在本地自动记录。
- Pro 版：**¥20 一次性买断**，解锁学习日报 / 周报 / 月报和全部 AI 功能
  （AI 课件、整理笔记与撤销、自定义提示词、联网查证、AI 对话与长期记忆、
  AI 笔记工具、阶段学习计划）。
- 授权方式是离线 VNPRO1 码；这是开源插件里的付费解锁门槛，**不是强 DRM**。
  授权不绑定设备，插件不上传授权码。算法在源码中公开，买家应知悉这一点。
- 收款使用作者指定的爱发电渠道；GitHub 用户名已确认（`leeruolin`），但仍缺公开仓库、
  商品页 URL 和账号登录授权，因此**尚未提交 Obsidian Community，也尚未正式开卖**。

## 提交后的维护

- 每个新版本更新 `manifest.json`、`package.json`、`versions.json` 和 README，重新构建并打新 tag。
- 审核通过后把 README 顶部“尚未提交”改为社区目录安装说明，补上目录链接。
