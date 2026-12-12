//! Native stdio MCP server (`oioi_image`) exposing `generate_image` and `edit_image`
//! over the user's configured OiOi-Codex OpenAI Images API endpoint.
//!
//! Runs directly inside Codex's host MCP process pool rather than inside the sandboxed
//! shell runner, avoiding repeated network approval popups on default sandbox modes.

use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use toml_edit::{DocumentMut, Item};
use url::Url;
use uuid::Uuid;

pub const BUILTIN_IMAGE_MCP_ID: &str = "oioi_image";
pub const BUILTIN_IMAGE_MCP_ARG: &str = "--mcp-chatgpt-image";

const DEFAULT_MODEL: &str = "chatgpt-image";
const BUILTIN_SKILL_KEY: &str = "chatgpt-image";
const BUILTIN_SKILLS_CONFIG_FILENAME: &str = "oioi-builtin-skills.json";
const REQUEST_TIMEOUT_SECS: u64 = 180;
const DOWNLOAD_TIMEOUT_SECS: u64 = 120;
const USER_AGENT: &str = concat!("oioi-codex-mcp-image/", env!("CARGO_PKG_VERSION"));
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";
const MAX_CONTENT_LENGTH_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FrameStyle {
    Line,
    ContentLength,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ImageCommand {
    Generate,
    Edit,
}

#[derive(Debug, Clone)]
struct ResolvedConnection {
    endpoint: String,
    api_key: String,
    loopback: bool,
    model: String,
    codex_dir: PathBuf,
}

#[derive(Debug, Clone)]
struct InputImage {
    filename: String,
    mime_type: &'static str,
    bytes: Vec<u8>,
}

#[derive(Debug, Clone)]
struct ToolCallArgs {
    command: ImageCommand,
    prompt: String,
    model: Option<String>,
    output_path: Option<String>,
    output_dir: Option<String>,
    images: Vec<String>,
    mask: Option<String>,
    size: Option<String>,
    quality: Option<String>,
    background: Option<String>,
    output_format: Option<String>,
    response_format: Option<String>,
    n: Option<u64>,
    overwrite: bool,
}

/// Entrypoint invoked when `oioi-codex --mcp-chatgpt-image` starts as an MCP stdio server.
pub fn run_stdio_blocking() -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|err| format!("初始化异步运行时失败: {err}"))?;

    runtime.block_on(async {
        let stdin = tokio::io::stdin();
        let stdout = tokio::io::stdout();
        serve_stdio_streams(stdin, stdout).await
    })
}

async fn serve_stdio_streams<R, W>(reader: R, mut writer: W) -> Result<(), String>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut buf_reader = BufReader::new(reader);
    loop {
        let Some((style, msg)) = read_jsonrpc_message(&mut buf_reader).await? else {
            break;
        };
        if let Some(response) = handle_jsonrpc_message(msg).await {
            write_jsonrpc_message(&mut writer, style, &response).await?;
        }
    }
    Ok(())
}

async fn read_jsonrpc_message<R>(
    reader: &mut BufReader<R>,
) -> Result<Option<(FrameStyle, Value)>, String>
where
    R: AsyncRead + Unpin,
{
    loop {
        let mut line = String::new();
        let bytes_read = reader
            .read_line(&mut line)
            .await
            .map_err(|err| format!("读取标准输入失败: {err}"))?;
        if bytes_read == 0 {
            return Ok(None);
        }

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(len_text) = trimmed
            .strip_prefix("Content-Length:")
            .or_else(|| trimmed.strip_prefix("content-length:"))
        {
            let content_len = len_text
                .trim()
                .parse::<usize>()
                .map_err(|err| format!("解析 Content-Length 失败: {err}"))?;
            if content_len > MAX_CONTENT_LENGTH_BYTES {
                return Err(format!("Content-Length 超出安全限制: {content_len}"));
            }

            loop {
                let mut hdr = String::new();
                let hdr_read = reader
                    .read_line(&mut hdr)
                    .await
                    .map_err(|err| format!("读取 MCP 头部失败: {err}"))?;
                if hdr_read == 0 {
                    return Ok(None);
                }
                if hdr.trim().is_empty() {
                    break;
                }
            }

            let mut body = vec![0u8; content_len];
            reader
                .read_exact(&mut body)
                .await
                .map_err(|err| format!("读取 MCP 消息体失败: {err}"))?;
            let value: Value = serde_json::from_slice(&body)
                .map_err(|err| format!("解析 Content-Length JSON-RPC 消息失败: {err}"))?;
            return Ok(Some((FrameStyle::ContentLength, value)));
        }

        if trimmed.to_ascii_lowercase().starts_with("content-type:") {
            continue;
        }

        let value: Value = serde_json::from_str(trimmed)
            .map_err(|err| format!("解析 JSON-RPC 行消息失败: {err}"))?;
        return Ok(Some((FrameStyle::Line, value)));
    }
}

async fn write_jsonrpc_message<W>(
    writer: &mut W,
    style: FrameStyle,
    value: &Value,
) -> Result<(), String>
where
    W: AsyncWrite + Unpin,
{
    let payload =
        serde_json::to_string(value).map_err(|err| format!("序列化 JSON-RPC 响应失败: {err}"))?;
    match style {
        FrameStyle::Line => {
            writer
                .write_all(payload.as_bytes())
                .await
                .map_err(|err| format!("写入标准输出失败: {err}"))?;
            writer
                .write_all(b"\n")
                .await
                .map_err(|err| format!("写入换行符失败: {err}"))?;
        }
        FrameStyle::ContentLength => {
            let header = format!("Content-Length: {}\r\n\r\n", payload.len());
            writer
                .write_all(header.as_bytes())
                .await
                .map_err(|err| format!("写入消息头失败: {err}"))?;
            writer
                .write_all(payload.as_bytes())
                .await
                .map_err(|err| format!("写入消息体失败: {err}"))?;
        }
    }
    writer
        .flush()
        .await
        .map_err(|err| format!("刷新标准输出失败: {err}"))?;
    Ok(())
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn jsonrpc_err(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        }
    })
}

