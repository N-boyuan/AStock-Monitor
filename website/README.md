# A 股市场观察

双击 [index.html](index.html) 即可使用。网页从同目录的 `data.js` 和 `market.js` 读取数据，离线可用。默认显示上证指数近五年滚动市盈率。网页不需要安装依赖，刷新数据时才需要 Python。

## 各标签页能看什么

下表列出 **2026-12-18** 随站快照的实际覆盖。不同指标需要不同的预热期，数据更新后以图旁的覆盖日期和样本数为准。

| 标签页 | 可以查看的结果 | 现有数据源与覆盖 |
| --- | --- | --- |
| 市场概览 · 基础估值 | 指数滚动市盈率、市净率和净资产收益率 | 中证指数提供 9 个指数的 PE，其中 8 个可看近五年，中证 2000 从 2023-06-13 起有 PE |
| 市场概览 · 市场广度 | 上涨、下跌和平盘家数，涨跌幅中位数、离散度、腾落线、麦克莱伦震荡值、成交量与成交额版阿姆斯指标 TRIN、站上均线比例、创新高低家数 | BaoStock 沪深 A 股日线，2026-05-20 至 2026-12-18，末日 5,218 家有效交易股票 |
| 短线情绪 | 涨跌停、炸板、连板梯队、晋级率，昨日涨停、断板、成交额前百等 11 组今日表现，实验性短线温度 | BaoStock 日线推算。连板统计预热 10 日后有 136 日，短线温度有 68 日 |
| 市场概览 · 资金活跃 | 成交额、均额、量比、换手率中位数、成交集中度、上涨股成交额占比，主力及各档订单净额 | BaoStock 成交统计 146 日，东方财富分单净额 125 日 |
| 指数风格 | 指数收盘点位、收益、均线、乖离、波动、回撤、MACD、RSI 和 7 组指数相对强弱，可看同一起点的走势对比 | 中证指数 9 个，加 BaoStock 深证成指、创业板指，共 11 个指数。后两者仅使用行情 |
| 行业表现 | 行业累计涨跌幅曲线和当期排名，支持多选、排序、导出 | BaoStock 行业分类及沪深个股日线，按生效日期匹配，最新覆盖 83 个行业 |

市场概览按基础估值、市场广度、资金活跃的顺序逐行展示三张独立图表。每张图的下拉列表、时间范围和放大按钮只影响本图。悬停、触摸或聚焦曲线后按左右键查看每日值。拖动缩略图两端调整日期，双击恢复完整可见范围。短线分组、连板明细和指数对比跟随区间右端日期。

行业页默认勾选全部行业。点击“选择行业”，点“清空”后搜索并勾选要对比的行业，再点“确定”。点击“全选”可恢复全部行业。指向曲线可查看行业名称、日期和累计涨跌幅。排名表和 CSV 也会同步筛选，点击列名可排序。

## 统计口径与限制

