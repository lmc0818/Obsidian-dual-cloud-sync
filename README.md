# Dual Cloud Sync

[![最新版本](https://img.shields.io/github/v/release/lmc0818/Obsidian-dual-cloud-sync)](https://github.com/lmc0818/Obsidian-dual-cloud-sync/releases)
[![许可证](https://img.shields.io/github/license/lmc0818/Obsidian-dual-cloud-sync)](./LICENSE)

**作者：lmc0818**

Obsidian 双云同步插件，可自由切换 **百度网盘（官方 OpenAPI）** 与 **夸克网盘（Web API）**。云端保存**真实目录与文件**，脱离 Obsidian 也可直接在网盘客户端浏览、下载和编辑；同时提供「先读清单、按需下载」模式以控制本地拉取量。

支持 **Windows、macOS、Linux、Android、iOS** 四端（含 iPadOS）运行，最低要求 Obsidian 1.11.4（桌面与移动端均需 1.11.4 及以上，以使用 `SecretStorage` 与 Web Crypto）。

## 核心特性

- **双后端可切换**：云朵入口或设置页随时切换百度 / 夸克，两套云端状态与同步基线彼此隔离。
- **真实目录镜像**：按原有相对路径在网盘创建目录与文件，不使用私有对象格式。
- **六种同步模式**：双向同步、仅发送、仅发送（覆盖云端变更）、仅接收、仅接收（还原本地变更）、上传真实文件 · 远端仅清单。
- **三方比对与冲突保护**：以「本地文件 / 云端文件 / 上次同步基线」逐路径决策，绝不静默覆盖；冲突时双方旧版本分别另存到 `.dual-cloud-sync-conflicts/` 与云端 `(conflict-xxxxxxxx)` 副本。
- **四步坚果云式交互**：同步确认 → 扫描远端 → 任务列表确认 → 执行同步，支持隐藏后恢复、进度显示与随时停止。
- **云端清单按需下载**：只读取文件名、大小与状态，不自动下载正文；支持多文件夹 / 多文件勾选批量下载、逐层浏览、`📁 ..` 返回上一级、返回根目录与面包屑。
- **授权与配置迁移**：百度网页 OAuth 授权（自动唤起浏览器）+ 仅百度网盘显示的配置导出/导入配对码；夸克二维码扫码登录。
- **安全默认与断点续传**：排除 `.obsidian`、`.trash`、`.git`、临时文件与冲突副本；写入前做原子校验，每成功一个文件即增量保存基线，失败或停止后直接续跑剩余操作并复用已上传分片，不从头开始；同步时间戳只在整轮成功时提交。

## 安装

### 方式一：从 GitHub Releases 安装（推荐）

1. 打开 [Releases](https://github.com/lmc0818/Obsidian-dual-cloud-sync/releases)，下载最新版本（当前 [v0.4.21](https://github.com/lmc0818/Obsidian-dual-cloud-sync/releases/tag/v0.4.21)）附件中的 `main.js`、`manifest.json`、`styles.css`。
2. 放到 `<你的 Vault>/.obsidian/plugins/dual-cloud-sync/`（目录不存在则新建）。
3. 在 Obsidian 中打开「设置 → 第三方插件」，点击「重新扫描插件」并启用 **Dual Cloud Sync**。

升级时只需用新 Release 的三个文件覆盖同名文件，再重载插件；`data.json`（账号配置与同步基线）会保留，不会被覆盖。

### 方式二：从仓库发布目录安装

直接复制本仓库 `dist/dual-cloud-sync/` 下的 `main.js`、`manifest.json`、`styles.css` 到同一插件目录，后续步骤同上。

### 方式三：从源码构建

```bash
npm install
npm run package
```

`npm run package` 会执行 TypeScript 类型检查、单元测试与 esbuild 打包，产物输出到 `dist/dual-cloud-sync/`。

## 配置

### 百度网盘（官方 OpenAPI）

1. 在 [百度网盘开放平台](https://pan.baidu.com/union) 创建应用，获取 **AppKey** 与 **SecretKey**，并记录控制台登记的**应用名称**。
2. 在插件设置页填入 AppKey / SecretKey，点击「打开授权网页」完成授权（scope 需包含 `basic,netdisk`），再把授权码粘贴回插件兑换 Token。
3. 「网盘端根目录」必须位于 `/apps/<开放平台登记的应用名称>/...` 下（例如 `/apps/obsidian`），否则开放平台会返回 errno 20020。
4. 如需迁移到另一台设备，可使用设置页的「导出配置 / 导入配置」配对码功能。

### 夸克网盘（Web API）

1. 在设置页切换到夸克网盘，点击二维码登录并用夸克 App 扫码确认。
2. 夸克使用非官方 Web 接口，接口字段与风控策略可能变化；如遇异常可查看插件的「查看同步日志」。

## 四端兼容与移动端登录

插件使用 Obsidian 跨平台 API（`requestUrl`、`DataAdapter`、`SecretStorage`、Web Crypto），不依赖 Node.js 文件系统或桌面专用模块，同一份 `main.js` / `manifest.json` / `styles.css` 可直接用于 Windows、macOS、Linux、Android 与 iOS。

- **百度网盘**：点击「打开百度授权网页」后会在系统浏览器（或移动端内置浏览器）打开官方授权页；由于百度开放平台使用 OOB 授权，登录同意后请复制页面上显示的授权码，切回 Obsidian 粘贴并兑换 Token。若浏览器未自动弹出，可点「复制链接」手动打开。
- **夸克网盘**：二维码可直接在手机相册中识别，也可以用夸克 App 扫码；若无法扫码，可点「复制链接」在系统浏览器打开，或粘贴 Cookie 登录。
- **移动端后台限制**：Android / iOS 可能在切到后台时暂停同步。插件已实现单文件基线增量落盘、剩余操作检查点与分片上传会话续传，重新打开后再次同步即可从中断处继续，不会从头开始。
- **移动端同步量**：建议在手机上先用「上传真实文件 · 远端仅清单」或按需下载控制流量，并将「单文件大小上限」调低以适应移动网络与内存。

## 使用

点击左侧功能区的 **云朵图标**，选择：

- **立即同步**：按所选同步模式进入四步交互流程；弹窗内可直接切换同步后端。
- **查看远端文件清单**：浏览云端目录、勾选多个文件夹或文件后批量按需下载；顶部可返回上一级、返回根目录或直接返回动作选择。

也可通过命令面板调用：`Dual Cloud Sync：选择同步或查看远端清单`、`立即同步`、`查看远端文件清单`、`测试连接`、`查看同步日志`。

### 双向同步的规则

每次同步读取本地 SHA-256/MD5、云端 MD5/大小/时间戳与上次同步基线，逐路径判断：

| 情形 | 动作 |
| --- | --- |
| 两边内容一致 | 不传输 |
| 仅本地有（或本地相对基线有改动） | 上传 |
| 仅本地有且相对基线未变（云端已删） | 删除本地 |
| 仅云端有（或云端相对基线有改动） | 下载 |
| 仅云端有且相对基线未变（本地已删） | 删除云端 |
| 两边都改了 | 比较 `mtime` 与 `updatedAt` 决定主版本，双方旧版本各留冲突副本 |

MD5 一致时直接判等，不下载正文；仅在元数据不足或可疑时才读取云端正文做 SHA-256 精确比对。若希望本机无条件压过云端，请选择「仅发送：覆盖云端变更」。

## 开发与测试

```bash
npm run typecheck   # TypeScript 严格类型检查
npm test            # Node test runner 单元测试
npm run build       # esbuild 打进 dist/dual-cloud-sync/
npm run package     # typecheck + test + build
```

`preview/settings-ui.html` 与 `preview/remote-list.html` 是可交互的静态模拟网页，可在浏览器中体验设置页、四步同步弹窗与云端清单交互，无需连接真实网盘。

## 目录结构

```text
src/                 插件源码（TypeScript）
  baidu/             百度 OpenAPI 客户端与 OAuth
  quark/             夸克 Web API 客户端与二维码登录
  mirror.ts          三方比对与镜像计划
  sync-engine.ts     扫描、规划、执行与基线提交
  sync-modals.ts     四步交互弹窗
  remote-list*.ts    云端清单与按需批量下载
  vault-io.ts        原子写入与目录创建
dist/dual-cloud-sync/  可直接安装到 Obsidian 的发布产物
tests/               单元与回归测试
preview/             交互模拟网页
scripts/build.mjs    构建脚本
```

## 隐私与安全

- **网络访问**：插件仅直接请求百度网盘官方域名（`*.baidu.com`，用于 OAuth、OpenAPI 与文件传输）和夸克网盘官方域名（`*.quark.cn`、`pds.quark.cn` 等对象存储域名，用于扫码登录、Web API 与文件传输），不经过任何自建或第三方中转服务器。
- **凭据存储**：AppSecret、OAuth Token 与夸克 Cookie 保存在 Obsidian 的 `SecretStorage` 中，不写入 `data.json`；桌面端 1.11.5+ 由操作系统密钥环加密，移动端由 Obsidian 提供的应用内存储承载（不提供操作系统级加密），请在共享设备上谨慎使用。同步基线与日志保存在本地插件 `data.json`（已加入 `.gitignore`，不会进入版本库）。
- **同步范围**：默认排除 `.obsidian` 配置目录、`.trash`、`.git`、临时文件与冲突副本；不会收集遥测数据。
- **第三方服务与风险**：百度网盘使用官方 OpenAPI，夸克网盘使用非官方 Web API，接口字段与风控策略可能变动；账号权限与数据安全分别由百度、夸克平台管理。请勿把导出的配置配对码分享给他人。
- **第三方库**：运行时仅打包 `qrcode-generator`（MIT，用于生成夸克登录二维码）；`typescript`、`esbuild`、`tsx` 仅用于开发与构建，不进入插件产物。

## 许可

[MIT](./LICENSE)