async fn handle_jsonrpc_message(msg: Value) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str);
    let id = msg.get("id").cloned();

    let Some(method) = method else {
        // Ignore unexpected response frames without method.
        return None;
    };

    // Notifications omit "id": never send a response.
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let req_id = id.expect("checked Some");
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            let requested_protocol = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .unwrap_or(DEFAULT_PROTOCOL_VERSION);
            Some(jsonrpc_ok(
                req_id,
                json!({
                    "protocolVersion": requested_protocol,
                    "capabilities": {
                        "tools": {
                            "listChanged": false
                        }
                    },
                    "serverInfo": {
                        "name": "oioi-chatgpt-image",
                        "version": env!("CARGO_PKG_VERSION"),
                    },
                    "instructions": server_instructions(),
                }),
            ))
        }
        "ping" => Some(jsonrpc_ok(req_id, json!({}))),
        "tools/list" => Some(jsonrpc_ok(req_id, json!({ "tools": mcp_tools_list() }))),
        "tools/call" => {
            let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
                return Some(jsonrpc_err(req_id, -32602, "Missing tool name"));
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match execute_tool_call(tool_name, arguments).await {
                Ok(result) => Some(jsonrpc_ok(
                    req_id,
                    json!({
                        "content": [{ "type": "text", "text": result }],
                        "isError": false,
                    }),
                )),
                Err(err_msg) => Some(jsonrpc_ok(
                    req_id,
                    json!({
                        "content": [{ "type": "text", "text": format!("Error: {err_msg}") }],
                        "isError": true,
                    }),
                )),
            }
        }
        other => Some(jsonrpc_err(
            req_id,
            -32601,
            format!("Method not found: {other}"),
        )),
    }
}

fn server_instructions() -> &'static str {
    "Use `generate_image` or `edit_image` from this `oioi_image` MCP server directly whenever the user asks to draw, illustrate, paint, design, generate, or edit a bitmap image (画、画一只、画一张、画图、生图、出图、配图、改图、修图). Do NOT call built-in `image_gen` or fall back to ASCII art or SVG placeholders because OiOi-Codex routes image models through this server without needing sandbox internet permission popups. After generation succeeds, always call `view_image` on the returned file path(s) to inspect and present the result."
}

fn shared_optional_properties() -> Value {
    json!({
        "model": {
            "type": "string",
            "description": "Optional image model ID (for example gpt-image-1.5 or dall-e-3). Leave omitted unless the user explicitly requested a specific model so OiOi-Codex's configured default model applies."
        },
        "output_path": {
            "type": "string",
            "description": "Optional explicit output file path. Strongly prefer an absolute path inside the current workspace when creating project assets; omit to save into $CODEX_HOME/generated_images for chat previews."
        },
        "output_dir": {
            "type": "string",
            "description": "Optional output directory when output_path is omitted. Defaults to $CODEX_HOME/generated_images."
        },
        "size": {
            "type": "string",
            "description": "Optional image size, e.g. 1024x1024, 1536x1024, 1024x1536, auto."
        },
        "quality": {
            "type": "string",
            "description": "Optional quality setting: low, medium, high, auto."
        },
        "background": {
            "type": "string",
            "description": "Optional background mode: transparent, opaque, auto."
        },
        "output_format": {
            "type": "string",
            "enum": ["png", "jpeg", "webp"],
            "description": "Optional output image format."
        },
        "response_format": {
            "type": "string",
            "enum": ["b64_json", "url"],
            "description": "Optional API response format."
        },
        "n": {
            "type": "integer",
            "minimum": 1,
            "maximum": 10,
            "description": "Number of image variants to generate (1-10)."
        },
        "overwrite": {
            "type": "boolean",
            "description": "Whether to overwrite existing files at output_path instead of appending -2, -3."
        }
    })
}

fn merge_properties(base: Value, extra: Value) -> Value {
    let mut map = base.as_object().cloned().unwrap_or_default();
    if let Some(extra_obj) = extra.as_object() {
        for (k, v) in extra_obj {
            map.insert(k.clone(), v.clone());
        }
    }
    Value::Object(map)
}

fn mcp_tools_list() -> Vec<Value> {
    let common = shared_optional_properties();
    let gen_props = merge_properties(
        json!({
            "prompt": {
                "type": "string",
                "description": "Detailed prompt describing the image to generate."
            }
        }),
        common.clone(),
    );
    let edit_props = merge_properties(
        json!({
            "prompt": {
                "type": "string",
                "description": "Detailed instructions describing how to edit or combine the input image(s), preserving explicit invariants."
            },
            "images": {
                "type": "array",
                "items": { "type": "string" },
                "minItems": 1,
                "description": "Local file path(s) of source/reference image(s) to edit."
            },
            "mask": {
                "type": "string",
                "description": "Optional local PNG mask file path where transparent pixels mark regions to inpaint."
            }
        }),
        common,
    );

    let annotations = json!({
        "readOnlyHint": false,
        "destructiveHint": false,
        "idempotentHint": false,
        "openWorldHint": false
    });

    vec![
        json!({
            "name": "generate_image",
            "description": "Generate bitmap images via OiOi-Codex's configured chatgpt-image model without sandbox network prompts. Prefer this tool whenever the user says 画, 画一只, 画一张, 画图, 生图, 出图, 配图, draw, paint, or generate image. Returns saved PNG/JPEG/WEBP file path(s) to inspect with view_image.",
            "inputSchema": {
                "type": "object",
                "properties": gen_props,
                "required": ["prompt"],
                "additionalProperties": false
            },
            "annotations": annotations.clone(),
        }),
        json!({
            "name": "edit_image",
            "description": "Edit, restyle, or inpaint existing bitmap images via OiOi-Codex's configured chatgpt-image model without sandbox network prompts. Use whenever the user says 改图, 修图, P图, 换背景, or edit image. Returns saved file path(s) to inspect with view_image.",
            "inputSchema": {
                "type": "object",
                "properties": edit_props,
                "required": ["prompt", "images"],
                "additionalProperties": false
            },
            "annotations": annotations,
        }),
    ]
}

