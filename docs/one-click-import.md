# OiOi-Codex 一键导入

把令牌页上的 Key 做成深链，用户点一下就能在 OiOi-Codex 里配好 Codex，只差确认导入。

## 链接格式

```
oioi-codex://v1/import?resource=provider&app=codex&name=OiOi%20API&endpoint=https%3A%2F%2Fapi.oioibot.com%2Fv1&apiKey=sk-你的令牌&model=gpt-6-sol
```

协议在品牌化之后是 `oioi-codex://`，路径仍是 `v1/import`。

## 参数

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `resource` | 是 | 固定 `provider` |
| `app` | 是 | 固定 `codex` |
| `name` | 是 | 卡片名称，建议 `OiOi API` |
| `endpoint` | 是 | `https://api.oioibot.com/v1` |
| `apiKey` | 是 | new-api 令牌，形如 `sk-...` |
| `model` | 否 | 不写时 OiOi 地址默认 `gpt-6-sol` |

写入 Codex 的是 Responses 协议（`wire_api = "responses"`）。Key 放在 `OPENAI_API_KEY`，切换时由现有逻辑写成 `experimental_bearer_token`。

导入 OiOi 地址时会自动打开余额查询：用这把 Key 调 `GET /v1/dashboard/billing/subscription` 和 `GET /v1/dashboard/billing/usage`。依据是 QuantumNous/new-api 的 `router/dashboard.go` 把这两个路径挂在 `TokenAuth` 上，线上 `https://api.oioibot.com`（`x-new-api-version: v1.0.0-rc.52`）对无 Key 请求返回 401 `Invalid token`，说明走的是令牌鉴权，不是控制台的 access token + user id。

## 嵌进令牌列表页的按钮

new-api 令牌行如果能拿到当前 Key，用下面这段即可。把 `data-key` 换成这一行的令牌。

```html
<button type="button" data-key="sk-替换成这一行的令牌" onclick="oioiImportCodex(this.dataset.key)">
  在 OiOi-Codex 中配置
</button>
<script>
  function oioiImportCodex(apiKey) {
    if (!apiKey) {
      window.alert("没有读到令牌 Key");
      return;
    }
    var params = new URLSearchParams({
      resource: "provider",
      app: "codex",
      name: "OiOi API",
      endpoint: "https://api.oioibot.com/v1",
      apiKey: apiKey,
      model: "gpt-6-sol",
    });
    window.location.href = "oioi-codex://v1/import?" + params.toString();
  }
</script>
```

如果页面上的 Key 在按钮旁边的只读输入框里，可以改成：

```javascript
function oioiImportFromRow(button) {
  var row = button.closest("tr") || button.parentElement;
  var field = row && row.querySelector("input, code, .token-key");
  var apiKey = field && (field.value || field.textContent || "").trim();
  oioiImportCodex(apiKey);
}
```

获取 Key 和充值的控制台地址是 `https://api.oioibot.com/console/token`（该路径目前返回控制台页面）。

## Key 出现在 URL 里

深链的查询参数会进入浏览器历史、系统「打开方式」记录，以及本机进程参数。令牌等于账号额度，不要把这种链接发到聊天、工单或截图里。只在用户自己的浏览器里、从令牌页当场生成并立刻跳转。

后续可以改成一次性 code：网页先向 new-api 换一个几分钟失效、只能兑换一次的 code，深链只带 code；OiOi-Codex 打开后再向 `api.oioibot.com` 换回真正的 Key。当前版本还没有这个兑换接口，所以仍直接带 `apiKey`。
