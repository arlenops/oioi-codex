---
name: "chatgpt-image"
description: "使用 OiOi-Codex 托管的 chatgpt-image 模型（OpenAI Images API）生成或编辑位图图像（海报、插画、产品图、配图、UI 效果图、照片修图与局部修改）。当用户要求画图、生图、出图、配图、改图，或明确指定使用 chatgpt-image 模型时优先使用本技能。"
---

# `chatgpt-image` 绘图与修图技能

当用户需要在当前会话中生成全新位图（海报、插画、配图、产品图、UI 效果图、概念图等）或修改已有图片时，**优先使用本技能自带的无依赖 Node.js 脚本**，通过 OpenAI Images API 协议调用 `chatgpt-image` 模型。

## 使用原则与边界

1. **优先调用本脚本**：不要改用官方内置 `image_gen` 工具（该工具依赖官方 ChatGPT 图像端点），也不要临时编写一次性 Python/OpenAI SDK 脚本。
2. **仅矢量/代码场景不走本技能**：如果用户明确要求输出可编辑 SVG、HTML/CSS 图形、Mermaid/图表代码或复用仓库既有矢量图标，直接用代码实现，不必生图。
3. **免密配置（零手动配置 Key）**：脚本会自动读取本机 `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`）中当前激活 `model_provider` 的 `base_url`，以及 `$CODEX_HOME/auth.json` 中的 `OPENAI_API_KEY`（或在回环代理下使用代理托管鉴权）。
   - 同时兼容 OiOi-Codex 的 **原生官网模式** 与 **接入更多模型** 模式。
   - **严禁**向用户索要完整 API Key，也**严禁**在命令行参数或聊天输出中回显任何密钥。
4. **先看图再交付**：生成或编辑完成后，如果返回成功，务必调用内置 `view_image` 工具查看已落盘的图片文件，确认构图、文字与预期相符后，再向用户展示/汇报最终保存路径。

---

## 脚本位置与调用方式

本技能附带跨平台零依赖脚本（需要 Node.js 18+）：

- 相对本技能目录：`scripts/chatgpt_image.mjs`
- 默认在 Codex 中安装后的路径：
  - macOS / Linux：`"${CODEX_HOME:-$HOME/.codex}/skills/chatgpt-image/scripts/chatgpt_image.mjs"`
  - Windows：`"%USERPROFILE%\\.codex\\skills\\chatgpt-image\\scripts\\chatgpt_image.mjs"`（若设置了 `CODEX_HOME`，则替换根目录）

---

## 子命令与参数说明

### 1. 文生图（`generate`，对应 `POST /images/generations`）

```bash
node "<skill_dir>/scripts/chatgpt_image.mjs" generate \
  --prompt "极简工业风陶瓷咖啡杯产品摄影，柔和工作室顶光，浅灰水泥桌面" \
  --out-dir "./generated-images"
```

### 2. 图生图 / 改图（`edit`，对应 `POST /images/edits`）

支持单张或多张参考/编辑原图（重复传 `--image`），以及可选遮罩 `--mask`：

```bash
node "<skill_dir>/scripts/chatgpt_image.mjs" edit \
  --image "./assets/product.png" \
  --prompt "保持咖啡杯本体、轮廓与材质完全不变，仅把背景替换为暖色日落渐变摄影棚灯光" \
  --out "./generated-images/product-sunset.png"
```

### 常用参数

| 参数                | 说明                                                                                                                         | 默认值                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `--prompt`, `-p`    | 图像描述文本（或改用 `--prompt-file <path>` 传入长提示词文件）                                                               | 必填                                                                |
| `--model`, `-m`     | 生图模型 ID（仅在用户明确点名指定其他模型时传入；未指定时不要传，让脚本自动使用用户在 OiOi-Codex Skills 页面配置的默认模型） | 读取 `$CODEX_HOME/oioi-builtin-skills.json`（兜底 `chatgpt-image`） |
| `--out`, `-o`       | 指定输出文件路径（多张时自动追加 `-1`、`-2` 序号）                                                                           | 无                                                                  |
| `--out-dir`         | 未传 `--out` 时的输出目录                                                                                                    | `./generated-images`                                                |
| `--image`, `-i`     | 仅 `edit` 可用：输入图片路径，可多次传入                                                                                     | 改图必填                                                            |
| `--mask`            | 仅 `edit` 可用：局部重绘遮罩图片路径（PNG 透明区域为待修改区）                                                               | 可选                                                                |
| `--size`            | 图像尺寸（如 `1024x1024`、`1536x1024`、`1024x1536`、`auto`）                                                                 | 仅显式传入时携带                                                    |
| `--quality`         | 图像质量（如 `low`、`medium`、`high`、`auto`）                                                                               | 仅显式传入时携带                                                    |
| `--background`      | 背景模式（如 `transparent`、`opaque`、`auto`）                                                                               | 仅显式传入时携带                                                    |
| `--output-format`   | 输出格式（`png`、`jpeg`、`webp`）                                                                                            | 仅显式传入时携带                                                    |
| `--response-format` | 接口返回形态（`b64_json`、`url`）                                                                                            | 仅显式传入时携带                                                    |
| `--n`               | 同一提示词生成张数（`1`-`10`）                                                                                               | 仅显式传入时携带                                                    |
| `--overwrite`       | 允许覆盖同名目标文件（默认自动递增 `-2`、`-3` 防误覆盖）                                                                     | 关闭                                                                |
| `--dry-run`         | 仅校验配置与参数并打印脱敏请求摘要，不真正发请求扣费                                                                         | 关闭                                                                |

---

## 参数兼容与提示词规范

1. **默认模型尊重 OiOi-Codex 设置**：当用户未在对话里点名要求特定模型时，**不要硬传 `--model`**，脚本会自动读取 `$CODEX_HOME/oioi-builtin-skills.json` 中用户在 OiOi-Codex **Skills** 页面选定的默认模型（未配置时默认 `chatgpt-image`）；只有当用户在对话中明确指定某个模型（例如 `gpt-image-1.5`、`dall-e-3`）时，再传入 `--model <模型ID>` 临时覆盖。
2. **按需传可选参数**：上游中转或后端模型不一定支持全部可选扩展字段；仅在用户明确要求尺寸、透明背景、质量或张数时再传入 `--size`、`--quality`、`--background`、`--output-format`、`--response-format`、`--n`。若服务端返回参数不支持错误（HTTP 400/422），去掉该可选参数重试一次。
3. **保护现有资产**：默认不覆盖用户已有文件（除非用户明确要求替换并加 `--overwrite`）。
4. **高效提示词结构**：
   - **文生图**：按「使用场景/用途 -> 主体对象 -> 环境与背景 -> 风格媒介 -> 构图与光线 -> 需要准确渲染的原文文字（加引号） -> 排除项」组织描述；若用户提示词已非常具体，忠实保留，不擅自加无关角色或文字。
   - **改图 / 修图**：务必写明不变量约束（例如“仅替换背景，保持主体人物五官、服装与边缘光影完全不变”）。
5. **交付清单**：执行成功后，先用 `view_image` 检查成图，再告知用户实际保存的文件路径（若服务端返回了 `revisedPrompts` 且有助于说明，可顺带附上） 。