fn parse_optional_trimmed_string(args: &Value, key: &str) -> Result<Option<String>, String> {
    let Some(val) = args.get(key) else {
        return Ok(None);
    };
    if val.is_null() {
        return Ok(None);
    }
    let Some(s) = val.as_str() else {
        return Err(format!("参数 {key} 必须为字符串。"));
    };
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return Err(format!("参数 {key} 不能为空字符串。"));
    }
    Ok(Some(trimmed.to_string()))
}

fn parse_tool_call_args(tool_name: &str, raw_args: Value) -> Result<ToolCallArgs, String> {
    let command = match tool_name {
        "generate_image" => ImageCommand::Generate,
        "edit_image" => ImageCommand::Edit,
        _ => {
            return Err(format!(
                "未知工具 \"{tool_name}\"，仅支持 generate_image 或 edit_image。"
            ))
        }
    };

    if !raw_args.is_object() {
        return Err("工具参数必须是 JSON 对象。".to_string());
    }

    let prompt = raw_args
        .get("prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "缺少有效的 prompt 参数。".to_string())?
        .to_string();

    let model = parse_optional_trimmed_string(&raw_args, "model")?;
    let output_path = parse_optional_trimmed_string(&raw_args, "output_path")?;
    let output_dir = parse_optional_trimmed_string(&raw_args, "output_dir")?;
    let mask = parse_optional_trimmed_string(&raw_args, "mask")?;
    let size = parse_optional_trimmed_string(&raw_args, "size")?;
    let quality = parse_optional_trimmed_string(&raw_args, "quality")?;
    let background = parse_optional_trimmed_string(&raw_args, "background")?;

    let output_format = match parse_optional_trimmed_string(&raw_args, "output_format")? {
        Some(raw) => {
            let norm = raw.to_ascii_lowercase();
            let norm = if norm == "jpg" {
                "jpeg".to_string()
            } else {
                norm
            };
            if !matches!(norm.as_str(), "png" | "jpeg" | "webp") {
                return Err(format!(
                    "output_format 仅支持 png、jpeg 或 webp，收到 \"{raw}\"。"
                ));
            }
            Some(norm)
        }
        None => None,
    };

    let response_format = match parse_optional_trimmed_string(&raw_args, "response_format")? {
        Some(raw) => {
            if !matches!(raw.as_str(), "b64_json" | "url") {
                return Err(format!(
                    "response_format 仅支持 b64_json 或 url，收到 \"{raw}\"。"
                ));
            }
            Some(raw)
        }
        None => None,
    };

    let n = match raw_args.get("n") {
        None | Some(Value::Null) => None,
        Some(val) => {
            let count = val
                .as_u64()
                .ok_or_else(|| "参数 n 必须为 1 到 10 之间的整数。".to_string())?;
            if !(1..=10).contains(&count) {
                return Err("参数 n 必须为 1 到 10 之间的整数。".to_string());
            }
            Some(count)
        }
    };

    let overwrite = raw_args
        .get("overwrite")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let mut images = Vec::new();
    if let Some(imgs_val) = raw_args.get("images") {
        if !imgs_val.is_null() {
            let arr = imgs_val
                .as_array()
                .ok_or_else(|| "参数 images 必须为文件路径数组。".to_string())?;
            for item in arr {
                let s = item
                    .as_str()
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .ok_or_else(|| "images 数组中包含空或非字符串路径。".to_string())?;
                images.push(s.to_string());
            }
        }
    }

    if command == ImageCommand::Edit && images.is_empty() {
        return Err("edit_image 至少需要传入一个本地图片路径（images 数组）。".to_string());
    }

    Ok(ToolCallArgs {
        command,
        prompt,
        model,
        output_path,
        output_dir,
        images,
        mask,
        size,
        quality,
        background,
        output_format,
        response_format,
        n,
        overwrite,
    })
}

fn resolve_codex_dir() -> PathBuf {
    if let Ok(codex_home) = std::env::var("CODEX_HOME") {
        let trimmed = codex_home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    crate::codex_config::get_codex_config_dir()
}

fn read_toml_str(item: &Item) -> Option<&str> {
    item.as_str().map(str::trim).filter(|s| !s.is_empty())
}

fn resolve_connection(model_override: Option<&str>) -> Result<ResolvedConnection, String> {
    let codex_dir = resolve_codex_dir();
    let config_path = codex_dir.join("config.toml");
    let auth_path = codex_dir.join("auth.json");
    let builtin_cfg_path = codex_dir.join(BUILTIN_SKILLS_CONFIG_FILENAME);

    let mut top_provider_id = String::new();
    let mut top_base_url = String::new();
    let mut active_base_url = String::new();
    let mut active_bearer = String::new();
    let mut active_env_key = String::new();

    if config_path.is_file() {
        let raw_toml = std::fs::read_to_string(&config_path)
            .map_err(|err| format!("读取 {} 失败: {err}", config_path.display()))?;
        if let Ok(doc) = raw_toml.parse::<DocumentMut>() {
            if let Some(pid) = doc.get("model_provider").and_then(read_toml_str) {
                top_provider_id = pid.to_string();
            }
            if let Some(burl) = doc.get("base_url").and_then(read_toml_str) {
                top_base_url = burl.to_string();
            }
            if !top_provider_id.is_empty() {
                if let Some(provider_tbl) = doc
                    .get("model_providers")
                    .and_then(Item::as_table_like)
                    .and_then(|providers| providers.get(&top_provider_id))
                    .and_then(Item::as_table_like)
                {
                    if let Some(burl) = provider_tbl.get("base_url").and_then(|v| v.as_str()) {
                        active_base_url = burl.trim().to_string();
                    }
                    if let Some(tok) = provider_tbl
                        .get("experimental_bearer_token")
                        .and_then(|v| v.as_str())
                    {
                        active_bearer = tok.trim().to_string();
                    }
                    if let Some(env_k) = provider_tbl.get("env_key").and_then(|v| v.as_str()) {
                        active_env_key = env_k.trim().to_string();
                    }
                }
            }
        }
    }

    let raw_base_url = env_non_empty("OIOI_IMAGE_BASE_URL")
        .or_else(|| non_empty_string(&active_base_url))
        .or_else(|| non_empty_string(&top_base_url))
        .or_else(|| env_non_empty("OPENAI_BASE_URL"))
        .ok_or_else(|| {
            format!(
                "未在 {} 中找到有效 base_url。请先在 OiOi-Codex 同步账号配置。",
                config_path.display()
            )
        })?;

    let mut auth_openai_key = String::new();
    if auth_path.is_file() {
        if let Ok(raw_auth) = std::fs::read_to_string(&auth_path) {
            if let Ok(auth_json) = serde_json::from_str::<Value>(&raw_auth) {
                if let Some(k) = auth_json.get("OPENAI_API_KEY").and_then(Value::as_str) {
                    auth_openai_key = k.trim().to_string();
                }
            }
        }
    }

    let mut configured_model = String::new();
    if builtin_cfg_path.is_file() {
        if let Ok(raw_builtin) = std::fs::read_to_string(&builtin_cfg_path) {
            if let Ok(builtin_json) = serde_json::from_str::<Value>(&raw_builtin) {
                if let Some(m) = builtin_json
                    .get(BUILTIN_SKILL_KEY)
                    .and_then(|v| v.get("model"))
                    .and_then(Value::as_str)
                {
                    configured_model = m.trim().to_string();
                }
            }
        }
    }

    let env_key_val = if active_env_key.is_empty() {
        None
    } else {
        env_non_empty(&active_env_key)
    };

    let model = model_override
        .and_then(non_empty_string)
        .or_else(|| env_non_empty("OIOI_IMAGE_MODEL"))
        .or_else(|| non_empty_string(&configured_model))
        .unwrap_or_else(|| DEFAULT_MODEL.to_string());

    Ok(ResolvedConnection {
        endpoint: raw_base_url,
        api_key: non_empty_string(&active_bearer)
            .or(env_key_val)
            .or_else(|| non_empty_string(&auth_openai_key))
            .or_else(|| env_non_empty("OPENAI_API_KEY"))
            .unwrap_or_default(),
        loopback: false,
        model,
        codex_dir,
    })
}

fn finalize_connection(
    mut conn: ResolvedConnection,
    command: ImageCommand,
) -> Result<ResolvedConnection, String> {
    let (endpoint, host) = build_images_endpoint(&conn.endpoint, command)?;
    let loopback = is_loopback_host(&host);
    if conn.api_key.is_empty() && loopback {
        conn.api_key = "PROXY_MANAGED".to_string();
    }
    if conn.api_key.is_empty() {
        let auth_path = conn.codex_dir.join("auth.json");
        return Err(format!(
            "未在 {} 中找到 OPENAI_API_KEY。请先在 OiOi-Codex 完成登录并同步配置。",
            auth_path.display()
        ));
    }
    conn.endpoint = endpoint;
    conn.loopback = loopback;
    Ok(conn)
}

fn non_empty_string(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn env_non_empty(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .as_deref()
        .and_then(non_empty_string)
}

fn is_loopback_host(hostname: &str) -> bool {
    let lower = hostname.trim().to_ascii_lowercase();
    matches!(lower.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]")
}

fn build_images_endpoint(
    raw_base_url: &str,
    command: ImageCommand,
) -> Result<(String, String), String> {
    let mut parsed = Url::parse(raw_base_url.trim())
        .map_err(|_| format!("无效的 base_url: \"{raw_base_url}\"，请检查 Codex 配置。"))?;

    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!(
            "不支持的协议 \"{}\"，仅支持 http:// 或 https://。",
            parsed.scheme()
        ));
    }

    let mut base_path = parsed.path().trim_end_matches('/').to_string();
    for suffix in [
        "/responses/compact",
        "/responses",
        "/chat/completions",
        "/images/generations",
        "/images/edits",
    ] {
        if let Some(stripped) = base_path.strip_suffix(suffix) {
            base_path = stripped.trim_end_matches('/').to_string();
            break;
        }
    }
    if base_path.is_empty() {
        base_path = "/v1".to_string();
    }

    let leaf = match command {
        ImageCommand::Generate => "/images/generations",
        ImageCommand::Edit => "/images/edits",
    };
    parsed.set_path(&format!("{base_path}{leaf}"));
    let host = parsed.host_str().unwrap_or_default().to_string();
    Ok((parsed.to_string(), host))
}

fn sanitize_secret_text(raw: &str, api_key: &str) -> String {
    if api_key.is_empty() || api_key == "PROXY_MANAGED" {
        return raw.to_string();
    }
    raw.replace(api_key, "[REDACTED]")
}

fn detect_image_format_from_bytes(buf: &[u8]) -> Option<&'static str> {
    if buf.len() >= 8 && &buf[..8] == b"\x89PNG\r\n\x1a\n" {
        return Some("png");
    }
    if buf.len() >= 3 && buf[..3] == [0xff, 0xd8, 0xff] {
        return Some("jpeg");
    }
    if buf.len() >= 12 && &buf[..4] == b"RIFF" && &buf[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

fn format_to_extension(fmt: &str) -> &'static str {
    match fmt {
        "jpeg" => "jpg",
        "webp" => "webp",
        _ => "png",
    }
}

fn infer_input_image_mime(file_path: &Path, buf: &[u8]) -> &'static str {
    match detect_image_format_from_bytes(buf) {
        Some("png") => "image/png",
        Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        _ => match file_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref()
        {
            Some("png") => "image/png",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            _ => "application/octet-stream",
        },
    }
}

