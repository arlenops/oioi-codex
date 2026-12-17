//! Codex 单会话无损克隆迁移（方案三）。
//!
//! 只读解析选定会话的 rollout（`.jsonl` 或 `.jsonl.zst`），按当前激活模式在内存中
//! 清洗跨端不可解密的状态（推理密文、加密片段、不兼容模型与别家条目 ID），生成一条
//! 全新 UUID 的会话文件并注册到 `session_index.jsonl` 与 `state_5.sqlite`（`INSERT` 新行，
//! `history_mode = 'legacy'`），原对话与 `thread_history_1.sqlite` 完全不碰。

use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::time::Duration;

use chrono::{Local, Utc};
use rusqlite::{params_from_iter, types::Value as SqlValue, Connection};
use serde::Serialize;
use serde_json::{json, Value};

use crate::codex_config::{codex_top_level_model, get_codex_config_dir, read_codex_config_text};
use crate::codex_history_migration::codex_live_history_bucket;
use crate::codex_rollout_file;
use crate::codex_state_db::{codex_state_db_is_lockable, codex_state_db_paths};
use crate::config::atomic_write;
use crate::database::Database;
use crate::proxy::providers::codex_compaction::{
    compaction_item_replay_text, is_compaction_item, user_message_item, OPAQUE_COMPACTION_NOTE,
};
use crate::services::provider::codex_direct::is_clearly_non_openai_codex_model;

use super::content::{validate_source, SourceLocation};
use super::providers::codex::{
    infer_session_id_from_filename, load_thread_titles_from_paths,
    title_candidate_from_user_message, CODEX_SESSION_INDEX_FILENAME,
};
use super::providers::utils::{extract_text, truncate_summary, TITLE_MAX_CHARS};

