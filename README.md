# 逐刻 · 离线外汇交易复盘

仓库自带 [DEMO 示例行情](data/DEMO)，包含 EUR/USD 和 XAU/USD。首次体验无需安装 MT4 或准备行情，直接打开 replay.html 即可。

![点击图表设置止盈止损价格](docs/images/chart-price-pick.png)

![选中持仓后拖动止盈止损线](docs/images/drag-order-levels.png)

## 功能一览

- **标签页**　当前持仓、历史订单、资金曲线、复盘统计、操作记录
- **复盘统计**　已平订单、胜率、净值收益率、小时最大回撤、平均盈亏比、初始资金

## 快速启动

1. 安装 [Python 3.11 或更高版本](https://www.python.org/downloads/)。Windows 安装时建议勾选 **Add Python to PATH**。
2. 下载并完整解压项目 ZIP。在项目根目录，macOS 双击 `启动复盘.command`，Windows 双击 `启动复盘.bat`。
3. 浏览器打开后，点击「新建」，选择交易商 **DEMO** 和交易品种，确认后按空格逐根回放。

首次启动需要联网安装依赖。以后可直接双击 `replay.html` 离线使用。

## 使用自己的 MT4 行情（可选）

在 `data/` 下新建交易商文件夹，再按交易品种建子目录。用同一个 MT4 服务器分别导出 1 小时、4 小时、日线和周线的 CSV，放到对应目录。

```text
data/我的交易商/GBPUSD/
├── GBPUSD.s60.csv
├── GBPUSD.s240.csv
├── GBPUSD.s1440.csv
└── GBPUSD.s10080.csv
```

重新双击启动脚本，新建复盘时即可选择该交易商和品种。请把个人行情放在 `DEMO` 之外，避免随示例数据提交到 Git。

[高级设置](docs/高级设置.md)
