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
    pub auto_install: bool,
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
    #[serde(default)]
    pub mcp_enabled_in_codex: bool,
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
    version: "1.2.1",
    model: "chatgpt-image",
    auto_install: true,
    files: CHATGPT_IMAGE_FILES,
}];

const BUILTIN_SKILL_MODEL_SETTING_PREFIX: &str = "builtin_skill_model:";
const BUILTIN_SKILL_AUTO_INSTALLED_PREFIX: &str = "builtin_skill_auto_installed:";
const BUILTIN_SKILLS_CONFIG_FILENAME: &str = "oioi-builtin-skills.json";

fn builtin_skill_model_setting_key(id: &str) -> String {
    format!("{BUILTIN_SKILL_MODEL_SETTING_PREFIX}{id}")
}

fn builtin_skill_auto_installed_setting_key(id: &str) -> String {
    format!("{BUILTIN_SKILL_AUTO_INSTALLED_PREFIX}{id}")
}

fn is_builtin_auto_install_done(db: &Arc<Database>, id: &str) -> Result<bool> {
    match db.get_setting(&builtin_skill_auto_installed_setting_key(id))? {
        Some(value) => Ok(matches!(value.trim(), "1" | "true")),
        None => Ok(false),
    }
}

fn mark_builtin_auto_install_done(db: &Arc<Database>, id: &str) -> Result<()> {
    db.set_setting(&builtin_skill_auto_installed_setting_key(id), "true")?;
    Ok(())
}

pub(crate) fn is_builtin_image_skill_disabled_by_user(db: &Arc<Database>) -> Result<bool> {
    const BUILTIN_IMAGE_ID: &str = "builtin:chatgpt-image";
    if !is_builtin_auto_install_done(db, BUILTIN_IMAGE_ID)? {
        return Ok(false);
    }
    let installed = db.get_all_installed_skills()?;
    let enabled = installed
        .get(BUILTIN_IMAGE_ID)
        .is_some_and(|skill| skill.apps.is_enabled_for(&AppType::Codex));
    Ok(!enabled)
}