const ENCRYPTED_PART_PLACEHOLDER: &str = "[encrypted content omitted]";
const DEFAULT_MIGRATED_SUFFIX: &str = " (已迁移)";
const DEFAULT_FALLBACK_SANDBOX_POLICY: &str = r#"{"type":"disabled"}"#;
const DEFAULT_FALLBACK_APPROVAL_MODE: &str = "on-request";
const DEFAULT_FALLBACK_SOURCE: &str = "vscode";
const DEFAULT_FALLBACK_ORIGINATOR: &str = "Codex Desktop";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexLiveSessionContext {
    pub live_model_provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_model: Option<String>,
    pub unify_enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateCodexSessionResult {
    pub new_session_id: String,
    pub new_source_path: String,
    pub new_title: String,
    pub resume_command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_model_provider: Option<String>,
    pub target_model_provider: String,
    pub removed_reasoning_items: usize,
    pub replaced_encrypted_parts: usize,
    pub sanitized_compaction_items: usize,
    pub dropped_opaque_compactions: usize,
    pub state_db_registered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_db_warning: Option<String>,
}

pub fn get_codex_live_session_context() -> CodexLiveSessionContext {
    let config_text = read_codex_config_text().unwrap_or_default();
    let live_model_provider = codex_live_history_bucket().unwrap_or_else(|| "openai".to_string());
    let live_model = codex_top_level_model(&config_text);
    CodexLiveSessionContext {
        live_model_provider,
        live_model,
        unify_enabled: crate::settings::unify_codex_session_history(),
    }
}

pub fn resolve_target_provider(target_provider: Option<&str>) -> Result<String, String> {
    match target_provider.map(str::trim).filter(|s| !s.is_empty()) {
        Some("openai") => Ok("openai".to_string()),
        Some("custom") => Ok("custom".to_string()),
        Some(other) => Err(format!("Unsupported Codex target provider: {other}")),
        None => Ok(codex_live_history_bucket().unwrap_or_else(|| "openai".to_string())),
    }
}

pub fn migrate_codex_session_to_current_mode(
    source_path: &str,
    title_suffix: Option<&str>,
    target_provider: Option<&str>,
) -> Result<MigrateCodexSessionResult, String> {
    let validated = validate_source("codex", source_path)?;
    let canonical_source = match &validated.location {
        SourceLocation::Path { path, .. } if path.is_file() => path.clone(),
        _ => {
            return Err("Invalid Codex session source file".to_string());
        }
    };

    let codex_dir = get_codex_config_dir();
    let config_text = read_codex_config_text().unwrap_or_default();
    let target_provider = resolve_target_provider(target_provider)?;
    let target_model = codex_top_level_model(&config_text)
        .filter(|m| target_provider != "openai" || !is_clearly_non_openai_codex_model(m));

    migrate_codex_session_in_dir(
        &codex_dir,
        &config_text,
        &canonical_source,
        &target_provider,
        target_model.as_deref(),
        title_suffix,
    )
}

#[derive(Debug, Default)]
struct SanitizeStats {
    removed_reasoning_items: usize,
    replaced_encrypted_parts: usize,
    sanitized_compaction_items: usize,
    dropped_opaque_compactions: usize,
}

#[derive(Debug, Default)]
struct ExtractedRolloutMeta {
    source_session_id: Option<String>,
    source_model_provider: Option<String>,
    cwd: Option<String>,
    cli_version: Option<String>,
    originator: Option<String>,
    source: Option<String>,
    first_user_message: Option<String>,
    last_model: Option<String>,
}

struct SanitizedRollout {
    content: String,
    meta: ExtractedRolloutMeta,
    stats: SanitizeStats,
}

fn sanitize_codex_rollout(
    raw: &str,
    new_session_id: &str,
    target_provider: &str,
    target_model: Option<&str>,
    now_rfc3339: &str,
    fallback_session_id: Option<&str>,
) -> SanitizedRollout {
    let mut out = String::with_capacity(raw.len());
    let mut meta = ExtractedRolloutMeta::default();
    let mut stats = SanitizeStats::default();

    for segment in raw.split_inclusive('\n') {
        let (line, has_newline) = match segment.strip_suffix('\n') {
            Some(line) => (line, true),
            None => (segment, false),
        };
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.trim().is_empty() {
            continue;
        }

        let Ok(mut value) = serde_json::from_str::<Value>(line) else {
            out.push_str(line);
            if has_newline {
                out.push('\n');
            }
            continue;
        };

        let line_type = value
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();

        match line_type.as_str() {
            "session_meta" => {
                if let Some(payload) = value.get_mut("payload").and_then(Value::as_object_mut) {
                    if meta.source_session_id.is_none() {
                        meta.source_session_id = payload
                            .get("id")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(str::to_string);
                    }
                    if meta.source_model_provider.is_none() {
                        let current_provider = payload
                            .get("model_provider")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .unwrap_or("openai");
                        meta.source_model_provider = Some(current_provider.to_string());
                    }
                    if meta.cwd.is_none() {
                        meta.cwd = payload
                            .get("cwd")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                    }
                    if meta.cli_version.is_none() {
                        meta.cli_version = payload
                            .get("cli_version")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                    }
                    if meta.originator.is_none() {
                        meta.originator = payload
                            .get("originator")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                    }
                    if meta.source.is_none() {
                        meta.source = payload.get("source").and_then(|src| match src {
                            Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
                            other if !other.is_null() => Some(other.to_string()),
                            _ => None,
                        });
                    }
                    payload.insert("id".to_string(), Value::String(new_session_id.to_string()));
                    payload.insert(
                        "model_provider".to_string(),
                        Value::String(target_provider.to_string()),
                    );
                    payload.insert(
                        "timestamp".to_string(),
                        Value::String(now_rfc3339.to_string()),
                    );
                }
            }
            "turn_context" => {
                if let Some(payload) = value.get_mut("payload").and_then(Value::as_object_mut) {
                    if let Some(model) = payload
                        .get("model")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                    {
                        meta.last_model = Some(model.clone());
                        if target_provider == "openai" && is_clearly_non_openai_codex_model(&model)
                        {
                            match target_model {
                                Some(replacement) => {
                                    payload.insert(
                                        "model".to_string(),
                                        Value::String(replacement.to_string()),
                                    );
                                }
                                None => {
                                    payload.remove("model");
                                }
                            }
                        }
                    }
                }
            }
            "response_item" => {
                let Some(payload) = value.get_mut("payload").map(Value::take) else {
                    continue;
                };
                if meta.first_user_message.is_none()
                    && payload.get("type").and_then(Value::as_str) == Some("message")
                    && payload.get("role").and_then(Value::as_str) == Some("user")
                {
                    let text = payload.get("content").map(extract_text).unwrap_or_default();
                    if let Some(candidate) = title_candidate_from_user_message(&text) {
                        meta.first_user_message = Some(candidate);
                    }
                }
                let Some(clean_payload) = sanitize_response_item(payload, &mut stats) else {
                    continue;
                };
                if let Some(obj) = value.as_object_mut() {
                    obj.insert("payload".to_string(), clean_payload);
                }
            }
            "compacted" => {
                if let Some(payload) = value.get_mut("payload").and_then(Value::as_object_mut) {
                    payload.remove("compaction_response_id");
                    if let Some(Value::Array(history)) = payload.get_mut("replacement_history") {
                        let cleaned = std::mem::take(history)
                            .into_iter()
                            .filter_map(|item| sanitize_response_item(item, &mut stats))
                            .collect();
                        *history = cleaned;
                    }
                }
            }
            _ => {}
        }

        if let Ok(serialized) = serde_json::to_string(&value) {
            out.push_str(&serialized);
            out.push('\n');
        }
    }

    if meta.source_session_id.is_none() {
        meta.source_session_id = fallback_session_id.map(str::to_string);
    }

    SanitizedRollout {
        content: out,
        meta,
        stats,
    }
}

fn sanitize_response_item(mut item: Value, stats: &mut SanitizeStats) -> Option<Value> {
    let item_type = item
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();

    if item_type == "reasoning" {
        stats.removed_reasoning_items += 1;
        return None;
    }

    if is_compaction_item(&item) {
        stats.sanitized_compaction_items += 1;
        if let Some(text) =
            compaction_item_replay_text(&item).filter(|text| text != OPAQUE_COMPACTION_NOTE)
        {
            return Some(user_message_item(&text));
        }
        if item
            .get("encrypted_content")
            .and_then(Value::as_str)
            .is_some_and(|content| !content.is_empty())
        {
            stats.dropped_opaque_compactions += 1;
        }
        return None;
    }

    match item_type.as_str() {
        "function_call_output" | "custom_tool_call_output" => {
            replace_encrypted_parts_in_array(
                item.get_mut("output"),
                &mut stats.replaced_encrypted_parts,
            );
        }
        "agent_message" | "message" => {
            replace_encrypted_parts_in_array(
                item.get_mut("content"),
                &mut stats.replaced_encrypted_parts,
            );
        }
        _ => {}
    }

    if let Some(obj) = item.as_object_mut() {
        obj.remove("internal_chat_message_metadata_passthrough");
        if item_type != "item_reference" {
            // Keep `call_id` untouched so tool calls & outputs stay paired;
            // only remove `id` to prevent cross-provider format/resource mismatch errors.
            obj.remove("id");
        }
    }

    Some(item)
}

fn replace_encrypted_parts_in_array(target: Option<&mut Value>, count: &mut usize) {
    let Some(parts) = target.and_then(Value::as_array_mut) else {
        return;
    };
    for part in parts {
        if part.get("type").and_then(Value::as_str) == Some("encrypted_content") {
            *part = json!({
                "type": "input_text",
                "text": ENCRYPTED_PART_PLACEHOLDER,
            });
            *count += 1;
        }
    }
}

fn strip_migrated_suffix<'a>(title: &'a str, suffix: &str) -> &'a str {
    let mut current = title.trim();
    loop {
        let before = current;
        for candidate in [suffix, " (已迁移)", "(已迁移)", " (Migrated)", "(Migrated)"] {
            let candidate = candidate.trim();
            if !candidate.is_empty() && current.ends_with(candidate) {
                current = current[..current.len() - candidate.len()].trim_end();
            }
        }
        if current == before {
            break;
        }
    }
    current
}

