//! 客户端内置 Skill（随桌面端发布，支持离线一键安装与版本更新对比）。

use super::*;
use sha2::{Digest, Sha256};

pub struct BuiltinSkillFile {
    pub relative_path: &'static str,
    pub content: &'static [u8],
}

pub struct BuiltinSkillSpec {
    pub id: &'static str,
    pub directory: &'static str,
    pub version: &'static str,
    pub model: &'static str,
    pub files: &'static [BuiltinSkillFile],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinSkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub directory: String,
    pub version: String,
    pub model: String,
    pub default_model: String,
    pub content_hash: String,
    pub installed: bool,
    pub installed_id: Option<String>,
    pub enabled_in_codex: bool,
    pub update_available: bool,
}

const CHATGPT_IMAGE_FILES: &[BuiltinSkillFile] = &[
    BuiltinSkillFile {
        relative_path: "SKILL.md",
        content: include_bytes!("../../../builtin-skills/chatgpt-image/SKILL.md"),
    },
    BuiltinSkillFile {
        relative_path: "scripts/chatgpt_image.mjs",
        content: include_bytes!("../../../builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs"),
    },
];

const BUILTIN_SKILLS: &[BuiltinSkillSpec] = &[BuiltinSkillSpec {
    id: "builtin:chatgpt-image",
    directory: "chatgpt-image",
    version: "1.1.0",
    model: "chatgpt-image",
    files: CHATGPT_IMAGE_FILES,
}];

const BUILTIN_SKILL_MODEL_SETTING_PREFIX: &str = "builtin_skill_model:";
const BUILTIN_SKILLS_CONFIG_FILENAME: &str = "oioi-builtin-skills.json";

fn builtin_skill_model_setting_key(id: &str) -> String {
    format!("{BUILTIN_SKILL_MODEL_SETTING_PREFIX}{id}")
}

fn resolve_configured_model(db: &Arc<Database>, spec: &BuiltinSkillSpec) -> String {
    match db.get_setting(&builtin_skill_model_setting_key(spec.id)) {
        Ok(Some(value)) if !value.trim().is_empty() => value.trim().to_string(),
        _ => spec.model.to_string(),
    }
}

fn sync_builtin_skills_config_file(db: &Arc<Database>) -> Result<()> {
    let path = crate::codex_config::get_codex_config_dir().join(BUILTIN_SKILLS_CONFIG_FILENAME);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let mut root = match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str::<serde_json::Value>(&raw)
            .ok()
            .and_then(|value| value.as_object().cloned())
            .unwrap_or_default(),
        Err(_) => serde_json::Map::new(),
    };

    for spec in BUILTIN_SKILLS {
        let model = resolve_configured_model(db, spec);
        root.insert(
            spec.directory.to_string(),
            serde_json::json!({ "model": model }),
        );
    }

    let mut serialized = serde_json::to_string_pretty(&serde_json::Value::Object(root))?;
    serialized.push('\n');
    crate::config::atomic_write(&path, serialized.as_bytes())
        .map_err(|err| anyhow!("写入内置 Skill 配置文件失败: {err}"))?;
    Ok(())
}

fn build_builtin_info(
    spec: &BuiltinSkillSpec,
    installed: &indexmap::IndexMap<String, InstalledSkill>,
    db: &Arc<Database>,
) -> BuiltinSkillInfo {
    let (name, description) = parse_builtin_metadata(spec);
    let content_hash = compute_builtin_hash(spec.files);
    let existing = installed.get(spec.id).or_else(|| {
        installed
            .values()
            .find(|skill| skill.directory.eq_ignore_ascii_case(spec.directory))
    });

    BuiltinSkillInfo {
        id: spec.id.to_string(),
        name,
        description,
        directory: spec.directory.to_string(),
        version: spec.version.to_string(),
        model: resolve_configured_model(db, spec),
        default_model: spec.model.to_string(),
        installed: existing.is_some(),
        installed_id: existing.map(|skill| skill.id.clone()),
        enabled_in_codex: existing.is_some_and(|skill| skill.apps.is_enabled_for(&AppType::Codex)),
        update_available: existing
            .is_some_and(|skill| skill.content_hash.as_deref() != Some(content_hash.as_str())),
        content_hash,
    }
}

fn normalize_relative_path(raw: &str) -> String {
    raw.trim_start_matches("./")
        .trim_start_matches('/')
        .replace('\\', "/")
}

