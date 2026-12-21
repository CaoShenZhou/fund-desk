# fund-desk

基金持仓台是一个在本机浏览器中使用的基金持仓管理工具。录入基金代码、持有份额和成本后，可以查看持仓市值、盈亏、资产分布和工作日定投计划。持仓数据由 Go 服务保存到本地 JSON 文件。

## 本地启动

| 系统 | 启动方式 |
| --- | --- |
| Windows（x64 / ARM64） | 双击 `01-Windows本地启动.cmd`，脚本会选择仓库中与系统架构匹配的 `.exe`。 |
| Linux（x64 / ARM64） | 在仓库根目录运行 `./02-Linux本地启动.sh`。 |
| macOS（Intel / Apple 芯片） | 双击 `03-Mac本地启动.command`，或在仓库根目录运行 `./03-Mac本地启动.command`。 |

启动后访问 [http://127.0.0.1:8765](http://127.0.0.1:8765)。使用时保持启动窗口打开，按 `Ctrl+C` 停止服务。

## 从源码编译

仓库已提供三个平台的预编译文件。如需重新编译，请安装与系统架构匹配的 Go 1.27.0 或更新版本，并从仓库根目录运行对应命令。编译会替换 `app/bin/` 下对应启动脚本使用的可执行文件。

### Windows

在 PowerShell 中运行。

```powershell
cd app
go build -trimpath -ldflags="-s -w" -o "bin/fund-desk-$(go env GOARCH).exe" .
cd ..
```

### Linux

```sh
cd app
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "bin/fund-desk-$(go env GOARCH)" .
cd ..
```

### macOS

```sh
cd app
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/fund-desk-macos .
cd ..
```

这条命令生成与本机 Go 工具链架构匹配的单架构文件，仓库随附的 macOS 预编译文件同时支持 Intel 和 Apple 芯片。

## Docker 部署

启动本机 Docker，启用 Docker Compose 并使用 Linux 容器。按系统运行 `04-Docker部署/` 下的脚本。

| 系统 | 启动脚本 |
| --- | --- |
| Windows | `Start-Windows.cmd` |
| Linux | `Start-Linux.sh` |
| macOS | `Start-Mac.command` |

容器在后台运行，默认访问地址为 [http://127.0.0.1:8765](http://127.0.0.1:8765)。可在 Docker 界面停止容器，或在命令行运行同一个脚本并附加 `--stop`。

也可以在仓库根目录直接运行 Compose。这种方式只需要 Docker 和 Docker Compose。

```sh
docker compose -f app/compose.yaml up -d --build --wait
```

通过 Compose 命令启动后，用以下命令停止。

```sh
docker compose -f app/compose.yaml stop
```

直接运行 Compose 时，容器默认使用 UID 和 GID `1000:1000`。在 Linux 上可以先运行 `export FUND_UID="$(id -u)" FUND_GID="$(id -g)"`，让容器以当前用户的 UID 和 GID 运行。数据目录需要允许容器用户写入。

## 使用方法

1. 在页面顶部用 **投资账户** 切换投资人，点击 **新建账户** 可用姓名或昵称新增账户。已有持仓会显示在 **默认账户** 中，可以点击 **重命名** 修改名称。持仓概况显示当前账户的持有收益率，基金明细支持按持有收益率排序。
2. 点击侧栏 **所有账户总览**，查看盈利和亏损持仓各自的合计、持有净盈亏、今日盈亏及各账户的持有收益率。点击 **刷新全部净值** 查询所有账户持仓的最新披露净值。同一基金只查询一次，各账户仍按自己的份额和成本计算盈亏。
3. 点击 **添加基金**，填写 6 位基金代码、持有份额和成本。成本可按总成本或每份成本录入。
4. 点击 **刷新净值**，联网查询天天基金已披露的单位净值。也可在基金明细中点 **录净值**，手动填写单位净值和对应日期。
5. 点击 **设置定投**，为已添加的基金填写每个工作日的计划金额。系统按周一至周五估算月度金额，未扣除节假日。
6. 在侧栏点击 **查看示例** 可浏览演示持仓。**导出备份** 保存当前账户的持仓，**导入备份** 替换当前账户的持仓。旧版导出的 JSON 也可以导入所选账户。
7. 点击页面顶部的 **页面截图**，将当前账户的持仓概况、定投和基金明细下载为一张 PNG。截图会展开滚动列表，并保留当前的搜索和排序结果。

今日盈亏按北京时间筛选今日披露且有上一期净值的基金，以当前份额乘以两期单位净值差估算。计算未计入买卖、现金分红和赎回费，场内 ETF 使用基金净值。自动刷新暂不支持货币基金的万份收益及外币份额。

## 数据与配置

本地脚本和 Docker 默认共用 `data/holdings.json`，文件缺失时会自动创建。所有投资账户保存在这个文件中。如需完整备份，请复制该文件。切换启动方式前请先停止当前服务，避免占用同一端口或数据目录。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FUND_DESK_PORT` | `8765` | 启动脚本和 Docker Compose 使用的本机访问端口。 |
| `FUND_DESK_DATA_DIR` | `../data` | 启动脚本和 Docker Compose 使用的数据目录。相对路径以 `app/` 为基准。 |
| `FUND_DESK_NO_BROWSER` | 未设置 | 设为 `1` 时，启动脚本跳过自动打开浏览器。 |

## 许可证

[MIT](LICENSE)
