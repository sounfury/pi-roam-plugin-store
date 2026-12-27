# 插件商店（Plugin Store）

[English](README.md) | 简体中文

`local.plugin-store` 是一个面向 Pi 所有者（Owner-only）的 Pi Roam 图形化插件商店应用，让你在 Pi Roam 内一站式浏览、搜索、安装、更新与管理各类插件。可直接从**主页卡片**、**设置 → 这台 Pi → 插件商店**或 **`⌘K` → 打开插件商店**进入，完整支持**简体中文**与**英文**界面。

![插件商店主界面](docs/screenshots/store-zh.png)

## 实机截图

### 主页入口卡片

![主页上的插件商店卡片](docs/screenshots/home-zh.png)

### 插件详情与原生安装/管理

![插件详情弹窗](docs/screenshots/details-zh.png)

## 安装方式

在运行 Pi Roam 的主机终端中执行：

```bash
pi-roam plugin install git:github.com/sounfury/pi-roam-plugin-store
```

或直接在 Pi Roam 界面中打开 **插件 → 添加插件**，粘贴 `git:github.com/sounfury/pi-roam-plugin-store`，点击 **查找（Look up）** 后确认安装。

运行要求：Pi Roam 1.11.0+ 及内置插件 `pi.control`、`pi.chrome`、`pi.home`。

## 目录浏览与筛选

- **作者官方库（Official & Author）**：内置离线快照，并自动发现 `badlogic` 与 `earendil-works` 下的公开插件仓库。
- **社区目录（Community Directory）**：实时同步 [exomoon0/pi-roam-directory](https://raw.githubusercontent.com/exomoon0/pi-roam-directory/main/data/plugins.json) 社区目录（949+ 已验证插件）。
- **Pi 内置官方（Built-in）**：展示当前 Pi Roam 报告的全部内置插件，并在 **全部** 视图中同时呈现目录外的原生插件更新。
- **自定义数据源（Sources）**：支持添加、启停、刷新和移除自定义的 HTTP(S) JSON 插件目录（支持直接数组或 `{ "plugins": [...] }` 格式，由服务端统一拉取；请只添加可信数据源）。

```json
{
  "plugins": [
    {
      "id": "example.notes",
      "name": "Notes",
      "version": "1.2.0",
      "category": "Writing",
      "repo_url": "https://github.com/example/notes",
      "installSource": "git:github.com/example/notes",
      "stars": 42
    }
  ]
}
```

搜索覆盖插件名称、ID、简介、作者、分类与仓库地址；支持五种排序（默认顺序、按名称、按版本、已安装优先、按 GitHub Star 数），在大目录上采用预计算索引、延迟筛选、`React.memo` 卡片与每批 120 条分批加载。搜索词、筛选条件、排序、分页与滚动位置按页面屏幕自动持久化在 `sessionStorage` 中，安装/卸载/开关插件触发界面重载后会自动还原当前位置。

## 安装与更新管理

点击 **安装** 会直接调用 Pi Roam 原生的 `ControlPlugins.lookUp` 预检接口，展示包含的插件列表、版本和依赖信息，确认后再安装；关闭弹窗时会自动取消未使用的票据。所有安装、开关、更新与卸载操作均基于原生 `pi.control.plugins` RPC（不通过 CLI 拼命令）。

- **GitHub 子目录（Monorepo）插件**：自动通过 `git sparse-checkout` 稀疏克隆所需子目录至 `~/.local/share/pi/plugin-store-clones`，并以禁用脚本方式安装缺失运行时依赖。若检测到子目录声明了需要发布前构建（`prepack` / 缺失构建产物）的公开 npm 包，会自动改从 npm Registry 下载并校验完整发布包。
- **无内置 `npm` 环境的独立版 Pi Roam 兜底**：当 Pi Roam 提示 `npm isn't available to this Pi` 时，自动直接从 `registry.npmjs.org` 下载 tarball，校验 SHA-512 完整性并安全解压至 `~/.local/share/pi/plugin-store-npm`，再交给 Pi Roam 原生安装与管理。
- **全局更新审查（View updates）**：聚合 Pi Roam 原生更新检查与目录新版本信号，按插件源分组展示已装版本与目录版本对比、同源关联插件、受版本限制的更新以及卸载二次确认。对商店托管的稀疏克隆目录或 npm 目录，点击更新会自动刷新本地目录并触发 Pi Roam **应用（Apply）**。

## 缓存、隐私、Star 数与预览图

- **磁盘缓存与定时刷新**：在 **数据源** 中可配置 1–168 小时刷新间隔（默认 12 小时）。服务端启动时优先从私密磁盘缓存（`~/.cache/pi/local-plugin-store/catalog-cache.json`，权限 `0600`）恢复，即使商店页面未打开也会每 30 分钟检查过期目录。若远端返回空列表或条目数异常骤降超过一半，自动保留上一份可用缓存并提示警告。
- **GitHub Star 数（零配置可用）**：优先读取目录内联 Star 字段；若主机配置了 `GITHUB_TOKEN`、`GH_TOKEN` 或 `gh auth token`，服务端会通过 GraphQL 批量查询（每次 50 个仓库，凭证仅留在服务端）。如果新用户本机未登录 GitHub，插件会自动匿名拉取本仓库由 GitHub Actions 每日更新的公开快照 `data/stars.json`（不含任何个人凭证），零配置也能查看 Star 数并按 Star 排序。
- **README 预览截图**：后台通过 6 个工作协程匿名从 `raw.githubusercontent.com` 解析插件 README 中的首张合适截图（跳过徽章、Logo、小图与 SVG），由带 Owner 签名的同源代理提供图片（限制 4 MiB、校验 PNG/JPEG/GIF/WebP/AVIF 魔数、内置有界内存 LRU 缓存）；无截图时自动展示确定性渐变首字母卡片。README 选图逻辑基于 MIT 协议适配自 `ndk.marketplace`（详见 `LICENSE.preview-images`）。

## 开发与测试

需要 Node.js 26.15.1+ 且 `PATH` 中包含 `pi-roam`：

```bash
npm run format
npm run check
npm test
npm run test:page
```

## 开源协议

MIT（见 `LICENSE`；README 预览图提取部分遵循 `LICENSE.preview-images` 中的 MIT 协议）。
