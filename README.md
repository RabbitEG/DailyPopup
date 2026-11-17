# DailyPopup

在 Windows 登录后打开一次本地 AI 晨报。内容来自同级目录的 [DailyAI](https://github.com/RabbitEG/DailyAI)，按它的 JSON 约定展示栏目、摘要、关注理由、注意事项和原文链接。

## 打开与启动

双击本目录的 **DailyPopup.lnk** 或 **DailyPopup.vbs**，即可手动打开。服务运行时也可访问 <http://127.0.0.1:4317>。窗口关闭后，本地服务仍在后台运行；手动打开不限次数。

首次安装或移动目录后，在 PowerShell 执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\ProgramFiles\DailyPopup\scripts\Install-Startup.ps1
```

安装程序为当前 Windows 用户创建登录启动快捷方式，无需管理员权限。登录时隐藏启动控制台，然后以 Edge 应用窗口展示网页；没有 Edge 时尝试 Chrome 或默认浏览器。需要本机已有 Node.js 22+ 和 Git，无需安装 npm 依赖。

## 一天如何计算

一个阅读日为 **北京时间 04:00:00 至次日 03:59:59.999**，与 Windows 设置的时区无关。例如：

| 北京时间 | 阅读日 |
| --- | --- |
| 2026-11-18 03:59:59 | 2026-11-17 |
| 2026-11-18 04:00:00 | 2026-11-18 |

同一阅读日内重复开机、登录或运行自动启动入口，只自动展示一次。浏览器成功绘制晨报后才保存记录；窗口打开失败或没有可用晨报，不会记为成功。电脑一直开机时，04:00 不会额外弹窗；已经打开的页面会更新阅读日。

DailyAI 的发行日期保持原样。04:00 前优先读前一阅读日的归档，不会把次日新刊提前当成当前阅读日。当天未发布时明确标出旧刊日期。手动查看历史归档不改变自动展示记录。

## 数据更新

自动打开窗口或点击“同步晨报”时执行 `git pull --ff-only`。同步最长等待 25 秒，1 分钟内合并重复请求。网络不可用、凭据失效或仓库不能快进时，保留本地内容，并在页面提示同步状态。再次点击“同步晨报”可重试；可打开日志查看具体错误。

程序读取 `latest.json` 和 `briefings/YYYY-MM-DD.json`，不依赖 Markdown 与 JSON 同步提交。接受 1.x 版本，忽略未知字段，拒绝不支持的主版本、错误的日期/时区和非 HTTP(S) 来源链接。原文与任何输入文本均按纯文本显示。

默认路径：

- 数据仓库：`D:\ProgramFiles\DailyAI`
- 网页程序：`D:\ProgramFiles\DailyPopup`
- 用户状态、缓存与日志：`%LOCALAPPDATA%\DailyPopup`
- 展示记录：`display-state.json`
- 网络状态：`sync-state.json`
- 日志：`application.log`（超过 1 MB 时轮换）

程序只监听 `127.0.0.1`，不向局域网开放。启动路径写在 `.local` 下，手动快捷方式和本机配置无需纳入版本控制。

## 历史大事与模型时间线

首页侧栏新增两个入口：

- **AI 历史大事**：<http://127.0.0.1:4317/history/events>，读取 `history/events.json`，按年月展示事件、类别、摘要、关注理由与原始来源。
- **模型时间线**：<http://127.0.0.1:4317/history/models>，读取 `history/models.json`，支持按机构、系列、模型名称、发布阶段、开放状态和许可筛选。

两个页面均支持关键词搜索、年份与月份筛选、时间正序/倒序。空月份注明“本版未收录”；只有月份精度的条目按月显示，不补造日期。模型的预览、产品上线、API 上线和权重发布分别标注；开放权重不等于完整开源，许可为 null 时显示“未核验”。

页面保留资料截止日期、覆盖范围、来源核验限制和其他说明。这两份数据是独立的历史精选快照，不是完整发布清单，也不随每日晨报自动生成。“同步资料”会获取仓库中的后续修订，同时更新本地缓存。历史缓存位于 `%LOCALAPPDATA%\DailyPopup\cache\history`，某份历史数据格式错误时仅回退该份缓存，不影响其他资料与晨报。

历史条目的日期沿用来源记载，不进行时区换算。每日弹窗的北京时间 04:00 换日规则仍只用于晨报；浏览历史资料不会消耗或修改当天的展示记录。

## 配置与关闭自动启动

`config.json` 可修改仓库位置、端口和同步超时。修改后需重启后台服务；最简单的方式是重新登录 Windows。也可以先禁用并停止，再重新安装和打开：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\ProgramFiles\DailyPopup\scripts\Remove-Startup.ps1 -StopServer
powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\ProgramFiles\DailyPopup\scripts\Install-Startup.ps1
```

仅关闭自动启动时，运行 `Remove-Startup.ps1`，不加 `-StopServer`。这会保留程序、缓存和手动打开入口。

开发和检查：

```powershell
node app/main.mjs --serve    # 只启动本地服务
node app/main.mjs --open     # 手动打开窗口
node app/main.mjs --startup  # 按阅读日去重后打开
node --test test/*.test.mjs
```

测试覆盖 04:00 边界、跨月/跨年/闰日、数据版本与链接校验、缓存回退、并发启动、浏览器失败重试，以及接口的本机访问限制。历史时间线另验证月份精度、空月、null、组合筛选、排序、独立缓存回退和接口。所有测试使用临时目录，不改动真实展示记录。