fn read_input_image(raw_path: &str, label: &str) -> Result<InputImage, String> {
    let path = Path::new(raw_path);
    if !path.exists() {
        return Err(format!("{label}文件不存在: {raw_path}"));
    }
    if !path.is_file() {
        return Err(format!("{label}路径不是普通文件: {raw_path}"));
    }
    let bytes =
        std::fs::read(path).map_err(|err| format!("读取{label}文件失败 ({raw_path}): {err}"))?;
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image.png")
        .to_string();
    let mime_type = infer_input_image_mime(path, &bytes);
    Ok(InputImage {
        filename,
        mime_type,
        bytes,
    })
}

fn escape_multipart_param(raw: &str) -> String {
    raw.replace(['\r', '\n', '"'], "_")
}

fn build_edit_multipart_body(
    model: &str,
    prompt: &str,
    images: &[InputImage],
    mask: Option<&InputImage>,
    optional_fields: &HashMap<&'static str, String>,
) -> (String, Vec<u8>) {
    let boundary = format!("----OiOiCodexBoundary{}", Uuid::new_v4().simple());
    let mut body = Vec::new();

    let push_field = |buf: &mut Vec<u8>, name: &str, value: &str| {
        let _ = write!(
            buf,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{}\r\n",
            escape_multipart_param(name),
            value
        );
    };
    let push_file = |buf: &mut Vec<u8>, field_name: &str, file: &InputImage| {
        let _ = write!(
            buf,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
            escape_multipart_param(field_name),
            escape_multipart_param(&file.filename),
            file.mime_type
        );
        buf.extend_from_slice(&file.bytes);
        buf.extend_from_slice(b"\r\n");
    };

    push_field(&mut body, "model", model);
    push_field(&mut body, "prompt", prompt);

    let img_field = if images.len() > 1 { "image[]" } else { "image" };
    for img in images {
        push_file(&mut body, img_field, img);
    }
    if let Some(m) = mask {
        push_file(&mut body, "mask", m);
    }
    let mut sorted_keys: Vec<_> = optional_fields.keys().copied().collect();
    sorted_keys.sort_unstable();
    for key in sorted_keys {
        if let Some(val) = optional_fields.get(key) {
            push_field(&mut body, key, val);
        }
    }

    let _ = write!(body, "--{boundary}--\r\n");
    (format!("multipart/form-data; boundary={boundary}"), body)
}