fn build_migrated_title(
    existing_title: Option<&str>,
    first_user_message: Option<&str>,
    cwd: Option<&str>,
    new_session_id: &str,
    title_suffix: Option<&str>,
) -> String {
    let suffix = title_suffix
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(DEFAULT_MIGRATED_SUFFIX);

    let base_raw = existing_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_summary(s, TITLE_MAX_CHARS))
        .or_else(|| {
            first_user_message
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| truncate_summary(s, TITLE_MAX_CHARS))
        })
        .or_else(|| {
            cwd.and_then(|dir| Path::new(dir).file_name())
                .and_then(|name| name.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| new_session_id.chars().take(8).collect());

    let stripped = strip_migrated_suffix(&base_raw, suffix);
    let clean_base = if stripped.is_empty() {
        base_raw.trim()
    } else {
        stripped
    };

    format!("{clean_base}{suffix}")
}

fn append_session_index_entry(
    index_path: &Path,
    new_session_id: &str,
    new_title: &str,
    updated_at_rfc3339: &str,
) -> Result<(), String> {
    if let Some(parent) = index_path.parent() {
        fs::create_dir_all(parent).map_err(|e| {
            format!(
                "Failed to prepare Codex session index dir {}: {e}",
                parent.display()
            )
        })?;
    }

    let needs_leading_newline = match fs::read(index_path) {
        Ok(bytes) => !bytes.is_empty() && !bytes.ends_with(b"\n"),
        Err(_) => false,
    };

    let line = json!({
        "id": new_session_id,
        "thread_name": new_title,
        "updated_at": updated_at_rfc3339,
    });

    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(index_path)
        .map_err(|e| {
            format!(
                "Failed to open Codex session index {}: {e}",
                index_path.display()
            )
        })?;

    if needs_leading_newline {
        file.write_all(b"\n")
            .map_err(|e| format!("Failed to write Codex session index newline: {e}"))?;
    }
    let payload = format!("{line}\n");
    file.write_all(payload.as_bytes())
        .map_err(|e| format!("Failed to append Codex session index: {e}"))
}

#[derive(Debug)]
struct ThreadColumnInfo {
    name: String,
    notnull: bool,
    has_default: bool,
}

fn load_threads_columns(conn: &Connection) -> Result<Vec<ThreadColumnInfo>, String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(threads)")
        .map_err(|e| format!("Failed to inspect threads table: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            let name: String = row.get(1)?;
            let notnull: i64 = row.get(3)?;
            let dflt: Option<SqlValue> = row.get(4)?;
            let has_default = matches!(dflt, Some(v) if !matches!(v, SqlValue::Null));
            Ok(ThreadColumnInfo {
                name,
                notnull: notnull != 0,
                has_default,
            })
        })
        .map_err(|e| format!("Failed to query threads columns: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read threads column metadata: {e}"))
}

fn load_source_thread_row(
    conn: &Connection,
    columns: &[ThreadColumnInfo],
    source_session_id: &str,
) -> HashMap<String, SqlValue> {
    if columns.is_empty() || source_session_id.trim().is_empty() {
        return HashMap::new();
    }
    let col_list = columns
        .iter()
        .map(|col| format!("\"{}\"", col.name))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!("SELECT {col_list} FROM threads WHERE id = ?1 LIMIT 1");
    let Ok(mut stmt) = conn.prepare(&sql) else {
        return HashMap::new();
    };
    let row_result = stmt.query_row([source_session_id], |row| {
        let mut map = HashMap::with_capacity(columns.len());
        for (idx, col) in columns.iter().enumerate() {
            let value: SqlValue = row.get(idx)?;
            map.insert(col.name.clone(), value);
        }
        Ok(map)
    });
    row_result.unwrap_or_default()
}

fn sql_non_empty_text(map: &HashMap<String, SqlValue>, key: &str) -> Option<String> {
    match map.get(key) {
        Some(SqlValue::Text(text)) if !text.trim().is_empty() => Some(text.clone()),
        _ => None,
    }
}

fn sql_any_text(map: &HashMap<String, SqlValue>, key: &str) -> Option<String> {
    match map.get(key) {
        Some(SqlValue::Text(text)) => Some(text.clone()),
        _ => None,
    }
}

fn lookup_openai_creator_ids(
    conn: &Connection,
    has_user_col: bool,
    has_account_col: bool,
) -> (Option<SqlValue>, Option<SqlValue>) {
    if !has_account_col {
        return (None, None);
    }
    let sql = if has_user_col {
        "SELECT creator_user_id, creator_account_id FROM threads \
         WHERE model_provider = 'openai' AND creator_account_id IS NOT NULL \
         ORDER BY updated_at DESC LIMIT 1"
    } else {
        "SELECT NULL, creator_account_id FROM threads \
         WHERE model_provider = 'openai' AND creator_account_id IS NOT NULL \
         ORDER BY updated_at DESC LIMIT 1"
    };
    conn.query_row(sql, [], |row| {
        let user_id: SqlValue = row.get(0)?;
        let account_id: SqlValue = row.get(1)?;
        Ok((Some(user_id), Some(account_id)))
    })
    .unwrap_or((None, None))
}

