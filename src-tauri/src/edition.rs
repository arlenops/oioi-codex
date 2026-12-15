//! 编译期版本识别与品牌常量。
//!
//! 默认（无 feature）编译为官方版 `OiOi-Codex`；开启 `agent-edition`
//! Cargo feature 时编译为代理推广版 `OiOi-GPT`。

pub const IS_AGENT_EDITION: bool = cfg!(feature = "agent-edition");

pub const APP_EDITION: &str = if IS_AGENT_EDITION {
    "agent"
} else {
    "official"
};

pub const APP_DISPLAY_NAME: &str = if IS_AGENT_EDITION {
    "OiOi-GPT"
} else {
    "OiOi-Codex"
};

pub const R2_RELEASE_SLUG: &str = if IS_AGENT_EDITION {
    "oioi-gpt"
} else {
    "oioi-codex"
};

pub const RELEASE_ASSET_PREFIX: &str = if IS_AGENT_EDITION {
    "OiOi-GPT"
} else {
    "OiOi-Codex"
};

pub const DEFAULT_R2_PUBLIC_BASE: &str = "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";

pub const AGENT_R2_DOWNLOAD_PAGE_URL: &str =
    "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-gpt/index.html";

pub fn apply_brand_name_for_edition(text: &str, is_agent: bool) -> String {
    if is_agent {
        text.replace("OiOi-Codex", "OiOi-GPT")
    } else {
        text.to_string()
    }
}

pub fn apply_brand_name(text: &str) -> String {
    apply_brand_name_for_edition(text, IS_AGENT_EDITION)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edition_constants_match_feature_flag() {
        if IS_AGENT_EDITION {
            assert_eq!(APP_EDITION, "agent");
            assert_eq!(APP_DISPLAY_NAME, "OiOi-GPT");
            assert_eq!(R2_RELEASE_SLUG, "oioi-gpt");
            assert_eq!(RELEASE_ASSET_PREFIX, "OiOi-GPT");
        } else {
            assert_eq!(APP_EDITION, "official");
            assert_eq!(APP_DISPLAY_NAME, "OiOi-Codex");
            assert_eq!(R2_RELEASE_SLUG, "oioi-codex");
            assert_eq!(RELEASE_ASSET_PREFIX, "OiOi-Codex");
        }
    }

    #[test]
    fn apply_brand_name_replaces_brand_only_for_agent_edition() {
        assert_eq!(
            apply_brand_name_for_edition("打开 OiOi-Codex · OiOi-Codex", false),
            "打开 OiOi-Codex · OiOi-Codex"
        );
        assert_eq!(
            apply_brand_name_for_edition("打开 OiOi-Codex · OiOi-Codex", true),
            "打开 OiOi-GPT · OiOi-GPT"
        );
        assert_eq!(
            apply_brand_name("退出 OiOi-Codex"),
            if IS_AGENT_EDITION {
                "退出 OiOi-GPT"
            } else {
                "退出 OiOi-Codex"
            }
        );
    }
}