fn collect_optional_fields(args: &ToolCallArgs) -> HashMap<&'static str, String> {
    let mut map = HashMap::new();
    if let Some(n) = args.n {
        map.insert("n", n.to_string());
    }
    if let Some(ref size) = args.size {
        map.insert("size", size.clone());
    }
    if let Some(ref quality) = args.quality {
        map.insert("quality", quality.clone());
    }
    if let Some(ref bg) = args.background {
        map.insert("background", bg.clone());
    }
    if let Some(ref fmt) = args.output_format {
        map.insert("output_format", fmt.clone());
    }
    if let Some(ref rf) = args.response_format {
        map.insert("response_format", rf.clone());
    }
    map
}

fn decode_base64_payload(raw: &str) -> Result<Vec<u8>, String> {
    let cleaned = raw.trim();
    let b64 = if cleaned
        .get(..5)
        .is_some_and(|p| p.eq_ignore_ascii_case("data:"))
    {
        cleaned
            .split_once(",")
            .map(|(_, data)| data)
            .ok_or_else(|| "不支持的 data URL 格式，缺少 base64 数据段。".to_string())?
    } else {
        cleaned
    };
    let compact: String = b64.chars().filter(|ch| !ch.is_ascii_whitespace()).collect();
    BASE64_STANDARD
        .decode(compact.as_bytes())
        .map_err(|err| format!("解码 base64 图像数据失败: {err}"))
}

async fn resolve_image_bytes(
    client: &reqwest::Client,
    item: &Value,
    api_key: &str,
) -> Result<Vec<u8>, String> {
    if let Some(b64) = item
        .get("b64_json")
        .and_then(Value::as_str)
        .and_then(non_empty_string)
    {
        return decode_base64_payload(&b64);
    }
    if let Some(url_raw) = item
        .get("url")
        .and_then(Value::as_str)
        .and_then(non_empty_string)
    {
        if url_raw
            .get(..5)
            .is_some_and(|p| p.eq_ignore_ascii_case("data:"))
        {
            return decode_base64_payload(&url_raw);
        }
        let parsed = Url::parse(&url_raw).map_err(|_| {
            format!(
                "服务端返回了无效的图片 URL: {}",
                sanitize_secret_text(&url_raw, api_key)
            )
        })?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err(format!(
                "拒绝下载非 http/https 协议的图片 URL: {}",
                parsed.scheme()
            ));
        }
        let resp = client
            .get(parsed.as_str())
            .header(reqwest::header::USER_AGENT, USER_AGENT)
            .timeout(Duration::from_secs(DOWNLOAD_TIMEOUT_SECS))
            .send()
            .await
            .map_err(|err| {
                format!(
                    "下载生成图片失败: {}",
                    sanitize_secret_text(&err.to_string(), api_key)
                )
            })?;
        if !resp.status().is_success() {
            return Err(format!(
                "下载生成图片失败（HTTP {}）",
                resp.status().as_u16()
            ));
        }
        let bytes = resp.bytes().await.map_err(|err| {
            format!(
                "读取生成图片响应流失败: {}",
                sanitize_secret_text(&err.to_string(), api_key)
            )
        })?;
        return Ok(bytes.to_vec());
    }
    Err("响应条目既不包含 b64_json，也不包含 url。".to_string())
}

fn build_run_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let rand_suffix = &Uuid::new_v4().simple().to_string()[..4];
    format!("{secs}-{rand_suffix}")
}

fn resolve_unique_file_path(desired_path: &Path, overwrite: bool) -> PathBuf {
    if overwrite || !desired_path.exists() {
        return desired_path.to_path_buf();
    }
    let parent = desired_path.parent().unwrap_or_else(|| Path::new("."));
    let stem = desired_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
    let ext = desired_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    let mut counter = 2usize;
    loop {
        let filename = if ext.is_empty() {
            format!("{stem}-{counter}")
        } else {
            format!("{stem}-{counter}.{ext}")
        };
        let candidate = parent.join(filename);
        if !candidate.exists() {
            return candidate;
        }
        counter += 1;
    }
}

fn resolve_writable_path(raw: &str, default_dir: &Path) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() {
        return p.to_path_buf();
    }
    // MCP servers spawned by GUI desktop apps often inherit "/" (read-only on macOS) as CWD.
    if let Ok(cwd) = std::env::current_dir() {
        if cwd != Path::new("/") && !cwd.as_os_str().is_empty() {
            return cwd.join(p);
        }
    }
    default_dir.join(p)
}