#[allow(clippy::too_many_arguments)]
fn insert_migrated_thread_into_db(
    db_path: &Path,
    new_session_id: &str,
    new_rollout_path: &Path,
    new_title: &str,
    target_provider: &str,
    target_model: Option<&str>,
    now_secs: i64,
    now_ms: i64,
    meta: &ExtractedRolloutMeta,
) -> Result<(), String> {
    let conn = Connection::open(db_path)
        .map_err(|e| format!("Failed to open Codex state DB {}: {e}", db_path.display()))?;
    conn.busy_timeout(Duration::from_secs(3))
        .map_err(|e| format!("Failed to set Codex state DB busy timeout: {e}"))?;

    if !Database::table_exists(&conn, "threads")
        .map_err(|e| format!("Failed to check threads table: {e}"))?
    {
        return Ok(());
    }

    let columns = load_threads_columns(&conn)?;
    if columns.is_empty() {
        return Ok(());
    }

    let source_row = meta
        .source_session_id
        .as_deref()
        .map(|id| load_source_thread_row(&conn, &columns, id))
        .unwrap_or_default();

    let col_names: HashSet<&str> = columns.iter().map(|c| c.name.as_str()).collect();
    let has_user_col = col_names.contains("creator_user_id");
    let has_account_col = col_names.contains("creator_account_id");

    let (creator_user_val, creator_account_val) = if target_provider == "openai" {
        let src_user = source_row
            .get("creator_user_id")
            .filter(|v| !matches!(v, SqlValue::Null))
            .cloned();
        let src_account = source_row
            .get("creator_account_id")
            .filter(|v| !matches!(v, SqlValue::Null))
            .cloned();
        if src_account.is_some() {
            (
                src_user.unwrap_or(SqlValue::Null),
                src_account.unwrap_or(SqlValue::Null),
            )
        } else {
            let (fallback_user, fallback_account) =
                lookup_openai_creator_ids(&conn, has_user_col, has_account_col);
            (
                src_user.or(fallback_user).unwrap_or(SqlValue::Null),
                fallback_account.unwrap_or(SqlValue::Null),
            )
        }
    } else {
        (SqlValue::Null, SqlValue::Null)
    };

    let resolved_first_user_msg = sql_non_empty_text(&source_row, "first_user_message")
        .or_else(|| meta.first_user_message.clone())
        .unwrap_or_else(|| new_title.to_string());

    let resolved_preview = sql_non_empty_text(&source_row, "preview")
        .or_else(|| meta.first_user_message.clone())
        .unwrap_or_else(|| new_title.to_string());

    let resolved_model: SqlValue = {
        let candidate =
            sql_non_empty_text(&source_row, "model").or_else(|| meta.last_model.clone());
        match candidate {
            Some(model)
                if target_provider == "openai" && is_clearly_non_openai_codex_model(&model) =>
            {
                target_model
                    .map(|m| SqlValue::Text(m.to_string()))
                    .unwrap_or(SqlValue::Null)
            }
            Some(model) => SqlValue::Text(model),
            None => target_model
                .map(|m| SqlValue::Text(m.to_string()))
                .unwrap_or(SqlValue::Null),
        }
    };

    let new_rollout_str = new_rollout_path.to_string_lossy().into_owned();
    let mut insert_cols: Vec<String> = Vec::with_capacity(columns.len());
    let mut insert_vals: Vec<SqlValue> = Vec::with_capacity(columns.len());

    for col in &columns {
        let val: Option<SqlValue> = match col.name.as_str() {
            "id" => Some(SqlValue::Text(new_session_id.to_string())),
            "rollout_path" => Some(SqlValue::Text(new_rollout_str.clone())),
            "created_at" | "updated_at" | "recency_at" => Some(SqlValue::Integer(now_secs)),
            "created_at_ms" | "updated_at_ms" | "recency_at_ms" => Some(SqlValue::Integer(now_ms)),
            "model_provider" => Some(SqlValue::Text(target_provider.to_string())),
            "title" | "name" => Some(SqlValue::Text(new_title.to_string())),
            "archived" | "is_pinned" => Some(SqlValue::Integer(0)),
            "archived_at"
            | "attached_thread_parent_id"
            | "thread_section_id"
            | "section_position"
            | "section_entered_at_ms"
            | "project_id" => Some(SqlValue::Null),
            "history_mode" => Some(SqlValue::Text("legacy".to_string())),
            "source" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "source")
                    .or_else(|| meta.source.clone())
                    .unwrap_or_else(|| DEFAULT_FALLBACK_SOURCE.to_string()),
            )),
            "thread_source" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "thread_source")
                    .unwrap_or_else(|| "user".to_string()),
            )),
            "cwd" => Some(SqlValue::Text(
                sql_any_text(&source_row, "cwd")
                    .or_else(|| meta.cwd.clone())
                    .unwrap_or_default(),
            )),
            "sandbox_policy" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "sandbox_policy")
                    .unwrap_or_else(|| DEFAULT_FALLBACK_SANDBOX_POLICY.to_string()),
            )),
            "approval_mode" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "approval_mode")
                    .unwrap_or_else(|| DEFAULT_FALLBACK_APPROVAL_MODE.to_string()),
            )),
            "first_user_message" => Some(SqlValue::Text(resolved_first_user_msg.clone())),
            "preview" => Some(SqlValue::Text(resolved_preview.clone())),
            "cli_version" => Some(SqlValue::Text(
                sql_any_text(&source_row, "cli_version")
                    .or_else(|| meta.cli_version.clone())
                    .unwrap_or_default(),
            )),
            "originator" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "originator")
                    .or_else(|| meta.originator.clone())
                    .unwrap_or_else(|| DEFAULT_FALLBACK_ORIGINATOR.to_string()),
            )),
            "memory_mode" => Some(SqlValue::Text(
                sql_non_empty_text(&source_row, "memory_mode")
                    .unwrap_or_else(|| "enabled".to_string()),
            )),
            "tokens_used" | "has_user_event" => Some(
                source_row
                    .get(&col.name)
                    .filter(|v| !matches!(v, SqlValue::Null))
                    .cloned()
                    .unwrap_or(SqlValue::Integer(0)),
            ),
            "model" => Some(resolved_model.clone()),
            "creator_user_id" => Some(creator_user_val.clone()),
            "creator_account_id" => Some(creator_account_val.clone()),
            other => match source_row.get(other) {
                Some(v) if !matches!(v, SqlValue::Null) => Some(v.clone()),
                _ if !col.notnull => Some(SqlValue::Null),
                _ if col.has_default => None,
                _ => Some(SqlValue::Text(String::new())),
            },
        };

        if let Some(val) = val {
            insert_cols.push(format!("\"{}\"", col.name));
            insert_vals.push(val);
        }
    }

    let placeholders = std::iter::repeat_n("?", insert_vals.len())
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "INSERT INTO threads ({}) VALUES ({placeholders})",
        insert_cols.join(", ")
    );
    conn.execute(&sql, params_from_iter(insert_vals))
        .map_err(|e| {
            format!(
                "Failed to insert migrated thread into {}: {e}",
                db_path.display()
            )
        })?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn register_migrated_thread_in_state_dbs(
    codex_dir: &Path,
    config_text: &str,
    new_session_id: &str,
    new_rollout_path: &Path,
    new_title: &str,
    target_provider: &str,
    target_model: Option<&str>,
    now_secs: i64,
    now_ms: i64,
    meta: &ExtractedRolloutMeta,
) -> (bool, Option<String>) {
    let mut attempted = 0usize;
    let mut registered = 0usize;
    let mut warnings = Vec::new();

    for db_path in codex_state_db_paths(codex_dir, config_text) {
        if !db_path.exists() {
            continue;
        }
        if !codex_state_db_is_lockable(&db_path) {
            warnings.push(format!(
                "Skipped non-lockable state database {}",
                db_path.display()
            ));
            continue;
        }
        attempted += 1;
        match insert_migrated_thread_into_db(
            &db_path,
            new_session_id,
            new_rollout_path,
            new_title,
            target_provider,
            target_model,
            now_secs,
            now_ms,
            meta,
        ) {
            Ok(()) => registered += 1,
            Err(err) => {
                log::warn!("Failed to register migrated Codex thread in SQLite: {err}");
                warnings.push(err);
            }
        }
    }

    let ok = attempted > 0 && registered > 0 && warnings.is_empty();
    let warning = if warnings.is_empty() {
        None
    } else {
        Some(warnings.join("; "))
    };
    (ok, warning)
}

