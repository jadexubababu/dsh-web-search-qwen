# dsh-web-search-qwen

**千问包月套餐上网搜索插件 / Token Plan CN Web Search**

让**千问包月套餐**（阿里百炼 Token Plan）在 DSH 里获得真正的联网搜索能力。DSH 侧的用法是：在 设置 → 模型 里把提供商选成 `qwen-token-plan-cn`，本插件就为它提供 Web Search。

一次检索 = 一次 `POST /responses` 调用，平台在服务端跑检索，返回 `web_search_call` 里的 `action.sources[]`（真实打开过的 URL）与 `message` 里的一段带引用的综述。

> **非官方插件**：与阿里、DeepSeek 均无隶属关系。它依赖的是 Token Plan 在 Responses API 上**没有对外承诺**的内置搜索行为，厂商调整接口时可能失效。

## 和「千问包月套餐」的关系

- 套餐：阿里千问 Token Plan（包月，按 Credits 计费）
- 对话模型：DSH 设置里选 `qwen-token-plan-cn`，走 `chat/completions`
- 联网搜索：**套餐自带的联网能力不在 chat/completions 里**，只在 Responses 的 `tools: [{type:"web_search"}]` 生效，所以需要这个插件把两者接起来
- 搜索使用的模型由插件自己设置（默认 `deepseek-v4.1-flash`），与对话模型互不影响

## 要求

- DSH `>=0.2.0 <0.3.0`
- 一个 **Token Plan** 密钥（`sk-sp-` 开头）。普通 `sk-ws-` 计量密钥不能用于该端点
- 该密钥对应套餐需有余量（按 Credits 计费）

## 安装

```sh
dsh plugin --profile <name> add dsh-web-search-qwen
```

或在桌面端 **插件 → 添加插件** 里输入包名，装完点「立即启用」。也支持 tarball：`dsh plugin add ./dsh-web-search-qwen-0.2.2.tgz`。

## 从「发现」安装

桌面端「插件 → 发现」需要一个**索引 URL**。在「添加索引源」里填：

```
https://unpkg.com/dsh-web-search-qwen@0.2.2/market/index.json
```

> 注意用**锁定版本**的地址。`@latest` 会 302 跳转到具体版本，而 DSH 的索引加载器不接受重定向，会报「无法读取此索引」。

索引随包发布，所以只要包在 npm 上就能取到。也可以用：

```
https://cdn.jsdelivr.net/gh/jadexubababu/dsh-web-search-qwen@main/market/index.json
```

后者走 jsDelivr；**中国大陆直连访问 GitHub raw / jsDelivr 常被重置**，DSH 宿主进程若不走系统代理就会报 `ECONNRESET`，此时改用上面的 unpkg 地址。

## 启用

这个包**只插入自己的提供方行，不覆盖宿主的 `web` 行**。装上之后：

1. 打开 设置 → 网页搜索（或插件页里该行的**配置**）
2. 在提供方下拉框里选「千问 Token Plan 联网（非官方）」
3. 填密钥：`apiKey` 写死，或把 `sk-sp-…` 存进凭据并让 `apiKeyEnv` 指向它，或导出同名环境变量

没配密钥时该提供方不会出现在下拉框里，宿主的默认搜索（DeepSeek）保持可用——**不会出现"装了插件搜索反而没了"**。

若想让它成为默认（开箱即用），在你自己 profile 的 `cordis.patch.yml` 末尾加三行：

```yaml
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    fetchProvider: http
    searchProvider: qwen-token-plan
```

注意 patch 是整段替换而不是深合并，`fetchProvider` 必须一起重写。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `baseURL` | `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1` | 中国区端点；国际站改为 `token-plan.ap-southeast-1…`（需对应密钥） |
| `model` | `deepseek-v4.1-flash` | 执行联网的模型（Token Plan 端点上的名字）。实测 10–15 秒、单次 3–4 轮检索；`qwen3.8-max` 覆盖更全但要 40–80 秒 |
| `apiKey` | 空 | 字面密钥，优先级最高，不建议写进 YAML |
| `apiKeyEnv` | `QWEN_TOKEN_PLAN_CN_API_KEY` | 凭据引用名 / 环境变量名 |
| `timeoutMs` | `180000` | 单次检索超时 |

## 已知限制

- **延迟不可控**：同一模型同一端点，实测 11 秒到 80 秒都出现过，取决于平台内部搜几轮。
- **来源没有摘要**：只返回 URL 和一段综述，`annotations` 常常是空数组；需要证据核验时再 `web_fetch`。
- **按 Credits 计费**：一次约 4.2k 输入 + 1.3k 输出 token。
- **条款风险**：个人版条款写明禁止后端自动化批量调用。交互式研判没问题，拿它跑高频定时采集有停 Key 的风险。
- **端点稳定性**：依赖 Responses 内置工具这一非文档化行为；接口一变，本插件可能直接报 `WEB_PROVIDER_ERROR`。

## 开发

```sh
npm test                                   # 纯函数单测，不联网
node smoke.mjs <baseURL> <apiKey> <model>  # 真实请求，会消耗 Credits
```

## 许可

MIT