/// 按与 [`SkillService::compute_dir_hash`] 完全一致的规则计算内置文件树的 SHA-256 哈希。
fn compute_builtin_hash(files: &[BuiltinSkillFile]) -> String {
    let mut normalized: Vec<(String, &[u8])> = files
        .iter()
        .map(|file| (normalize_relative_path(file.relative_path), file.content))
        .collect();
    normalized.sort_by(|a, b| a.0.cmp(&b.0));

    let mut hasher = Sha256::new();
    for (rel_path, content) in normalized {
        hasher.update(rel_path.as_bytes());
        hasher.update(b"\0");
        hasher.update(content);
        hasher.update(b"\0");
    }
    format!("{:x}", hasher.finalize())
}

fn parse_builtin_metadata(spec: &BuiltinSkillSpec) -> (String, String) {
    let skill_md = spec
        .files
        .iter()
        .find(|file| normalize_relative_path(file.relative_path) == "SKILL.md")
        .and_then(|file| std::str::from_utf8(file.content).ok());
    let Some(content) = skill_md else {
        return (spec.directory.to_string(), String::new());
    };
    let meta = SkillService::parse_skill_metadata_str(content);
    (
        meta.name.unwrap_or_else(|| spec.directory.to_string()),
        meta.description.unwrap_or_default(),
    )
}

fn materialize_builtin_files(spec: &BuiltinSkillSpec, target_dir: &Path) -> Result<()> {
    for file in spec.files {
        let rel_norm = normalize_relative_path(file.relative_path);
        let rel = Path::new(&rel_norm);
        if rel_norm.is_empty()
            || rel.is_absolute()
            || rel.components().any(|component| {
                matches!(
                    component,
                    Component::ParentDir | Component::RootDir | Component::Prefix(_)
                )
            })
        {
            return Err(anyhow!("非法内置技能文件路径: {}", file.relative_path));
        }

        let out_path = target_dir.join(rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&out_path, file.content)
            .with_context(|| format!("写入内置 Skill 文件失败: {}", out_path.display()))?;
    }
    Ok(())
}

impl SkillService {
    /// 列出所有客户端内置 Skills 及当前安装/更新状态。
    pub fn list_builtin(db: &Arc<Database>) -> Result<Vec<BuiltinSkillInfo>> {
        let _state_guard = skill_state_read_guard();
        let installed = db.get_all_installed_skills()?;

        let items = BUILTIN_SKILLS
            .iter()
            .map(|spec| build_builtin_info(spec, &installed, db))
            .collect();

        Ok(items)
    }

    /// 设置指定内置 Skill 使用的默认模型，并立即同步写入 `$CODEX_HOME/oioi-builtin-skills.json`。
    pub fn set_builtin_model(
        db: &Arc<Database>,
        id: &str,
        model: &str,
    ) -> Result<BuiltinSkillInfo> {
        let spec = BUILTIN_SKILLS
            .iter()
            .find(|spec| spec.id == id)
            .ok_or_else(|| anyhow!("未找到内置 Skill: {id}"))?;

        let trimmed = model.trim();
        if trimmed
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
        {
            return Err(anyhow!("模型 ID 不能包含空白或控制字符"));
        }
        if trimmed.len() > 128 {
            return Err(anyhow!("模型 ID 过长，请检查输入内容"));
        }

        let _state_guard = skill_state_write_guard();
        let persisted = if trimmed.is_empty() || trimmed == spec.model {
            ""
        } else {
            trimmed
        };
        db.set_setting(&builtin_skill_model_setting_key(spec.id), persisted)?;
        sync_builtin_skills_config_file(db)?;

        let installed = db.get_all_installed_skills()?;
        Ok(build_builtin_info(spec, &installed, db))
    }

    /// 安装或更新指定的客户端内置 Skill，并启用到 `current_app`（如 Codex）。
    pub fn install_builtin(
        db: &Arc<Database>,
        id: &str,
        current_app: &AppType,
    ) -> Result<InstalledSkill> {
        let ssot_dir = Self::get_ssot_dir()?;
        Self::install_builtin_in(&ssot_dir, db, id, current_app)
    }