fn migrate_codex_session_in_dir(
    codex_dir: &Path,
    config_text: &str,
    source_file: &Path,
    target_provider: &str,
    target_model: Option<&str>,
    title_suffix: Option<&str>,
) -> Result<MigrateCodexSessionResult, String> {
    let raw = codex_rollout_file::read_to_string(source_file).map_err(|e| {
        format!(
            "Failed to read Codex session {}: {e}",
            source_file.display()
        )
    })?;

    let new_session_id = uuid::Uuid::new_v4().to_string();
    let now_utc = Utc::now();
    let now_local = Local::now();
    let now_rfc3339 = now_utc.to_rfc3339();
    let now_secs = now_utc.timestamp();
    let now_ms = now_utc.timestamp_millis();
    let fallback_session_id = infer_session_id_from_filename(source_file);

    let sanitized = sanitize_codex_rollout(
        &raw,
        &new_session_id,
        target_provider,
        target_model,
        &now_rfc3339,
        fallback_session_id.as_deref(),
    );

    let db_paths: Vec<_> = codex_state_db_paths(codex_dir, config_text)
        .into_iter()
        .filter(|path| codex_state_db_is_lockable(path))
        .collect();
    let index_path = codex_dir.join(CODEX_SESSION_INDEX_FILENAME);
    let existing_titles = load_thread_titles_from_paths(&index_path, &db_paths);
    let existing_title = sanitized
        .meta
        .source_session_id
        .as_deref()
        .and_then(|id| existing_titles.get(id))
        .map(String::as_str);

    let new_title = build_migrated_title(
        existing_title,
        sanitized.meta.first_user_message.as_deref(),
        sanitized.meta.cwd.as_deref(),
        &new_session_id,
        title_suffix,
    );

    let date_dir = codex_dir
        .join("sessions")
        .join(now_local.format("%Y").to_string())
        .join(now_local.format("%m").to_string())
        .join(now_local.format("%d").to_string());
    fs::create_dir_all(&date_dir).map_err(|e| {
        format!(
            "Failed to create Codex session directory {}: {e}",
            date_dir.display()
        )
    })?;

    let file_name = format!(
        "rollout-{}-{new_session_id}.jsonl",
        now_local.format("%Y-%m-%dT%H-%M-%S")
    );
    let new_rollout_path = date_dir.join(file_name);
    atomic_write(&new_rollout_path, sanitized.content.as_bytes()).map_err(|e| {
        format!(
            "Failed to write migrated Codex session {}: {e}",
            new_rollout_path.display()
        )
    })?;

    append_session_index_entry(&index_path, &new_session_id, &new_title, &now_rfc3339)?;

    let (state_db_registered, state_db_warning) = register_migrated_thread_in_state_dbs(
        codex_dir,
        config_text,
        &new_session_id,
        &new_rollout_path,
        &new_title,
        target_provider,
        target_model,
        now_secs,
        now_ms,
        &sanitized.meta,
    );

    Ok(MigrateCodexSessionResult {
        resume_command: format!("codex resume {new_session_id}"),
        new_session_id,
        new_source_path: new_rollout_path.to_string_lossy().into_owned(),
        new_title,
        source_model_provider: sanitized.meta.source_model_provider,
        target_model_provider: target_provider.to_string(),
        removed_reasoning_items: sanitized.stats.removed_reasoning_items,
        replaced_encrypted_parts: sanitized.stats.replaced_encrypted_parts,
        sanitized_compaction_items: sanitized.stats.sanitized_compaction_items,
        dropped_opaque_compactions: sanitized.stats.dropped_opaque_compactions,
        state_db_registered,
        state_db_warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codex_state_db::CODEX_STATE_DB_FILENAME;
    use crate::proxy::providers::codex_compaction::encode_compaction_summary;
    use std::path::PathBuf;
    use tempfile::tempdir;

    #[test]
    fn sanitize_codex_rollout_strips_opaque_state_keeps_call_id_and_events() {
        let own_summary = encode_compaction_summary("Previous milestone finished cleanly.");
        let raw = vec![
            json!({
                "timestamp": "2026-12-17T01:00:00Z",
                "type": "session_meta",
                "payload": {
                    "id": "orig-id-1",
                    "timestamp": "2026-12-17T01:00:00Z",
                    "cwd": "/tmp/work",
                    "originator": "Codex Desktop",
                    "cli_version": "0.178.0",
                    "source": "vscode",
                    "model_provider": "custom"
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:01Z",
                "type": "turn_context",
                "payload": {
                    "turn_id": "turn-1",
                    "model": "claude-sonnet-4"
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:02Z",
                "type": "response_item",
                "payload": {
                    "type": "reasoning",
                    "id": "rs_secret_1",
                    "summary": [{"type": "summary_text", "text": "thinking"}],
                    "encrypted_content": "gAAAA-secret-reasoning",
                    "internal_chat_message_metadata_passthrough": {"k": "v"}
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:03Z",
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "id": "msg_foreign_1",
                    "role": "user",
                    "internal_chat_message_metadata_passthrough": {"k": "v"},
                    "content": [
                        {"type": "input_text", "text": "Refactor this module"},
                        {"type": "encrypted_content", "encrypted_content": "gAAAA-inline-secret"}
                    ]
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:04Z",
                "type": "response_item",
                "payload": {
                    "type": "function_call",
                    "id": "fc_foreign_1",
                    "name": "exec_command",
                    "call_id": "call_keep_me",
                    "arguments": "{}"
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:05Z",
                "type": "response_item",
                "payload": {
                    "type": "function_call_output",
                    "id": "fco_foreign_1",
                    "call_id": "call_keep_me",
                    "output": [
                        {"type": "input_text", "text": "ok"},
                        {"type": "encrypted_content", "encrypted_content": "gAAAA-tool-secret"}
                    ]
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:06Z",
                "type": "response_item",
                "payload": {
                    "type": "compaction",
                    "id": "cmp_own",
                    "encrypted_content": own_summary
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:07Z",
                "type": "response_item",
                "payload": {
                    "type": "compaction",
                    "id": "cmp_opaque",
                    "encrypted_content": "gAAAA-unreadable-compaction"
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:08Z",
                "type": "compacted",
                "payload": {
                    "message": "",
                    "compaction_response_id": "resp_old_1",
                    "replacement_history": [
                        {"type": "reasoning", "id": "rs_in_rh", "encrypted_content": "gAAAA-rh"},
                        {"type": "message", "id": "msg_in_rh", "role": "assistant", "content": [{"type": "output_text", "text": "kept"}]},
                        {"type": "compaction", "id": "cmp_in_rh", "encrypted_content": "gAAAA-rh-compact"}
                    ]
                }
            }),
            json!({
                "timestamp": "2026-12-17T01:00:09Z",
                "type": "event_msg",
                "payload": {
                    "type": "user_message",
                    "message": "Refactor this module"
                }
            }),
        ]
        .into_iter()
        .map(|v| v.to_string())
        .collect::<Vec<_>>()
        .join("\n");

        let result = sanitize_codex_rollout(
            &raw,
            "new-uuid-1234",
            "openai",
            Some("gpt-5.4"),
            "2026-12-17T08:00:00Z",
            None,
        );

        assert_eq!(result.meta.source_session_id.as_deref(), Some("orig-id-1"));
        assert_eq!(result.meta.source_model_provider.as_deref(), Some("custom"));
        assert_eq!(
            result.meta.first_user_message.as_deref(),
            Some("Refactor this module")
        );
        assert_eq!(result.stats.removed_reasoning_items, 2);
        assert_eq!(result.stats.replaced_encrypted_parts, 2);
        assert_eq!(result.stats.sanitized_compaction_items, 3);
        assert_eq!(result.stats.dropped_opaque_compactions, 2);

        let lines: Vec<Value> = result
            .content
            .lines()
            .map(|l| serde_json::from_str(l).expect("valid json line"))
            .collect();

        // session_meta rewritten
        assert_eq!(lines[0]["payload"]["id"], "new-uuid-1234");
        assert_eq!(lines[0]["payload"]["model_provider"], "openai");
        assert_eq!(lines[0]["payload"]["timestamp"], "2026-12-17T08:00:00Z");

        // turn_context model sanitized for openai
        assert_eq!(lines[1]["payload"]["model"], "gpt-5.4");

        // top-level reasoning line dropped, opaque compaction line dropped
        assert!(!lines
            .iter()
            .any(|l| l["type"] == "response_item" && l["payload"]["type"] == "reasoning"));

        // message keeps text, replaces encrypted part, removes id & passthrough
        let user_msg = lines
            .iter()
            .find(|l| {
                l["type"] == "response_item"
                    && l["payload"]["role"] == "user"
                    && l["payload"]["content"][0]["text"] == "Refactor this module"
            })
            .expect("user message");
        assert!(user_msg["payload"].get("id").is_none());
        assert!(user_msg["payload"]
            .get("internal_chat_message_metadata_passthrough")
            .is_none());
        assert_eq!(user_msg["payload"]["content"][1]["type"], "input_text");
        assert_eq!(
            user_msg["payload"]["content"][1]["text"],
            ENCRYPTED_PART_PLACEHOLDER
        );

        // function_call & function_call_output strip `id` but retain `call_id`
        let fcall = lines
            .iter()
            .find(|l| l["type"] == "response_item" && l["payload"]["type"] == "function_call")
            .expect("function_call");
        assert!(fcall["payload"].get("id").is_none());
        assert_eq!(fcall["payload"]["call_id"], "call_keep_me");

        let foutput = lines
            .iter()
            .find(|l| {
                l["type"] == "response_item" && l["payload"]["type"] == "function_call_output"
            })
            .expect("function_call_output");
        assert!(foutput["payload"].get("id").is_none());
        assert_eq!(foutput["payload"]["call_id"], "call_keep_me");
        assert_eq!(
            foutput["payload"]["output"][1]["text"],
            ENCRYPTED_PART_PLACEHOLDER
        );

        // own compaction envelope restored to readable user message
        let restored = lines
            .iter()
            .find(|l| {
                l["type"] == "response_item"
                    && l["payload"]["content"][0]["text"]
                        .as_str()
                        .is_some_and(|s| s.contains("Previous milestone finished cleanly."))
            })
            .expect("restored compaction summary");
        assert_eq!(restored["payload"]["role"], "user");

        // compacted replacement_history cleaned recursively & compaction_response_id stripped
        let compacted = lines
            .iter()
            .find(|l| l["type"] == "compacted")
            .expect("compacted line");
        assert!(compacted["payload"].get("compaction_response_id").is_none());
        let rh = compacted["payload"]["replacement_history"]
            .as_array()
            .expect("replacement_history array");
        assert_eq!(rh.len(), 1);
        assert_eq!(rh[0]["type"], "message");
        assert!(rh[0].get("id").is_none());

        // event_msg preserved
        assert!(lines.iter().any(|l| l["type"] == "event_msg"));
    }

    #[test]
    fn migrate_codex_session_supports_zst_full_ddl_and_avoids_duplicate_suffix() {
        if crate::config::sqlite_unsupported_in_temp_dir() {
            return;
        }
        let temp = tempdir().expect("tempdir");
        let codex_dir = temp.path();
        let src_dir = codex_dir.join("sessions/2026/12/16");
        fs::create_dir_all(&src_dir).expect("mkdir");
        let src_id = "019cc369-bd7c-7891-b371-7b20b4fe0b18";
        let plain_path = src_dir.join(format!("rollout-2026-12-16T10-00-00-{src_id}.jsonl"));
        let raw_content = concat!(
            "{\"timestamp\":\"2026-12-16T10:00:00Z\",\"type\":\"session_meta\",\"payload\":{\"id\":\"019cc369-bd7c-7891-b371-7b20b4fe0b18\",\"timestamp\":\"2026-12-16T10:00:00Z\",\"cwd\":\"/tmp/repo\",\"model_provider\":\"custom\",\"source\":\"vscode\",\"cli_version\":\"0.178.0\"}}\n",
            "{\"timestamp\":\"2026-12-16T10:00:01Z\",\"type\":\"turn_context\",\"payload\":{\"model\":\"gemini-2.5-pro\"}}\n",
            "{\"timestamp\":\"2026-12-16T10:00:02Z\",\"type\":\"response_item\",\"payload\":{\"type\":\"reasoning\",\"id\":\"rs_1\",\"encrypted_content\":\"gAAAA\"}}\n",
            "{\"timestamp\":\"2026-12-16T10:00:03Z\",\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"id\":\"msg_1\",\"role\":\"user\",\"content\":[{\"type\":\"input_text\",\"text\":\"Implement feature X\"}]}}\n"
        );
        let zst_path = PathBuf::from(format!("{}.zst", plain_path.display()));
        let encoded = zstd::stream::encode_all(raw_content.as_bytes(), 3).expect("zstd encode");
        fs::write(&zst_path, &encoded).expect("write zst");

        // Full realistic state_5.sqlite schema matching Codex Desktop 0.178
        let db_path = codex_dir.join(CODEX_STATE_DB_FILENAME);
        let conn = Connection::open(&db_path).expect("open db");
        conn.execute_batch(
            "CREATE TABLE projects (id TEXT PRIMARY KEY);
             CREATE TABLE thread_sections (id TEXT PRIMARY KEY);
             CREATE TABLE threads (
                id TEXT PRIMARY KEY,
                rollout_path TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                source TEXT NOT NULL,
                model_provider TEXT NOT NULL,
                cwd TEXT NOT NULL,
                title TEXT NOT NULL,
                sandbox_policy TEXT NOT NULL,
                approval_mode TEXT NOT NULL,
                tokens_used INTEGER NOT NULL DEFAULT 0,
                has_user_event INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                archived_at INTEGER,
                git_sha TEXT,
                git_branch TEXT,
                git_origin_url TEXT,
                cli_version TEXT NOT NULL DEFAULT '',
                first_user_message TEXT NOT NULL DEFAULT '',
                agent_nickname TEXT,
                agent_role TEXT,
                memory_mode TEXT NOT NULL DEFAULT 'enabled',
                model TEXT,
                reasoning_effort TEXT,
                agent_path TEXT,
                created_at_ms INTEGER,
                updated_at_ms INTEGER,
                thread_source TEXT,
                preview TEXT NOT NULL DEFAULT '',
                recency_at INTEGER NOT NULL DEFAULT 0,
                recency_at_ms INTEGER NOT NULL DEFAULT 0,
                history_mode TEXT NOT NULL DEFAULT 'legacy',
                name TEXT,
                is_pinned INTEGER NOT NULL DEFAULT 0,
                thread_section_id TEXT REFERENCES thread_sections(id) ON DELETE SET NULL,
                section_position INTEGER,
                section_entered_at_ms INTEGER,
                project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                originator TEXT,
                daybreak_enabled BOOLEAN,
                creator_user_id TEXT,
                creator_account_id TEXT,
                attached_thread_parent_id TEXT
             );
             INSERT INTO projects (id) VALUES ('proj-1');
             INSERT INTO thread_sections (id) VALUES ('sec-1');
             INSERT INTO threads (
                id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
                sandbox_policy, approval_mode, first_user_message, model, history_mode,
                preview, thread_section_id, project_id, originator
             ) VALUES (
                '019cc369-bd7c-7891-b371-7b20b4fe0b18', '/old.jsonl.zst', 100, 200, 'vscode', 'custom',
                '/tmp/repo', 'Refactor helper (已迁移)', '{\"type\":\"disabled\"}', 'on-request',
                'Implement feature X', 'claude-sonnet-4', 'paginated',
                'Implement feature X', 'sec-1', 'proj-1', 'Codex Desktop'
             );
             INSERT INTO threads (
                id, rollout_path, created_at, updated_at, source, model_provider, cwd, title,
                sandbox_policy, approval_mode, creator_user_id, creator_account_id
             ) VALUES (
                'official-ref-1', '/official.jsonl', 150, 250, 'vscode', 'openai',
                '/tmp/repo', 'Existing Official', '{\"type\":\"disabled\"}', 'on-request',
                'user-123', 'acct-456'
             );",
        )
        .expect("create schema");
        drop(conn);

        let result = migrate_codex_session_in_dir(
            codex_dir,
            "",
            &zst_path,
            "openai",
            Some("gpt-5.4"),
            Some(" (已迁移)"),
        )
        .expect("migrate session");

        assert!(result.state_db_registered);
        assert_eq!(result.state_db_warning, None);
        assert_eq!(result.target_model_provider, "openai");
        assert_eq!(result.source_model_provider.as_deref(), Some("custom"));
        assert_eq!(result.new_title, "Refactor helper (已迁移)");
        assert_eq!(result.removed_reasoning_items, 1);

        // Source zst file untouched byte-for-byte
        assert_eq!(fs::read(&zst_path).expect("read src"), encoded);

        // session_index.jsonl appended
        let idx = fs::read_to_string(codex_dir.join(CODEX_SESSION_INDEX_FILENAME)).expect("idx");
        assert!(idx.contains(&result.new_session_id));

        // DB verification: original row untouched, new row has legacy history_mode, openai creator_account_id, safe null FKs
        let conn = Connection::open(&db_path).expect("reopen db");
        let orig_provider: String = conn
            .query_row(
                "SELECT model_provider FROM threads WHERE id = ?1",
                [src_id],
                |r| r.get(0),
            )
            .expect("orig row intact");
        assert_eq!(orig_provider, "custom");

        let (mp, hm, model, preview, acct, section_id): (
            String,
            String,
            Option<String>,
            String,
            Option<String>,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT model_provider, history_mode, model, preview, creator_account_id, thread_section_id \
                 FROM threads WHERE id = ?1",
                [&result.new_session_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .expect("new row inserted");
        assert_eq!(mp, "openai");
        assert_eq!(hm, "legacy");
        assert_eq!(model.as_deref(), Some("gpt-5.4"));
        assert!(!preview.is_empty());
        assert_eq!(acct.as_deref(), Some("acct-456"));
        assert_eq!(section_id, None);
    }

    #[test]
    fn migrate_to_custom_clears_creator_account_id_and_works_on_minimal_ddl() {
        if crate::config::sqlite_unsupported_in_temp_dir() {
            return;
        }
        let temp = tempdir().expect("tempdir");
        let codex_dir = temp.path();
        let src_dir = codex_dir.join("sessions");
        fs::create_dir_all(&src_dir).expect("mkdir");
        let src_path = src_dir.join("rollout-2026-12-16-orig.jsonl");
        fs::write(
            &src_path,
            concat!(
                "{\"timestamp\":\"2026-12-16T10:00:00Z\",\"type\":\"session_meta\",\"payload\":{\"id\":\"orig-2\",\"cwd\":\"/tmp/app\"}}\n",
                "{\"timestamp\":\"2026-12-16T10:00:01Z\",\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":\"Hello mirror\"}}\n"
            ),
        )
        .expect("write");

        let db_path = codex_dir.join(CODEX_STATE_DB_FILENAME);
        let conn = Connection::open(&db_path).expect("open db");
        conn.execute(
            "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, source TEXT NOT NULL, model_provider TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, sandbox_policy TEXT NOT NULL, approval_mode TEXT NOT NULL, creator_account_id TEXT)",
            [],
        )
        .expect("create minimal table");
        conn.execute(
            "INSERT INTO threads (id, rollout_path, created_at, updated_at, source, model_provider, cwd, title, sandbox_policy, approval_mode, creator_account_id) VALUES (?1, ?2, 1, 2, 'vscode', 'openai', '/tmp/app', 'Hello mirror', '{}', 'never', 'acct-old')",
            ["orig-2", &src_path.to_string_lossy().into_owned()],
        )
        .expect("insert orig");
        drop(conn);

        let result = migrate_codex_session_in_dir(
            codex_dir,
            "model_provider = \"custom\"\n",
            &src_path,
            "custom",
            Some("claude-sonnet-4"),
            None,
        )
        .expect("migrate to custom");

        assert!(result.state_db_registered);
        assert_eq!(result.target_model_provider, "custom");
        assert_eq!(result.source_model_provider.as_deref(), Some("openai"));

        let conn = Connection::open(&db_path).expect("reopen");
        let (mp, acct): (String, Option<String>) = conn
            .query_row(
                "SELECT model_provider, creator_account_id FROM threads WHERE id = ?1",
                [&result.new_session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("query new");
        assert_eq!(mp, "custom");
        assert_eq!(acct, None);
    }

    #[test]
    fn resolve_target_provider_accepts_known_buckets_and_rejects_unknown() {
        assert_eq!(
            resolve_target_provider(Some("openai")).unwrap(),
            "openai".to_string()
        );
        assert_eq!(
            resolve_target_provider(Some(" custom ")).unwrap(),
            "custom".to_string()
        );
        assert!(resolve_target_provider(Some("unknown")).is_err());
    }
}