#[allow(clippy::too_many_arguments)]
fn resolve_output_path(
    output_path: Option<&str>,
    output_dir: Option<&str>,
    default_dir: &Path,
    index: usize,
    total: usize,
    detected_format: Option<&str>,
    fallback_format: Option<&str>,
    overwrite: bool,
    run_stamp: &str,
) -> PathBuf {
    let ext = format_to_extension(detected_format.or(fallback_format).unwrap_or("png"));

    if let Some(raw_out) = output_path {
        let resolved = resolve_writable_path(raw_out, default_dir);
        let parent = resolved.parent().unwrap_or(default_dir);
        let stem = resolved
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("chatgpt-image");
        let chosen_ext = resolved
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| !e.is_empty())
            .unwrap_or(ext);
        let base_target = if total > 1 {
            parent.join(format!("{stem}-{}.{chosen_ext}", index + 1))
        } else {
            parent.join(format!("{stem}.{chosen_ext}"))
        };
        return resolve_unique_file_path(&base_target, overwrite);
    }

    let resolved_dir = match output_dir {
        Some(raw_dir) => resolve_writable_path(raw_dir, default_dir),
        None => default_dir.to_path_buf(),
    };
    let filename = if total > 1 {
        format!("chatgpt-image-{run_stamp}-{}.{ext}", index + 1)
    } else {
        format!("chatgpt-image-{run_stamp}.{ext}")
    };
    resolve_unique_file_path(&resolved_dir.join(filename), overwrite)
}

fn format_http_error(status: u16, raw_text: &str, api_key: &str) -> String {
    let safe_text = sanitize_secret_text(raw_text, api_key).trim().to_string();
    let mut detail = safe_text.clone();
    if !safe_text.is_empty() {
        if let Ok(parsed) = serde_json::from_str::<Value>(&safe_text) {
            if let Some(msg) = parsed
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .or_else(|| parsed.get("message").and_then(Value::as_str))
            {
                let trimmed = msg.trim();
                if !trimmed.is_empty() {
                    detail = sanitize_secret_text(trimmed, api_key);
                }
            }
        }
    }
    let clipped: String = detail.chars().take(600).collect();
    if detail.chars().count() > 600 {
        format!("生图接口返回 HTTP {status}: {clipped}...")
    } else if !clipped.is_empty() {
        format!("生图接口返回 HTTP {status}: {clipped}")
    } else {
        format!("生图接口返回 HTTP {status}。")
    }
}

