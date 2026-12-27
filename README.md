# 灵山掌门 · 灯河夜渡 1.0.1

**[下载玩家 ZIP](https://raw.githubusercontent.com/1695118163/Spirit-Mountain-Sect-Master/refs/heads/ferry-preview-1.0.1/play/Lingshan-Ferry-1.0.1.zip)**　·　[玩法和存档说明](游戏说明-先看我.txt)　·　[离线文件与校验值](play/)　·　[上一版水墨试玩](https://github.com/1695118163/Spirit-Mountain-Sect-Master/releases/tag/ink-preview-1.5.2)

三年前，弟子阿满失踪。今夜，只有他的空船回到了山门。

解压后用 Chrome 或 Edge 打开 `Lingshan-Ferry-1.0.1.html`。在修炼画面左上角点「夜渡」，第一步先接小船正上方的灯。无需登录、联网或配置密钥。下载了整个仓库时，直接打开 [play 目录里的 HTML](play/Lingshan-Ferry-1.0.1.html)，Windows 也可以双击根目录的 `start.bat`。

![渡人第一幕，收齐三盏灯后问路去渡口](screenshots/ferry-desktop.png)

## 六幕，两卷，一条河

第一幕从左下角出发，渡口在右上角。之后起点和渡口会变化。每幕接到至少一盏灯，再抵达标着「渡口」的格子。经过的格子不能回头。漩涡消耗更多灯油，油壶可以补给。每卷都有自己的走法和来信。

- **渡人** 每幕可以直跨一格。**渡影** 每幕可以斜行一步。两卷分别记录航程，共十二封信。
- 用「问路」从当前位置寻找能收回最多灯的路线。也可以按 Z 撤一步。收齐 36 盏灯，在图录里读共同尾声。
- 正道与魔道都能夜渡。游戏会按当前道路结算首次过关的灵气或煞气，切卷、重走或转生不会重复领取。

<details>
<summary>查看模拟手机触控画面 · 渡影第四幕《百家灯》</summary>

<img src="screenshots/ferry-mobile.png" width="310" alt="窄屏渡影第四幕，斜行已用，船正绕开漩涡">

</details>

## 从旧版带来进度

1. 在原浏览器、原页面中进入「设置 → 存档」，下载旧版存档并留一份备份。
2. 打开 1.0.1。若已有新进度，先单独下载这一份。
3. 在新版选择旧版 JSON，确认版本与存档后再点「导入存档」。导入会替换当前版本进度。请保留原文件与备份。

本版使用独立的 `ls_ferry101_` 存储前缀。浏览器处理本地文件的方式各异，移动、改名、更换浏览器或清理数据前请下载存档。

## 版本说明

本分支在水墨试玩版 v1.5.2 基础上增加灯河夜渡。1.0.1 修正手动吐纳时的资源数字、修为进度和破境状态刷新。自动吐纳和长按续发沿用原有节奏。大数显示会取整。

为保持与验收版逐字节一致，游戏内部分位置仍显示「灯河夜渡 · 1.0」和底层版本号。以下载文件名及 [SHA-256 校验值](play/SHA256SUMS) 识别本次补丁。离线版使用内置奇遇，在线对战和外部 AI 服务未启用。

## 从源码构建

需要 Node.js。已在 Node.js 24 上验证，无需安装 npm 依赖。在仓库根目录运行以下命令。构建目标必须是一个尚不存在的文件。

```sh
node tools/build-offline.js --test
node tools/build-offline.js ../Lingshan-Ferry-rebuilt.html
node tools/run-gates.js
```

直接双击源码中的 `index.html` 会受到浏览器本地文件读取限制，建议使用构建后的单文件。完整测试中包含 [夜渡规则测试](tools/test-ferry.js) 与 [正魔两道首世回归](tools/test-first-life.js)。河图、寻路和奖励在 [ferry-rules.js](js/ferry-rules.js)，交互和故事在 [ferry.js](js/ferry.js)，窄屏适配在 [ferry.css](css/ferry.css)。

## 项目沿革与许可

[1695118163](https://github.com/1695118163/Spirit-Mountain-Sect-Master) 发起《灵山掌门》，[o12354654](https://gitee.com/o12354654/1695118163-Spirit-Mountain-Sect-Master) 在 Gitee 继续开发。本版承接 [v1.5.2 基线](https://gitee.com/o12354654/1695118163-Spirit-Mountain-Sect-Master/commit/74f0b3b2a15c655c0827404031bc4fb0b048b4f6) 和 [水墨试玩版](https://github.com/1695118163/Spirit-Mountain-Sect-Master/tree/ink-preview-1.5.2)。旧版说明与截图仍可在上一版查看。沿用 [MIT License](LICENSE)。