    pub(super) fn install_builtin_in(
        ssot_dir: &Path,
        db: &Arc<Database>,
        id: &str,
        current_app: &AppType,
    ) -> Result<InstalledSkill> {
        let spec = BUILTIN_SKILLS
            .iter()
            .find(|spec| spec.id == id)
            .ok_or_else(|| anyhow!("未找到内置 Skill: {id}"))?;
        let directory = Self::require_valid_directory(spec.directory)?;

        let _state_guard = skill_state_write_guard();
        fs::create_dir_all(ssot_dir)?;

        let staging = tempfile::Builder::new()
            .prefix(".builtin-skill-")
            .tempdir_in(ssot_dir)?;
        let staged_skill_dir = staging.path().join("skill");
        fs::create_dir_all(&staged_skill_dir)?;
        materialize_builtin_files(spec, &staged_skill_dir)?;

        Self::preflight_install_destination(&staged_skill_dir, &directory, current_app)?;

        let existing_skills = db.get_all_installed_skills()?;
        let existing = existing_skills
            .get(spec.id)
            .or_else(|| {
                existing_skills
                    .values()
                    .find(|skill| skill.directory.eq_ignore_ascii_case(&directory))
            })
            .cloned();

        let dest = ssot_dir.join(&directory);
        let (name, raw_description) = parse_builtin_metadata(spec);
        let description = (!raw_description.is_empty()).then_some(raw_description);
        let fallback_hash = compute_builtin_hash(spec.files);

        if let Some(prev) = existing {
            let mut apps = prev.apps.clone();
            apps.set_enabled_for(current_app, true);

            for app in apps.enabled_apps() {
                if &app != current_app && Self::is_sync_managed_app(&app) {
                    Self::preflight_install_destination(&staged_skill_dir, &directory, &app)?;
                }
            }

            Self::replace_dir_staged(&staged_skill_dir, &dest)?;
            Self::sync_to_app_dir(&directory, current_app)?;
            for app in apps.enabled_apps() {
                if &app != current_app && Self::is_sync_managed_app(&app) {
                    if let Err(err) = Self::sync_to_app_dir(&directory, &app) {
                        log::warn!("同步内置 Skill {directory} 到 {app:?} 失败: {err}");
                    }
                }
            }

            let content_hash = Self::compute_dir_hash(&dest).ok().or(Some(fallback_hash));
            let installed_skill = InstalledSkill {
                id: spec.id.to_string(),
                name,
                description,
                directory: directory.clone(),
                repo_host: None,
                repo_owner: None,
                repo_name: None,
                repo_branch: None,
                readme_url: None,
                apps,
                installed_at: prev.installed_at,
                content_hash,
                updated_at: chrono::Utc::now().timestamp(),
            };

            db.save_skill(&installed_skill)?;
            if prev.id != spec.id {
                db.delete_skill(&prev.id)?;
            }
            sync_builtin_skills_config_file(db)?;

            log::info!(
                "内置 Skill {} 已更新/启用到 {:?}",
                installed_skill.name,
                current_app
            );
            return Ok(installed_skill);
        }

        Self::replace_dir_staged(&staged_skill_dir, &dest)?;
        let content_hash = Self::compute_dir_hash(&dest).ok().or(Some(fallback_hash));
        let installed_skill = InstalledSkill {
            id: spec.id.to_string(),
            name,
            description,
            directory,
            repo_host: None,
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: SkillApps::only(current_app),
            installed_at: chrono::Utc::now().timestamp(),
            content_hash,
            updated_at: 0,
        };

        Self::persist_and_sync_new_skill(db, &installed_skill, current_app)?;
        sync_builtin_skills_config_file(db)?;
        log::info!(
            "内置 Skill {} 安装成功，已启用 {:?}",
            installed_skill.name,
            current_app
        );
        Ok(installed_skill)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TestHome;
    use serial_test::serial;

    #[test]
    fn embedded_chatgpt_image_metadata_and_hash_parity() {
        let spec = &BUILTIN_SKILLS[0];
        let (name, description) = parse_builtin_metadata(spec);
        assert_eq!(name, "chatgpt-image");
        assert!(!description.is_empty());

        let temp = tempfile::tempdir().expect("tempdir");
        materialize_builtin_files(spec, temp.path()).expect("materialize builtin files");
        let dir_hash = SkillService::compute_dir_hash(temp.path()).expect("compute dir hash");
        assert_eq!(compute_builtin_hash(spec.files), dir_hash);
    }

    #[test]
    #[serial]
    fn install_builtin_creates_ssot_and_syncs_codex_idempotently() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let initial = SkillService::list_builtin(&db).expect("list builtin before install");
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].id, "builtin:chatgpt-image");
        assert!(!initial[0].installed);
        assert!(!initial[0].enabled_in_codex);
        assert!(!initial[0].update_available);

        let installed =
            SkillService::install_builtin(&db, "builtin:chatgpt-image", &AppType::Codex)
                .expect("install builtin chatgpt-image");
        assert_eq!(installed.id, "builtin:chatgpt-image");
        assert_eq!(installed.directory, "chatgpt-image");
        assert!(installed.apps.codex);

        let ssot_skill_md = SkillService::get_ssot_dir()
            .unwrap()
            .join("chatgpt-image")
            .join("SKILL.md");
        assert!(ssot_skill_md.is_file());
        let codex_script = SkillService::get_app_skills_dir(&AppType::Codex)
            .unwrap()
            .join("chatgpt-image")
            .join("scripts")
            .join("chatgpt_image.mjs");
        assert!(codex_script.is_file());

        let after = SkillService::list_builtin(&db).expect("list builtin after install");
        assert!(after[0].installed);
        assert!(after[0].enabled_in_codex);
        assert!(!after[0].update_available);
        assert_eq!(
            after[0].installed_id.as_deref(),
            Some("builtin:chatgpt-image")
        );
    }

    #[test]
    #[serial]
    fn list_and_install_builtin_detects_updates_and_upgrades_local_entry() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let legacy_local = InstalledSkill {
            id: "local:chatgpt-image".to_string(),
            name: "chatgpt-image".to_string(),
            description: Some("old local copy".to_string()),
            directory: "chatgpt-image".to_string(),
            repo_host: None,
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: SkillApps::only(&AppType::Claude),
            installed_at: 100,
            content_hash: Some("outdated-hash".to_string()),
            updated_at: 0,
        };
        db.save_skill(&legacy_local).expect("save legacy skill");

        let before = SkillService::list_builtin(&db).expect("list builtin with legacy row");
        assert!(before[0].installed);
        assert!(!before[0].enabled_in_codex);
        assert!(before[0].update_available);
        assert_eq!(
            before[0].installed_id.as_deref(),
            Some("local:chatgpt-image")
        );

        let upgraded = SkillService::install_builtin(&db, "builtin:chatgpt-image", &AppType::Codex)
            .expect("upgrade builtin from legacy");
        assert_eq!(upgraded.id, "builtin:chatgpt-image");
        assert_eq!(upgraded.installed_at, 100);
        assert!(upgraded.apps.claude);
        assert!(upgraded.apps.codex);

        let all = db.get_all_installed_skills().expect("list db rows");
        assert_eq!(all.len(), 1);
        assert!(all.contains_key("builtin:chatgpt-image"));
        assert!(!all.contains_key("local:chatgpt-image"));

        let after = SkillService::list_builtin(&db).expect("list builtin after upgrade");
        assert!(after[0].installed);
        assert!(after[0].enabled_in_codex);
        assert!(!after[0].update_available);
    }

    #[test]
    #[serial]
    fn set_builtin_model_persists_and_writes_codex_config_without_changing_skill_hash() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let installed =
            SkillService::install_builtin(&db, "builtin:chatgpt-image", &AppType::Codex)
                .expect("install builtin chatgpt-image");
        let original_hash = installed.content_hash.clone();

        let updated =
            SkillService::set_builtin_model(&db, "builtin:chatgpt-image", "gpt-image-1.5")
                .expect("set custom builtin model");
        assert_eq!(updated.model, "gpt-image-1.5");
        assert_eq!(updated.default_model, "chatgpt-image");
        assert!(updated.installed);
        assert!(updated.enabled_in_codex);
        assert!(!updated.update_available);

        let ssot_dir = SkillService::get_ssot_dir().unwrap().join("chatgpt-image");
        assert_eq!(
            SkillService::compute_dir_hash(&ssot_dir).ok(),
            original_hash
        );

        let config_path =
            crate::codex_config::get_codex_config_dir().join(BUILTIN_SKILLS_CONFIG_FILENAME);
        let written: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).expect("read config file"))
                .expect("parse config file");
        assert_eq!(written["chatgpt-image"]["model"], "gpt-image-1.5");

        let reset = SkillService::set_builtin_model(&db, "builtin:chatgpt-image", "")
            .expect("reset builtin model to default");
        assert_eq!(reset.model, "chatgpt-image");
        let rewritten: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).expect("re-read config file"))
                .expect("parse reset config file");
        assert_eq!(rewritten["chatgpt-image"]["model"], "chatgpt-image");

        assert!(
            SkillService::set_builtin_model(&db, "builtin:chatgpt-image", "gpt image 1").is_err(),
            "whitespace inside model id must be rejected"
        );
    }
}
