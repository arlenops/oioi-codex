---
name: chatgpt-image
description: >
  Generate, edit, or restyle bitmap images through OiOi-Codex's configured OpenAI Images endpoint
  (preferring the built-in `oioi_image` MCP tools `generate_image` and `edit_image`, falling back to
  the bundled CLI script only when MCP tools are unavailable).
  Trigger immediately whenever the user asks to draw, illustrate, paint, design, generate, or edit an
  image, poster, icon, avatar, illustration, or photo, including Chinese and English requests such as:
  画, 画一只, 画一张, 画个, 帮我画, 画图, 生图, 出图, 配图, 改图, 修图, P图, 换背景,
  draw, paint, illustrate, sketch, generate image, create an image, edit image, restyle.
  Do NOT call Codex's built-in `imagegen` skill or `image_gen` tool (often broken on relay configs),
  and never fall back to ASCII art or placeholder SVG code unless the user explicitly asks for ASCII or SVG source.
---

# ChatGPT Image (OiOi-Codex MCP-First Workflow)

Always prioritize calling the built-in **`oioi_image` MCP server** tools directly. Because `oioi_image` runs inside OiOi-Codex's host process rather than the sandboxed shell runner, it reads your active Codex relay/proxy settings automatically and **never triggers repeated `"允许 ChatGPT 连接互联网?"` permission popups**.

## Strict Rules

1. **MCP first, always**: When the `oioi_image` MCP tools (`generate_image`, `edit_image`) are available, call them directly—do **not** run shell commands to probe endpoints or reach for the CLI first.
2. **Inspect & show every result**: Immediately after `generate_image` or `edit_image` succeeds, call **`view_image`** on the returned `files[].path` so the image renders visually in the conversation and you can verify quality.
3. **Never yield to built-in `imagegen` or ASCII/SVG placeholders**:
   - Do **not** invoke Codex's built-in `.system/imagegen` skill or native `image_gen` tool; relay setups require OiOi-Codex's OpenAI Images routing.
   - If the request is `"画小猫"`, `"draw a cat"`, `"画一张海报"`, etc., produce a real bitmap image via `oioi_image`. Never substitute ASCII art (`/\_/\`) or a quick SVG sketch unless the user explicitly requested SVG/ASCII output.
4. **Preserve OiOi-Codex default model choice**: Leave `model` omitted unless the user explicitly names an image model ID. When omitted, `oioi_image` uses the model selected in OiOi-Codex's Skills page (`$CODEX_HOME/oioi-builtin-skills.json`, defaulting to `chatgpt-image`).

## MCP Tools (`oioi_image`)

### `generate_image`

Required:

- `prompt` (string): Rich visual prompt describing subject, composition, lighting, colors, and style.

Common optional parameters:

- `output_path` (string): Explicit target file path (use an absolute path inside the workspace when creating project assets; omit to save under `$CODEX_HOME/generated_images` for chat previews).
- `output_dir` (string): Directory when `output_path` is omitted.
- `size` (string): e.g. `1024x1024`, `1536x1024`, `1024x1536`, `auto`.
- `quality` (string): `low`, `medium`, `high`, `auto`.
- `background` (string): `transparent`, `opaque`, `auto`.
- `output_format` (string): `png`, `jpeg`, `webp`.
- `response_format` (string): `b64_json`, `url`.
- `n` (integer): Number of image variants (`1`–`10`).
- `overwrite` (boolean): Overwrite an existing `output_path` instead of auto-numbering (`-2`, `-3`).
- `model` (string): Explicit override only when requested by the user.

### `edit_image`

Required:

- `prompt` (string): Clear editing/restyle instructions plus what must remain unchanged.
- `images` (string[]): One or more local input image paths.

Optional parameters:

- `mask` (string): Local PNG mask file path whose transparent regions mark areas to inpaint.
- Plus all common optional parameters from `generate_image`.

## CLI Fallback (Only If `oioi_image` MCP Is Unavailable)

If the current Codex session does not expose `mcp__oioi_image__*` / `generate_image` / `edit_image`, use the bundled Node script at `scripts/chatgpt_image.mjs`:

```bash
node scripts/chatgpt_image.mjs generate \
  --prompt "A fluffy orange kitten curled up in warm sunlight, storybook illustration" \
  --size 1024x1024
```

Editing an existing image:

```bash
node scripts/chatgpt_image.mjs edit \
  --image /abs/path/input.png \
  --mask /abs/path/mask.png \
  --prompt "Replace background with golden sunset clouds, keep subject unchanged" \
  --out /abs/path/output.png
```

Useful CLI options: `--out`, `--out-dir`, `--size`, `--model`, `--dry-run`. Environment variable `OIOI_IMAGE_MODEL` overrides `$CODEX_HOME/oioi-builtin-skills.json`, and `--model` overrides both. Remember to call `view_image` on the resulting file path afterward.
