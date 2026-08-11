# Open Job Tracker v0.1.0

第一个可完整使用的 Windows MVP。

## 主要能力

- 从牛客、BOSS、百度、OPPO、网易和常见企业招聘页采集职位。
- 多职位逐条勾选、编辑，城市缺失时保留人工确认。
- 浏览器本地工作台、草稿恢复、筛选、编辑、CSV/JSON 导入导出。
- 飞书官方授权后自动创建推荐多维表格，并支持新增、更新和失败重试。
- Native Messaging 本机助手按需启动，不需要常驻 CMD、localhost 或配对码。
- Windows 单文件安装程序，内含运行时、飞书 CLI、本机助手和扩展目录。

## 安装

下载 `JobTracker-Setup.exe`，运行后按照 README 加载安装程序打开的 `extension` 文件夹。

安装程序目前没有商业代码签名，Windows SmartScreen 可能显示来源提醒。可使用同一 Release 中的 `SHA256SUMS.txt` 校验文件。

## 已知边界

- 当前仅提供 Windows 10/11 安装程序。
- 扩展尚未进入 Chrome Web Store 或 Edge Add-ons，需要手动加载解压扩展。
- 招聘网站持续改版，未知页面可能需要页面点选或手工填写。