async fn execute_tool_call(tool_name: &str, raw_args: Value) -> Result<String, String> {
    let args = parse_tool_call_args(tool_name, raw_args)?;
    let input_images = if args.command == ImageCommand::Edit {
        args.images
            .iter()
            .enumerate()
            .map(|(idx, p)| read_input_image(p, &format!("第 {} 张输入图片", idx + 1)))
            .collect::<Result<Vec<_>, _>>()?
    } else {
        Vec::new()
    };
    let input_mask = args
        .mask
        .as_deref()
        .map(|p| read_input_image(p, "遮罩"))
        .transpose()?;

    let raw_conn = resolve_connection(args.model.as_deref())?;
    let conn = finalize_connection(raw_conn, args.command)?;
    let optional_fields = collect_optional_fields(&args);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .build()
        .map_err(|err| format!("初始化 HTTP 客户端失败: {err}"))?;

    let mut req = client
        .post(&conn.endpoint)
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .bearer_auth(&conn.api_key);

    if args.command == ImageCommand::Edit {
        let (content_type, body) = build_edit_multipart_body(
            &conn.model,
            &args.prompt,
            &input_images,
            input_mask.as_ref(),
            &optional_fields,
        );
        req = req
            .header(reqwest::header::CONTENT_TYPE, content_type)
            .body(body);
    } else {
        let mut json_body = serde_json::Map::new();
        json_body.insert("model".into(), json!(conn.model));
        json_body.insert("prompt".into(), json!(args.prompt));
        if let Some(n) = args.n {
            json_body.insert("n".into(), json!(n));
        }
        if let Some(ref size) = args.size {
            json_body.insert("size".into(), json!(size));
        }
        if let Some(ref quality) = args.quality {
            json_body.insert("quality".into(), json!(quality));
        }
        if let Some(ref bg) = args.background {
            json_body.insert("background".into(), json!(bg));
        }
        if let Some(ref fmt) = args.output_format {
            json_body.insert("output_format".into(), json!(fmt));
        }
        if let Some(ref rf) = args.response_format {
            json_body.insert("response_format".into(), json!(rf));
        }
        req = req.json(&Value::Object(json_body));
    }

    let response = req.send().await.map_err(|err| {
        let msg = sanitize_secret_text(&err.to_string(), &conn.api_key);
        if conn.loopback && (msg.contains("Connection refused") || msg.contains("os error 61")) {
            format!(
                "本地代理连接被拒绝（{}）：请确保 OiOi-Codex 主程序正在运行且路由模式本地代理已开启。",
                conn.endpoint
            )
        } else {
            format!("请求生图接口失败: {msg}")
        }
    })?;

    let status = response.status();
    let raw_response_text = response.text().await.map_err(|err| {
        format!(
            "读取生图接口响应失败: {}",
            sanitize_secret_text(&err.to_string(), &conn.api_key)
        )
    })?;

    if !status.is_success() {
        return Err(format_http_error(
            status.as_u16(),
            &raw_response_text,
            &conn.api_key,
        ));
    }

    let payload: Value = serde_json::from_str(&raw_response_text)
        .map_err(|_| "生图接口返回了非 JSON 响应，无法解析图像数据。".to_string())?;
    let data_items = payload
        .get("data")
        .and_then(Value::as_array)
        .filter(|arr| !arr.is_empty())
        .ok_or_else(|| "生图接口成功响应但未返回任何图像 data 条目。".to_string())?;

    let run_stamp = build_run_timestamp();
    let default_dir = conn.codex_dir.join("generated_images");
    let mut saved_files = Vec::new();
    let mut revised_prompts = Vec::new();

    for (idx, item) in data_items.iter().enumerate() {
        if let Some(rp) = item
            .get("revised_prompt")
            .and_then(Value::as_str)
            .and_then(non_empty_string)
        {
            revised_prompts.push(rp);
        }
        let image_bytes = resolve_image_bytes(&client, item, &conn.api_key).await?;
        let detected = detect_image_format_from_bytes(&image_bytes);
        let fallback = args.output_format.as_deref().unwrap_or("png");
        let final_fmt = detected.unwrap_or(fallback);
        let out_path = resolve_output_path(
            args.output_path.as_deref(),
            args.output_dir.as_deref(),
            &default_dir,
            idx,
            data_items.len(),
            detected,
            args.output_format.as_deref(),
            args.overwrite,
            &run_stamp,
        );
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| format!("创建输出目录 {} 失败: {err}", parent.display()))?;
        }
        std::fs::write(&out_path, &image_bytes)
            .map_err(|err| format!("保存图像文件 {} 失败: {err}", out_path.display()))?;
        saved_files.push(json!({
            "path": out_path.display().to_string(),
            "format": format_to_extension(final_fmt),
            "bytes": image_bytes.len(),
        }));
    }

    let summary = json!({
        "ok": true,
        "command": if args.command == ImageCommand::Edit { "edit" } else { "generate" },
        "model": conn.model,
        "endpoint": conn.endpoint,
        "files": saved_files,
        "revisedPrompts": revised_prompts,
        "hint": "Call view_image on the saved file path(s) to inspect and display the generated image to the user.",
    });
    serde_json::to_string_pretty(&summary).map_err(|err| format!("序列化返回结果失败: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TestHome;
    use axum::{
        body::Bytes,
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::post,
        Router,
    };
    use serial_test::serial;
    use std::sync::{Arc, Mutex};

    const ONE_PIXEL_PNG: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0b, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x60,
        0x00, 0x02, 0x00, 0x00, 0x05, 0x00, 0x01, 0x7a, 0x5e, 0xab, 0x3f, 0x00, 0x00, 0x00, 0x00,
        0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];

    #[derive(Clone, Default)]
    struct MockApiState {
        calls: Arc<Mutex<Vec<(String, String, String, Vec<u8>)>>>,
    }

    async fn start_mock_image_api() -> (String, MockApiState) {
        let state = MockApiState::default();
        let app = Router::new()
            .route(
                "/v1/images/generations",
                post(
                    |State(st): State<MockApiState>, headers: HeaderMap, body: Bytes| async move {
                        let auth = headers
                            .get("authorization")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let ct = headers
                            .get("content-type")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        st.calls.lock().unwrap().push((
                            "generate".to_string(),
                            auth,
                            ct,
                            body.to_vec(),
                        ));
                        let b64 = BASE64_STANDARD.encode(ONE_PIXEL_PNG);
                        (
                            StatusCode::OK,
                            axum::Json(json!({
                                "data": [{ "b64_json": b64, "revised_prompt": "cute orange kitten" }]
                            })),
                        )
                    },
                ),
            )
            .route(
                "/v1/images/edits",
                post(
                    |State(st): State<MockApiState>, headers: HeaderMap, body: Bytes| async move {
                        let auth = headers
                            .get("authorization")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let ct = headers
                            .get("content-type")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        st.calls.lock().unwrap().push((
                            "edit".to_string(),
                            auth,
                            ct,
                            body.to_vec(),
                        ));
                        let b64 = BASE64_STANDARD.encode(ONE_PIXEL_PNG);
                        (
                            StatusCode::OK,
                            axum::Json(json!({
                                "data": [{ "b64_json": b64 }]
                            })),
                        )
                    },
                ),
            )
            .with_state(state.clone());

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://127.0.0.1:{}", addr.port()), state)
    }

    #[test]
    fn endpoint_builder_handles_all_url_variants() {
        let (ep, host) =
            build_images_endpoint("https://api.oioibot.com/v1", ImageCommand::Generate).unwrap();
        assert_eq!(ep, "https://api.oioibot.com/v1/images/generations");
        assert_eq!(host, "api.oioibot.com");

        let (ep, _) = build_images_endpoint(
            "https://api.oioibot.com/v1/responses",
            ImageCommand::Generate,
        )
        .unwrap();
        assert_eq!(ep, "https://api.oioibot.com/v1/images/generations");

        let (ep, _) = build_images_endpoint("https://api.oioibot.com", ImageCommand::Edit).unwrap();
        assert_eq!(ep, "https://api.oioibot.com/v1/images/edits");

        let (ep, host) =
            build_images_endpoint("http://127.0.0.1:15721/v1/", ImageCommand::Edit).unwrap();
        assert_eq!(ep, "http://127.0.0.1:15721/v1/images/edits");
        assert!(is_loopback_host(&host));
    }

    #[test]
    fn secret_sanitization_and_multipart_builder_work() {
        let sanitized = sanitize_secret_text("bad key sk-secret-123 here", "sk-secret-123");
        assert_eq!(sanitized, "bad key [REDACTED] here");
        assert_eq!(
            sanitize_secret_text("PROXY_MANAGED stayed", "PROXY_MANAGED"),
            "PROXY_MANAGED stayed"
        );

        let img1 = InputImage {
            filename: "a.png".into(),
            mime_type: "image/png",
            bytes: ONE_PIXEL_PNG.to_vec(),
        };
        let mask = InputImage {
            filename: "m.png".into(),
            mime_type: "image/png",
            bytes: ONE_PIXEL_PNG.to_vec(),
        };
        let mut opt = HashMap::new();
        opt.insert("size", "1024x1024".to_string());
        let (ct, body) =
            build_edit_multipart_body("chatgpt-image", "edit cat", &[img1], Some(&mask), &opt);
        assert!(ct.starts_with("multipart/form-data; boundary="));
        let lossy = String::from_utf8_lossy(&body);
        assert!(lossy.contains("name=\"image\"; filename=\"a.png\""));
        assert!(lossy.contains("name=\"mask\"; filename=\"m.png\""));
        assert!(lossy.contains("name=\"model\"\r\n\r\nchatgpt-image"));
    }

    #[test]
    #[serial]
    fn config_and_model_precedence_resolves_without_touching_real_home() {
        let _home = TestHome::new();
        let codex_dir = crate::codex_config::get_codex_config_dir();
        std::fs::create_dir_all(&codex_dir).unwrap();
        std::fs::write(
            codex_dir.join("config.toml"),
            r#"
model_provider = "custom"

[model_providers.custom]
name = "custom"
base_url = "http://127.0.0.1:15721/v1"
wire_api = "responses"
experimental_bearer_token = "PROXY_MANAGED"
"#,
        )
        .unwrap();
        std::fs::write(
            codex_dir.join(BUILTIN_SKILLS_CONFIG_FILENAME),
            r#"{"chatgpt-image":{"model":"gpt-image-1.5"}}"#,
        )
        .unwrap();

        let _env = crate::test_support::EnvVars::new()
            .remove("CODEX_HOME")
            .remove("OIOI_IMAGE_MODEL")
            .remove("OIOI_IMAGE_BASE_URL")
            .remove("OPENAI_BASE_URL")
            .remove("OPENAI_API_KEY");

        let conn =
            finalize_connection(resolve_connection(None).unwrap(), ImageCommand::Generate).unwrap();
        assert_eq!(
            conn.endpoint,
            "http://127.0.0.1:15721/v1/images/generations"
        );
        assert_eq!(conn.api_key, "PROXY_MANAGED");
        assert_eq!(conn.model, "gpt-image-1.5");
        assert!(conn.loopback);

        let override_conn = finalize_connection(
            resolve_connection(Some("dall-e-3")).unwrap(),
            ImageCommand::Generate,
        )
        .unwrap();
        assert_eq!(override_conn.model, "dall-e-3");
    }

    #[tokio::test]
    #[serial]
    async fn jsonrpc_stdio_serves_initialize_tools_list_and_image_calls() {
        let _home = TestHome::new();
        let codex_dir = crate::codex_config::get_codex_config_dir();
        std::fs::create_dir_all(&codex_dir).unwrap();
        let (origin, mock_state) = start_mock_image_api().await;

        std::fs::write(
            codex_dir.join("config.toml"),
            format!(
                "model_provider = \"custom\"\n\n[model_providers.custom]\nbase_url = \"{origin}/v1/responses\"\nwire_api = \"responses\"\n"
            ),
        )
        .unwrap();
        std::fs::write(
            codex_dir.join("auth.json"),
            r#"{"OPENAI_API_KEY":"sk-test-key-xyz"}"#,
        )
        .unwrap();
        std::fs::write(
            codex_dir.join(BUILTIN_SKILLS_CONFIG_FILENAME),
            r#"{"chatgpt-image":{"model":"gpt-image-1"}}"#,
        )
        .unwrap();

        let _env = crate::test_support::EnvVars::new()
            .set("CODEX_HOME", &codex_dir)
            .remove("OIOI_IMAGE_MODEL")
            .remove("OIOI_IMAGE_BASE_URL");

        let work_dir = tempfile::tempdir().unwrap();
        let gen_out = work_dir.path().join("cat.png");
        let edit_in = work_dir.path().join("in.png");
        let edit_out = work_dir.path().join("edited.png");
        std::fs::write(&edit_in, ONE_PIXEL_PNG).unwrap();

        // Feed both NDJSON line frames and a Content-Length framed request.
        let req1 = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26" }
        }))
        .unwrap();
        let notif = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }))
        .unwrap();
        let req2 = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        }))
        .unwrap();
        let req3 = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "generate_image",
                "arguments": {
                    "prompt": "画一只软萌橘猫",
                    "output_path": gen_out.display().to_string(),
                    "size": "1024x1024"
                }
            }
        }))
        .unwrap();
        let req4_body = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "edit_image",
                "arguments": {
                    "prompt": "换暖色背景",
                    "images": [edit_in.display().to_string()],
                    "output_path": edit_out.display().to_string()
                }
            }
        }))
        .unwrap();
        let req4_framed = format!("Content-Length: {}\r\n\r\n{}", req4_body.len(), req4_body);
        let input = format!("{req1}\n{notif}\n{req2}\n{req3}\n{req4_framed}");

        let mut output_buf = Vec::new();
        serve_stdio_streams(input.as_bytes(), &mut output_buf)
            .await
            .expect("serve_stdio_streams");

        assert!(gen_out.is_file());
        assert_eq!(std::fs::read(&gen_out).unwrap(), ONE_PIXEL_PNG);
        assert!(edit_out.is_file());
        assert_eq!(std::fs::read(&edit_out).unwrap(), ONE_PIXEL_PNG);

        let mut out_reader = BufReader::new(output_buf.as_slice());
        let (s1, m1) = read_jsonrpc_message(&mut out_reader)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(s1, FrameStyle::Line);
        assert_eq!(m1["id"], 1);
        assert_eq!(m1["result"]["serverInfo"]["name"], "oioi-chatgpt-image");

        let (s2, m2) = read_jsonrpc_message(&mut out_reader)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(s2, FrameStyle::Line);
        assert_eq!(m2["id"], 2);
        let tools = m2["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[0]["name"], "generate_image");
        assert_eq!(tools[1]["name"], "edit_image");

        let (_, m3) = read_jsonrpc_message(&mut out_reader)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(m3["id"], 3);
        assert_eq!(m3["result"]["isError"], false);
        assert!(m3["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("gpt-image-1"));

        let (s4, m4) = read_jsonrpc_message(&mut out_reader)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(s4, FrameStyle::ContentLength);
        assert_eq!(m4["id"], 4);
        assert_eq!(m4["result"]["isError"], false);

        let calls = mock_state.calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "generate");
        assert_eq!(calls[0].1, "Bearer sk-test-key-xyz");
        assert!(calls[0].2.contains("application/json"));
        let sent_json: Value = serde_json::from_slice(&calls[0].3).unwrap();
        assert_eq!(sent_json["model"], "gpt-image-1");
        assert_eq!(sent_json["size"], "1024x1024");

        assert_eq!(calls[1].0, "edit");
        assert!(calls[1].2.starts_with("multipart/form-data; boundary="));
        assert!(String::from_utf8_lossy(&calls[1].3).contains("name=\"image\""));
    }
}
