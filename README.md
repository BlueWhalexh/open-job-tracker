<div align="center">

# Open Job Tracker

把招聘网站里的投递记录，变成可编辑、可追踪、可同步到飞书的求职工作台。

[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-176b52)](docs/INSTALL_WINDOWS.md)
[![Chrome](https://img.shields.io/badge/Chrome%20%2F%20Edge-MV3-176b52)](apps/extension/src/public/manifest.json)
[![License](https://img.shields.io/badge/license-MIT-176b52)](LICENSE)
[![Tests](https://img.shields.io/badge/E2E-Playwright-176b52)](tests/e2e)

[下载安装程序](https://github.com/BlueWhalexh/open-job-tracker/releases/latest/download/JobTracker-Setup.exe) · [使用说明](#安装和首次连接) · [提交问题](https://github.com/BlueWhalexh/open-job-tracker/issues)

</div>

![Open Job Tracker 工作台](docs/assets/screenshots/dashboard.png)

## 它能做什么

- 从牛客、BOSS、百度、OPPO、网易和常见企业招聘页提取职位信息。
- 多职位页面按卡片隔离识别，可以勾选本次需要保存的职位并逐条修改。
- 公司、职位、城市、招聘类型、状态、日期、标签和备注均允许人工确认。
- 草稿与正式记录保存在浏览器本地，断网或飞书暂时不可用时不会丢记录。
- 工作台支持筛选、编辑、同步重试，以及 CSV、JSON 导入导出。
- 点击一次“连接飞书”，完成官方授权后自动创建推荐多维表格。
- 本机助手通过 Chrome Native Messaging 按需启动，无需常驻 CMD、localhost 或配对码。

| 采集与人工确认 | 多职位勾选 |
| --- | --- |
| ![职位采集](docs/assets/screenshots/capture-popup.png) | ![多职位采集](docs/assets/screenshots/multi-position.png) |

## 安装和首次连接

当前公开版面向 Windows 10/11、Chrome 和 Edge。

1. 从 [GitHub Releases](https://github.com/BlueWhalexh/open-job-tracker/releases/latest) 下载 `JobTracker-Setup.exe` 并运行。
2. 安装程序会复制本机助手、Node 运行时、飞书 CLI 和扩展文件，并打开扩展目录。
3. 打开 `chrome://extensions` 或 `edge://extensions`，开启开发者模式，点击“加载已解压的扩展程序”，选择刚打开的 `extension` 文件夹。
4. 打开扩展设置，点击“连接飞书”。
5. 在飞书官方页面完成授权。JobTracker 会自动创建 `Open Job Tracker 求职记录` Base 和 `职位记录` 数据表。
6. 页面显示“连接成功”以后，打开招聘页面并点击扩展图标即可记录职位。

安装程序目前没有商业代码签名。Windows SmartScreen 可能显示来源提醒。你可以先在 Release 页面核对 SHA-256，或者按照下方源码构建步骤自行打包。

更完整的截图步骤见 [Windows 安装说明](docs/INSTALL_WINDOWS.md) 和 [飞书配置说明](docs/FEISHU_SETUP.md)。

## 日常使用

1. 打开职位详情或个人投递记录页面。
2. 点击 Open Job Tracker 图标。
3. 检查识别结果。城市或职位缺失时可以直接填写，也可以使用“从页面点选”。
4. 选择“只保存到工作台”或“保存到工作台并同步”。
5. 在工作台更新面试进度，失败记录可以重新同步。

页面没有提供的字段会保持空白或“待确认”。项目不会跨职位卡片拼接城市，也不会用个人资料、导航标题或招聘活动名称冒充职位。

## 飞书连接

![飞书连接设置](docs/assets/screenshots/settings.png)

发布包已经包含飞书 CLI。普通用户不需要单独安装 CLI、Node.js 或后台服务。

连接过程只会打开飞书官方配置和授权页面。凭证由本机独立的 `jobtracker` CLI profile 管理，不进入扩展、日志或仓库。已有多维表格可以从设置页的“更换多维表格”高级入口连接。

## 本地数据和隐私

- 浏览器 `chrome.storage.local` 是求职记录的权威数据源，飞书是同步副本。
- 本机助手只接受固定扩展 ID 通过 Native Messaging 发起的请求。
- 飞书凭证保存在本机飞书 CLI profile 中。
- `%LOCALAPPDATA%\OpenJobTracker` 保存同步配置与幂等队列。
- 卸载浏览器扩展会删除该浏览器中的本地记录，请先从工作台导出 JSON。

## 当前边界

- MVP 目前只提供 Windows 安装程序。
- Chrome Web Store 和 Edge Add-ons 尚未上架，需要手动加载解压扩展。
- 招聘网站会持续改版。未知页面可能需要“从页面点选”或手工填写。
- 页面没有城市、薪资等信息时，插件不会自行猜测。

## 源码开发

需要 Windows 10/11、Node.js 22+ 和 pnpm 10+。

```powershell
pnpm.cmd install
pnpm.cmd test
pnpm.cmd check
pnpm.cmd package
pnpm.cmd test:e2e
```

`pnpm.cmd package` 会覆盖以下发布物，不生成 ZIP。

- `dist/open-job-tracker-extension`
- `dist/jobtracker-cli-win-x64`
- `dist/JobTracker-Setup.exe`

## 参与贡献

识别问题请在 Issue 中提供招聘网站 URL、页面类型和脱敏截图。请删除姓名、手机号、邮箱、简历内容、授权码和公司内部信息。

解析器开发说明见 [PARSER_GUIDE.md](docs/PARSER_GUIDE.md)，项目路线见 [ROADMAP.md](docs/ROADMAP.md)。

## 宣传素材

小红书正文、六张配图和发布清单位于 [docs/xiaohongshu](docs/xiaohongshu) 与 [docs/assets/xiaohongshu](docs/assets/xiaohongshu)。图片由真实 E2E 截图和项目视觉素材生成。

## License

[MIT](LICENSE)
