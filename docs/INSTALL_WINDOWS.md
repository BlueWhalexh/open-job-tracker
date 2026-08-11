# Windows 安装说明

## 安装

1. 普通用户从 GitHub Releases 下载并运行 `JobTracker-Setup.exe`。源码构建用户也可以打开 `dist/jobtracker-cli-win-x64`，双击 `安装 JobTracker.cmd`。
2. 安装程序会把完整产品复制到 `%LOCALAPPDATA%\Programs\OpenJobTracker`，并为 Chrome 和 Edge 注册 Native Messaging Host。
3. 安装完成后会打开其中的 `extension` 文件夹。在 `chrome://extensions` 或 `edge://extensions` 开启开发者模式，选择“加载已解压的扩展程序”，加载该目录。
4. 打开扩展设置，点击“连接飞书”。完成飞书官方页面中的配置和授权，推荐多维表格会自动创建并连接。

发布版已经包含本机助手、Node.js 运行时和飞书 CLI，不要求另装 Node.js，也不需要常驻终端、开机启动、localhost 地址或配对码。

## 更新

重新生成或下载新版后，再次双击 `安装 JobTracker.cmd` 即可原位覆盖程序文件。随后在扩展管理页对 JobTracker 点击“重新加载”。用户数据和飞书 profile 不会被覆盖。

## 卸载

双击 `卸载 JobTracker.cmd` 会删除程序和 Chrome/Edge 注册信息，默认保留 `%LOCALAPPDATA%\OpenJobTracker` 中的数据。需要清理数据时可在 PowerShell 运行：

```powershell
.\uninstall-native-host.ps1 -RemoveData
```

卸载浏览器扩展会删除该浏览器中的本地职位记录，请先从工作台导出 JSON 备份。

## 源码开发

```powershell
pnpm.cmd install
pnpm.cmd build
pnpm.cmd package
```

开发时可加载 `apps/extension/dist`。要进行真实 Native Messaging 验收，先运行打包目录中的安装脚本，让注册表指向刚生成的 Host。
