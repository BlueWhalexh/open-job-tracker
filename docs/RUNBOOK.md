# 运行与故障处理

## 开发验证

```powershell
pnpm.cmd install
pnpm.cmd test
pnpm.cmd check
pnpm.cmd build
pnpm.cmd package
pnpm.cmd test:e2e
```

Playwright E2E 会加载真实 Chromium 扩展，并通过 Windows 注册表启动实际打包的 Native Host。首次缺少浏览器时运行：

```powershell
.\node_modules\.bin\playwright.CMD install chromium
```

验收截图输出到 `output/playwright/`，不提交仓库。

## Native Messaging 检查

Host 名称：`com.openjobtracker.native_host`。

注册表位置：

- `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.openjobtracker.native_host`
- `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.openjobtracker.native_host`

两个键的默认值应指向已安装的 Host manifest。manifest 中的 `allowed_origins` 必须是固定扩展 ID `ipjihlapbenhmknppokdojbnjpgeahma`。

设置页提示“未检测到本机助手”时：

1. 关闭正在打开的扩展弹窗。
2. 重新运行 `安装 JobTracker.cmd`。
3. 在扩展管理页点击“重新加载”。
4. 回到设置页点击“重新检测本机助手”。

本产品不监听 `127.0.0.1`。Host 由 Chrome/Edge 按请求启动，通过标准输入输出通信；请求完成后退出。

## 首次连接飞书

1. 在扩展设置页点击“连接飞书”。
2. 在自动打开的飞书官方页面完成 CLI profile 初始化和账号授权；已完成的步骤会自动跳过。
3. JobTracker 自动创建 `Open Job Tracker 求职记录` Base 和 `职位记录` 数据表，并保存连接。
4. 设置页显示“连接成功”后，可直接点击“打开飞书表格”。

普通用户不需要单独安装飞书 CLI：Windows 发布目录已经包含与本机助手配套的 CLI。若要连接一张已有 Base，点击“更换多维表格”，在高级区域粘贴打开具体数据表后的完整链接。

## 数据位置

Windows 默认目录：`%LOCALAPPDATA%\OpenJobTracker`。

- `config.json`：Base 连接及非敏感配置。
- `sync.sqlite`：本机助手接收的同步任务与幂等状态。
- `lark-cli/`：JobTracker 独立的飞书 CLI profile。

浏览器中的职位记录保存在扩展 `chrome.storage.local`，应定期从工作台导出 JSON。

## 恢复原则

- Host 异常退出后，扩展记录仍保留为待同步；重新保存或点“重新同步”即可恢复。
- `syncing` 任务重启后会恢复为 `pending`，同一任务 ID 和内容版本不会重复创建记录。
- 飞书授权失效时在扩展设置重新点击“连接飞书”，不要复制 token 或修改配置文件。