- **估值**采用[中证指数](https://www.csindex.com.cn/zh-CN/indices/index-detail/000001)历史行情的 `tradeDate`、`peg`、`close` 字段。这里的 `peg` 表示滚动市盈率，与个股增长估值 PEG 含义不同。图中分位按区间内不高于末值的有效观测占比计算。
- **市净率与净资产收益率**由[指数基本面接口](../src/data/index_fundamentals.py)更新。沪深 300、上证 50、中证 500、中证 1000、科创 50、中证红利采用[雪球基金](https://danjuanfunds.com/article/1008.html)公布的市净率和净资产收益率，五年历史以周度采样为主，按交易日匹配两个字段。
- 上证指数、中证全指和中证 2000 采用[海龟投资](https://www.haiguitouzi.com/pages/index_dailybasic.html?ts_code=000001.SH)的日线市净率。净资产收益率按同一记录的市净率除以滚动市盈率再乘 100% 估算，与财报加权平均净资产收益率有区别。悬停曲线可查估算所用的数值。各平台样本和权重可能不同，不混用中证指数的市盈率。中证全指和中证 2000 首批仅有 2026-12-14 至 2026-12-18 五个交易日，后续按日期积累。更新失败时保留已有数值，图旁显示实际覆盖范围。
- **股票范围**仅含沪深 A 股，剔除停牌、无成交和前收无效的记录。个股均线与突破按连续有效报价计算，跨除权用当日前收衔接过往价格。腾落线从当前缓存起点累加。个股 MA250 占比及突破此前 250 日高低点的家数已实现，分别需要至少 250 和 251 日有效记录，满足后自动出现。
- **涨跌停**按非 ST 主板 10%、创业板和科创板 20% 的常规幅度估算，排除样本中初见前五日及明显超出限幅的报价。特殊交易情形、盘中反复开板及封单金额无法仅用日线还原。历史梯队简称用最新名单，代码为准。
- **短线温度**对上涨比例、站上 MA20 比例、涨跌停家数差、昨日涨停股今日收盘涨幅、跌幅至少 7% 的家数及成交量版 TRIN，分别计算含当日的 60 日中秩分位。最后两项反向后等权平均，换算成 0–100 分。缺任一项则不出分。该指标只描述相对活跃度，未验证预测能力。
- **资金**按成交额排名计算集中度，例如 CR20 表示前 20 名成交额合计占比。[东方财富分单净额](https://data.eastmoney.com/zjlx/dpzjlx.html)是按订单大小划分的统计，不能据此确定机构或个人身份。
- **行业曲线**按行业分类生效日匹配股票，每日取有效交易股票涨跌幅等权平均，再按日复利计算。区间第一个交易日也计入，5、10、20、60 日曲线末值与表格相应列使用同一口径。某行业缺少任一天的数据时，该区间不绘制该行业，表格对应期限留空。新旧分类以 BaoStock 的更新日期为界。样本数、成交额、换手率、PE、PB 等为截止日截面。
- **暂缺的数据**包括逐笔委托和封单、稳定的两融余额与 ETF 份额序列、股息率、国债收益率及宏观序列。当前接口或本地历史不足以可靠展示这些曲线，股债风险溢价也暂不计算。缺失值不填零。

## 刷新数据

在项目根目录使用 Python 3.11 或更高版本。更新器依赖 BaoStock 和 DuckDB，版本见 [requirements.txt](../requirements.txt)。

```powershell
python -m pip install -r requirements.txt
python website/update.py
```

在 `website` 目录下也可以运行 `python update.py`。完成后刷新网页。每小时更新表示检查频率，图表仍按交易日记录。北京时间 15 点前跳过当日行情，收盘后各数据源发布时间可能不同。指数和市场面板分别校验并替换，若截止日不同或附加数据未同步，页面会提示。

- `python website/update.py --offline --rebuild` 使用已有指数文件、DuckDB 和本地缓存重算市场指标和行业曲线，适用于调整算法后验证。只有网页文件时无法离线重建。
- `python website/update.py --batch 12` 每次最多补取 12 个缺失的全市场交易日。首次从空库补齐至少 146 个交易日可能耗时较长，分批初始化期间保留上次完整面板。日期相同且没有告警时默认复用快照，加 `--rebuild` 可强制重算。
- 取数集中在 [中证指数接口](../src/data/csindex.py) 和 [市场数据接口](../src/data/market_panel.py)。市场数据复用 [Quotes](../src/data/stock_days.py) 和 `src/backtests/cache/market.duckdb`，历次行业分类、深市指数和分单缓存位于 `workspace/market/data`。更新期间避免另一个进程同时写入同一 DuckDB。
- [市场统计](../src/features/market_history.py) 负责日线聚合，[行业数据](../src/data/market_panel.py) 复用生效期内相同的分类快照，要求查询日交易股票的分类覆盖率至少为 99%。[更新器](update.py) 生成网页快照，[指标目录](indicators.js) 计算指数派生指标并给出定义，[交互脚本](app.js) 处理独立图表和导航，[行业页](sectors.js) 处理行业对比、筛选、排名和导出。
- 离线测试在项目根目录运行 `python -m unittest discover -s tests` 和 `python -m unittest discover -s website/tests`。

### Windows 定时更新

在项目根目录的 PowerShell 中从下列命令选择一条。同名任务 `AStock-PE-Website` 的频率随命令切换，初始未注册。需要本机已有 Python 和 pythonw.exe。任务以当前用户身份运行，电脑开机且用户登录时才能执行。移动目录后需重新注册。

```powershell
# 每天本地时间 18:23
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\website\schedule.ps1 daily

# 一分钟后首次运行，随后每小时
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\website\schedule.ps1 hourly

# 每周五本地时间 18:43
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\website\schedule.ps1 weekly

# 关闭并删除这个任务
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\website\schedule.ps1 off
```

加上 `-WhatIf` 可预览操作。后台任务将最近一次执行结果写入 `website\update.log`。可在 Windows 任务计划程序中查看运行状态。无需保持浏览器开启。

## GitHub Pages

1. 以投资分析为仓库根目录，保留 [工作流](../.github/workflows/pages.yml)、`website/`（含两份初始快照）、`src/`、`tests/` 和 `requirements.txt`。不要提交个人工作区、数据库、持仓或密钥。公开发布前先核对数据的再发布条件。
2. 在仓库 Settings → Pages → Build and deployment 选择 GitHub Actions。
3. 在 Settings → Secrets and variables → Actions → Variables 中按需设置 `PE_FREQUENCY`。默认 `daily` 每天北京时间 18:23，`hourly` 每小时第 17 分钟，`weekly` 每周五 18:43。
4. 在 Actions → Update market and deploy Pages → Run workflow 手动触发。推送到 main 也会触发。首次上线需查看日志，确认运行机能访问各数据源。

推送到 main 时只执行发布任务，使用现成的快照，无需连接行情接口。定时与手动运行时先刷新行情，验证成功后才部署。更新任务用 [cloud.py](cloud.py) 将两份汇总数据保存到独立的 snapshots 分支。发布前会读取该分支同日或更新的数据，避免本地旧文件覆盖线上新行情。首次运行没有该分支时使用 main 的随站快照。

Actions 缓存只用于加速 DuckDB 和行情文件的增量更新，从空缓存补齐全市场历史可能需要数小时。更新失败时保留上次成功部署的网页。发布目录仅包含 `index.html`、`style.css`、`logo.svg`、`app.js`、`indicators.js`、`sectors.js`、`data.js` 和 `market.js`。仓库使用 .gitignore 限定公开文件，新增依赖或前端资源时请同步更新清单及工作流。