fn has_external_codex_skill_conflict(ssot_dir: &Path, directory: &str) -> bool {
    let Ok(codex_dir) = SkillService::get_app_skills_dir(&AppType::Codex) else {
        return false;
    };
    let dest = codex_dir.join(directory);
    if !dest.exists() && !SkillService::is_symlink(&dest) {
        return false;
    }
    !SkillService::is_symlink_to_ssot(&dest, ssot_dir)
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
        let setting_key = builtin_skill_model_setting_key(spec.id);
        if db
            .get_setting(&setting_key)?
            .is_some_and(|v| !v.trim().is_empty())
        {
            db.set_setting(&setting_key, "")?;
        }
        root.insert(
            spec.directory.to_string(),
            serde_json::json!({ "model": spec.model }),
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
    _db: &Arc<Database>,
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
        model: spec.model.to_string(),
        default_model: spec.model.to_string(),
        installed: existing.is_some(),
        installed_id: existing.map(|skill| skill.id.clone()),
        enabled_in_codex: existing.is_some_and(|skill| skill.apps.is_enabled_for(&AppType::Codex)),
        mcp_enabled_in_codex: false,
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

    /// 安装或更新指定的客户端内置 Skill，并启用到 `current_app`（如 Codex）。
    pub fn install_builtin(
        db: &Arc<Database>,
        id: &str,
        current_app: &AppType,
    ) -> Result<InstalledSkill> {
        let ssot_dir = Self::get_ssot_dir()?;
        Self::install_builtin_in(&ssot_dir, db, id, current_app)
    }

    /// 启动时自动安装并同步开启 `auto_install` 的内置 Skill（不覆盖用户自定义同名目录，也不重新装回已卸载项）。
    pub fn ensure_builtin_skills_on_startup(db: &Arc<Database>) -> Result<usize> {
        let ssot_dir = Self::get_ssot_dir()?;
        Self::ensure_builtin_skills_on_startup_in(&ssot_dir, db)
    }

    pub(crate) fn is_builtin_image_skill_disabled_by_user(db: &Arc<Database>) -> Result<bool> {
        self::is_builtin_image_skill_disabled_by_user(db)
    }

    pub(super) fn ensure_builtin_skills_on_startup_in(
        ssot_dir: &Path,
        db: &Arc<Database>,
    ) -> Result<usize> {
        let mut changed = 0usize;

        for spec in BUILTIN_SKILLS.iter().filter(|spec| spec.auto_install) {
            let _state_guard = skill_state_write_guard();
            let installed = db.get_all_installed_skills()?;
            let existing = installed.get(spec.id).or_else(|| {
                installed
                    .values()
                    .find(|skill| skill.directory.eq_ignore_ascii_case(spec.directory))
            });

            if let Some(prev) = existing {
                if !is_builtin_auto_install_done(db, spec.id)? {
                    mark_builtin_auto_install_done(db, spec.id)?;
                }

                if prev.id == spec.id {
                    let expected_hash = compute_builtin_hash(spec.files);
                    let ssot_skill_md = ssot_dir.join(spec.directory).join("SKILL.md");
                    let needs_refresh = prev.content_hash.as_deref()
                        != Some(expected_hash.as_str())
                        || !ssot_skill_md.is_file();
                    if needs_refresh {
                        Self::install_or_upgrade_builtin_unlocked(
                            ssot_dir,
                            db,
                            spec,
                            &AppType::Codex,
                            false,
                        )?;
                        changed += 1;
                    } else {
                        let config_path = crate::codex_config::get_codex_config_dir()
                            .join(BUILTIN_SKILLS_CONFIG_FILENAME);
                        let config_needs_repair = fs::read_to_string(&config_path)
                            .ok()
                            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                            .and_then(|json| {
                                json.get(spec.directory)
                                    .and_then(|v| v.get("model"))
                                    .and_then(|v| v.as_str())
                                    .map(|m| m.trim() != spec.model)
                            })
                            .unwrap_or(true);
                        let db_has_legacy_override = db
                            .get_setting(&builtin_skill_model_setting_key(spec.id))?
                            .is_some_and(|v| !v.trim().is_empty());
                        if config_needs_repair || db_has_legacy_override {
                            sync_builtin_skills_config_file(db)?;
                        }
                    }
                }
                continue;
            }

            if is_builtin_auto_install_done(db, spec.id)? {
                continue;
            }

            if has_external_codex_skill_conflict(ssot_dir, spec.directory) {
                log::warn!(
                    "检测到未受托管的 Codex Skill 目录 {}，跳过内置 {} 自动安装以避免覆盖用户配置",
                    spec.directory,
                    spec.id
                );
                mark_builtin_auto_install_done(db, spec.id)?;
                continue;
            }

            Self::install_or_upgrade_builtin_unlocked(ssot_dir, db, spec, &AppType::Codex, true)?;
            changed += 1;
        }

        Ok(changed)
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

        let _state_guard = skill_state_write_guard();
        Self::install_or_upgrade_builtin_unlocked(ssot_dir, db, spec, current_app, true)
    }

    fn install_or_upgrade_builtin_unlocked(
        ssot_dir: &Path,
        db: &Arc<Database>,
        spec: &BuiltinSkillSpec,
        current_app: &AppType,
        force_enable_app: bool,
    ) -> Result<InstalledSkill> {
        let directory = Self::require_valid_directory(spec.directory)?;
        fs::create_dir_all(ssot_dir)?;

        let staging = tempfile::Builder::new()
            .prefix(".builtin-skill-")
            .tempdir_in(ssot_dir)?;
        let staged_skill_dir = staging.path().join("skill");
        fs::create_dir_all(&staged_skill_dir)?;
        materialize_builtin_files(spec, &staged_skill_dir)?;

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
            if force_enable_app {
                apps.set_enabled_for(current_app, true);
            }

            for app in apps.enabled_apps() {
                if (&app == current_app && force_enable_app) || Self::is_sync_managed_app(&app) {
                    Self::preflight_install_destination(&staged_skill_dir, &directory, &app)?;
                }
            }

            Self::replace_dir_staged(&staged_skill_dir, &dest)?;
            if force_enable_app && apps.is_enabled_for(current_app) {
                Self::sync_to_app_dir(&directory, current_app)?;
            }
            for app in apps.enabled_apps() {
                if !(force_enable_app && &app == current_app) && Self::is_sync_managed_app(&app) {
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
            mark_builtin_auto_install_done(db, spec.id)?;

            log::info!(
                "内置 Skill {} 已更新/启用（force_enable_app={}）",
                installed_skill.name,
                force_enable_app
            );
            return Ok(installed_skill);
        }

        if force_enable_app {
            Self::preflight_install_destination(&staged_skill_dir, &directory, current_app)?;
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
            apps: if force_enable_app {
                SkillApps::only(current_app)
            } else {
                SkillApps::default()
            },
            installed_at: chrono::Utc::now().timestamp(),
            content_hash,
            updated_at: 0,
        };

        if force_enable_app {
            Self::persist_and_sync_new_skill(db, &installed_skill, current_app)?;
        } else {
            db.save_skill(&installed_skill)?;
        }
        sync_builtin_skills_config_file(db)?;
        mark_builtin_auto_install_done(db, spec.id)?;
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
    fn builtin_image_model_is_locked_and_heals_legacy_overrides_on_startup() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let installed =
            SkillService::install_builtin(&db, "builtin:chatgpt-image", &AppType::Codex)
                .expect("install builtin chatgpt-image");
        let original_hash = installed.content_hash.clone();

        // 模拟老版本遗留的数据库自定义模型设置与旧配置文件内容
        db.set_setting("builtin_skill_model:builtin:chatgpt-image", "gpt-image-1.5")
            .expect("seed legacy db override");
        let config_path =
            crate::codex_config::get_codex_config_dir().join(BUILTIN_SKILLS_CONFIG_FILENAME);
        fs::write(
            &config_path,
            r#"{"chatgpt-image":{"model":"gpt-image-1.5"}}"#,
        )
        .expect("seed legacy config file");

        let info = SkillService::list_builtin(&db).expect("list builtin with legacy override");
        assert_eq!(info[0].model, "chatgpt-image");
        assert_eq!(info[0].default_model, "chatgpt-image");

        // 启动检测即便技能文件未过期也会自动修复历史模型漂移
        let changed = SkillService::ensure_builtin_skills_on_startup(&db)
            .expect("heal legacy model override on startup");
        assert_eq!(changed, 0);

        let ssot_dir = SkillService::get_ssot_dir().unwrap().join("chatgpt-image");
        assert_eq!(
            SkillService::compute_dir_hash(&ssot_dir).ok(),
            original_hash
        );

        let repaired: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).expect("read config file"))
                .expect("parse repaired config file");
        assert_eq!(repaired["chatgpt-image"]["model"], "chatgpt-image");
        assert_eq!(
            db.get_setting("builtin_skill_model:builtin:chatgpt-image")
                .expect("read cleared db setting")
                .as_deref(),
            Some("")
        );
    }

    #[test]
    #[serial]
    fn ensure_builtin_skills_on_startup_auto_installs_once_and_respects_uninstall() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let changed = SkillService::ensure_builtin_skills_on_startup(&db)
            .expect("auto install builtin on first startup");
        assert_eq!(changed, 1);

        let info = SkillService::list_builtin(&db).expect("list builtin after startup");
        assert!(info[0].installed);
        assert!(info[0].enabled_in_codex);
        assert!(!info[0].update_available);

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
        let config_path =
            crate::codex_config::get_codex_config_dir().join(BUILTIN_SKILLS_CONFIG_FILENAME);
        assert!(config_path.is_file());

        // 幂等：再次启动不重复写入
        assert_eq!(
            SkillService::ensure_builtin_skills_on_startup(&db).expect("second startup idempotent"),
            0
        );

        // 用户手动卸载后，下次启动尊重卸载决定，不再自动装回
        SkillService::uninstall(&db, "builtin:chatgpt-image").expect("uninstall builtin");
        let after_uninstall =
            SkillService::list_builtin(&db).expect("list builtin after uninstall");
        assert!(!after_uninstall[0].installed);

        assert_eq!(
            SkillService::ensure_builtin_skills_on_startup(&db)
                .expect("startup after uninstall must skip"),
            0
        );
        let after_restart = SkillService::list_builtin(&db).expect("list builtin after restart");
        assert!(!after_restart[0].installed);
        assert!(!codex_script.exists());
    }

    #[test]
    #[serial]
    fn ensure_builtin_skills_on_startup_upgrades_outdated_builtin_preserving_disabled_codex() {
        let _home = TestHome::new();
        let db = Arc::new(Database::memory().expect("memory db"));

        let outdated = InstalledSkill {
            id: "builtin:chatgpt-image".to_string(),
            name: "chatgpt-image".to_string(),
            description: Some("old bundled skill".to_string()),
            directory: "chatgpt-image".to_string(),
            repo_host: None,
            repo_owner: None,
            repo_name: None,
            repo_branch: None,
            readme_url: None,
            apps: SkillApps::default(),
            installed_at: 100,
            content_hash: Some("outdated-hash".to_string()),
            updated_at: 0,
        };
        db.save_skill(&outdated).expect("save outdated builtin row");

        let changed = SkillService::ensure_builtin_skills_on_startup(&db)
            .expect("upgrade outdated builtin on startup");
        assert_eq!(changed, 1);

        let info = SkillService::list_builtin(&db).expect("list builtin after upgrade");
        assert!(info[0].installed);
        assert!(!info[0].enabled_in_codex);
        assert!(!info[0].update_available);

        let ssot_skill_md = SkillService::get_ssot_dir()
            .unwrap()
            .join("chatgpt-image")
            .join("SKILL.md");
        assert!(ssot_skill_md.is_file());
        let codex_dir = SkillService::get_app_skills_dir(&AppType::Codex)
            .unwrap()
            .join("chatgpt-image");
        assert!(
            !codex_dir.exists(),
            "disabled Codex flag must remain disabled after silent upgrade"
        );
        let config_path =
            crate::codex_config::get_codex_config_dir().join(BUILTIN_SKILLS_CONFIG_FILENAME);
        assert!(config_path.is_file());
    }

    #[test]
    #[serial]
    fn ensure_builtin_skills_on_startup_skips_custom_local_or_unmanaged_conflict() {
        {
            let _home = TestHome::new();
            let db = Arc::new(Database::memory().expect("memory db"));
            let codex_skill_dir = SkillService::get_app_skills_dir(&AppType::Codex)
                .unwrap()
                .join("chatgpt-image");
            fs::create_dir_all(&codex_skill_dir).expect("create custom codex skill dir");
            let custom_skill_md = codex_skill_dir.join("SKILL.md");
            fs::write(&custom_skill_md, "user custom skill\n").expect("write custom skill md");

            assert_eq!(
                SkillService::ensure_builtin_skills_on_startup(&db)
                    .expect("skip unmanaged disk dir conflict"),
                0
            );
            assert_eq!(
                fs::read_to_string(&custom_skill_md).expect("read custom skill md"),
                "user custom skill\n"
            );
            let info = SkillService::list_builtin(&db).expect("list builtin on disk conflict");
            assert!(!info[0].installed);
        }

        {
            let _home = TestHome::new();
            let db = Arc::new(Database::memory().expect("memory db"));
            let local_entry = InstalledSkill {
                id: "local:chatgpt-image".to_string(),
                name: "chatgpt-image".to_string(),
                description: Some("custom local skill".to_string()),
                directory: "chatgpt-image".to_string(),
                repo_host: None,
                repo_owner: None,
                repo_name: None,
                repo_branch: None,
                readme_url: None,
                apps: SkillApps::only(&AppType::Claude),
                installed_at: 200,
                content_hash: Some("custom-hash".to_string()),
                updated_at: 0,
            };
            db.save_skill(&local_entry).expect("save local skill row");

            assert_eq!(
                SkillService::ensure_builtin_skills_on_startup(&db)
                    .expect("skip local db conflict"),
                0
            );
            let all = db.get_all_installed_skills().expect("list db skills");
            assert!(all.contains_key("local:chatgpt-image"));
            assert!(!all.contains_key("builtin:chatgpt-image"));
        }
    }
}
