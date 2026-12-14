use std::{
    collections::{HashMap, HashSet},
    sync::RwLock,
    time::Instant,
};

use rusqlite::{Transaction, params};
use serde::{Deserialize, Serialize};
use spellbook::Dictionary;
use tauri::{AppHandle, Manager};

use crate::db::{AppError, Database, now_timestamp, record_sync_op, run_blocking};

const EN_US_AFF: &str = include_str!("../assets/en_US.aff");
const EN_US_DIC: &str = include_str!("../assets/en_US.dic");

#[derive(Default)]
struct SpellData {
    user_words: HashSet<String>,
    cache: HashMap<String, bool>,
}

pub struct SpellState {
    dictionary: RwLock<Option<Dictionary>>,
    data: RwLock<SpellData>,
}

impl Default for SpellState {
    fn default() -> Self {
        Self {
            dictionary: RwLock::new(None),
            data: RwLock::new(SpellData::default()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpellSettings {
    pub enabled: bool,
    pub language: String,
}

impl Default for SpellSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            language: "en_US".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct UserDictionaryEntry {
    word: String,
    updated_at: i64,
    deleted_at: Option<i64>,
}

pub fn initialize(database: &Database, state: &SpellState) -> Result<(), AppError> {
    let language = database
        .setting("spellcheck_language")?
        .filter(|value| value == "en_US")
        .unwrap_or_else(|| "en_US".to_string());
    let dictionary = bundled_dictionary(&language)?;
    let connection = database.lock()?;
    let mut statement =
        connection.prepare("SELECT word FROM user_dictionary WHERE deleted_at IS NULL")?;
    let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
    let user_words = rows.collect::<Result<HashSet<_>, _>>()?;
    drop(statement);
    *state
        .dictionary
        .write()
        .map_err(|_| AppError::LockUnavailable)? = Some(dictionary);
    let mut data = state.data.write().map_err(|_| AppError::LockUnavailable)?;
    data.user_words = user_words;
    data.cache.clear();
    Ok(())
}

fn bundled_dictionary(language: &str) -> Result<Dictionary, AppError> {
    match language {
        "en_US" => Dictionary::new(EN_US_AFF, EN_US_DIC).map_err(|error| {
            AppError::Invalid(format!("cannot load bundled en_US dictionary: {error:?}"))
        }),
        unsupported => Err(AppError::Invalid(format!(
            "no bundled spell dictionary for language {unsupported}"
        ))),
    }
}

fn checked_words(
    dictionary: &Dictionary,
    data: &mut SpellData,
    words: &[String],
) -> HashMap<String, bool> {
    let mut results = HashMap::with_capacity(words.len());
    for word in words {
        let normalized = word.to_lowercase();
        let is_correct = if should_ignore_word(word, &data.user_words) {
            true
        } else if let Some(cached) = data.cache.get(&normalized) {
            *cached
        } else {
            let correct = dictionary.check(&normalized);
            data.cache.insert(normalized, correct);
            correct
        };
        results.insert(word.clone(), is_correct);
    }
    results
}

fn persist_dictionary_word(
    transaction: &Transaction<'_>,
    word: &str,
    now: i64,
) -> Result<UserDictionaryEntry, AppError> {
    let entry = UserDictionaryEntry {
        word: word.to_string(),
        updated_at: now,
        deleted_at: None,
    };
    transaction.execute(
        "INSERT INTO user_dictionary(word, updated_at, deleted_at) VALUES (?1, ?2, NULL) \
         ON CONFLICT(word) DO UPDATE SET updated_at = excluded.updated_at, deleted_at = NULL",
        params![entry.word, now],
    )?;
    record_sync_op(
        transaction,
        "user_dictionary",
        &entry.word,
        "upsert",
        &entry,
        now,
    )?;
    Ok(entry)
}

#[tauri::command]
pub async fn spell_check_words(
    app: AppHandle,
    words: Vec<String>,
) -> Result<HashMap<String, bool>, String> {
    if words.len() > 512 || words.iter().any(|word| word.chars().count() > 128) {
        return Err("Spellcheck batch is too large".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _started = Instant::now();
        let state = app.state::<SpellState>();
        let dictionary = state
            .dictionary
            .read()
            .map_err(|_| "Spell dictionary lock is unavailable".to_string())?;
        let dictionary = dictionary
            .as_ref()
            .ok_or_else(|| "Spell dictionary is still loading".to_string())?;
        let unique: Vec<_> = words
            .into_iter()
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        let mut data = state
            .data
            .write()
            .map_err(|_| "Spell cache lock is unavailable".to_string())?;
        let results = checked_words(dictionary, &mut data, &unique);
        #[cfg(debug_assertions)]
        eprintln!(
            "DEV_PERF spell.check_batch words={} elapsed_us={}",
            unique.len(),
            _started.elapsed().as_micros()
        );
        Ok(results)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn spell_suggestions(app: AppHandle, word: String) -> Result<Vec<String>, String> {
    if word.chars().count() > 128 || should_ignore_word(&word, &HashSet::new()) {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<SpellState>();
        let dictionary = state
            .dictionary
            .read()
            .map_err(|_| "Spell dictionary lock is unavailable".to_string())?;
        let dictionary = dictionary
            .as_ref()
            .ok_or_else(|| "Spell dictionary is still loading".to_string())?;
        let mut suggestions = Vec::new();
        dictionary.suggest(&word.to_lowercase(), &mut suggestions);
        suggestions.truncate(5);
        Ok(suggestions)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn add_to_dictionary(app: AppHandle, word: String) -> Result<(), String> {
    let normalized = word.trim().to_lowercase();
    if normalized.chars().count() < 2
        || normalized.chars().count() > 64
        || !normalized.chars().all(char::is_alphabetic)
    {
        return Err("Dictionary entries must contain letters only".to_string());
    }
    let memory_app = app.clone();
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        let now = now_timestamp();
        persist_dictionary_word(&transaction, &normalized, now)?;
        transaction.commit()?;
        let state = memory_app.state::<SpellState>();
        let mut data = state.data.write().map_err(|_| AppError::LockUnavailable)?;
        data.user_words.insert(normalized.clone());
        data.cache.remove(&normalized);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn get_spell_settings(app: AppHandle) -> Result<SpellSettings, String> {
    run_blocking(app, |database| {
        let enabled = database
            .setting("spellcheck_enabled")?
            .and_then(|value| value.parse::<bool>().ok())
            .unwrap_or(true);
        let language = database
            .setting("spellcheck_language")?
            .filter(|value| value == "en_US")
            .unwrap_or_else(|| "en_US".to_string());
        Ok(SpellSettings { enabled, language })
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_spell_settings(
    app: AppHandle,
    settings: SpellSettings,
) -> Result<SpellSettings, String> {
    if settings.language != "en_US" {
        return Err("Only en_US is currently bundled".to_string());
    }
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO settings(key, value) VALUES ('spellcheck_enabled', ?1) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [settings.enabled.to_string()],
        )?;
        transaction.execute(
            "INSERT INTO settings(key, value) VALUES ('spellcheck_language', ?1) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [&settings.language],
        )?;
        transaction.commit()?;
        Ok(settings)
    })
    .await
    .map_err(|error| error.to_string())
}

pub fn should_ignore_word(word: &str, user_words: &HashSet<String>) -> bool {
    let trimmed = word.trim();
    if trimmed.is_empty() || trimmed.chars().count() <= 1 {
        return true;
    }
    let normalized = trimmed.to_lowercase();
    if user_words.contains(&normalized)
        || trimmed.starts_with(['#', '@'])
        || trimmed.chars().any(char::is_numeric)
        || trimmed.contains(['_', '-'])
        || trimmed.contains(['/', '\\'])
        || trimmed.contains('@')
        || normalized.contains("://")
        || normalized.starts_with("www.")
        || normalized.starts_with("mailto:")
    {
        return true;
    }
    let letters: Vec<_> = trimmed
        .chars()
        .filter(|character| character.is_alphabetic())
        .collect();
    let has_upper = letters.iter().any(|character| character.is_uppercase());
    let has_lower = letters.iter().any(|character| character.is_lowercase());
    let mixed_case = has_upper && has_lower;
    let camel_or_pascal = mixed_case
        && letters
            .iter()
            .enumerate()
            .any(|(index, character)| index > 0 && character.is_uppercase());
    let all_caps = letters.len() > 1 && has_upper && !has_lower;
    camel_or_pascal || all_caps
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;

    fn dictionary() -> Dictionary {
        Dictionary::new("SET UTF-8\n", "3\nhello\nworld\nspelling\n")
            .expect("test dictionary should load")
    }

    #[test]
    fn ignore_rules_cover_code_identifiers_paths_urls_tags_and_short_words() {
        let user_words = HashSet::from(["junie".to_string()]);
        for word in [
            "camelCase",
            "PascalCase",
            "snake_case",
            "kebab-case",
            "ALLCAPS",
            "file2",
            "0xdeadbeef",
            "https://example.test",
            "name@example.test",
            "src/main.rs",
            "\\home\\file",
            "#hashtag",
            "@mention",
            "a",
            "junie",
        ] {
            assert!(
                should_ignore_word(word, &user_words),
                "{word} should be ignored"
            );
        }
        assert!(!should_ignore_word("spelling", &user_words));
    }

    #[test]
    fn spell_results_are_cached_and_user_words_are_accepted() {
        let dictionary = dictionary();
        let mut data = SpellData::default();
        data.user_words.insert("junie".to_string());
        let first = checked_words(
            &dictionary,
            &mut data,
            &[
                "spelling".to_string(),
                "mispeling".to_string(),
                "junie".to_string(),
            ],
        );
        assert_eq!(first.get("spelling"), Some(&true));
        assert_eq!(first.get("mispeling"), Some(&false));
        assert_eq!(first.get("junie"), Some(&true));
        assert_eq!(data.cache.get("mispeling"), Some(&false));
        let cached = checked_words(&dictionary, &mut data, &["mispeling".to_string()]);
        assert_eq!(cached.get("mispeling"), Some(&false));
    }

    #[test]
    fn bundled_en_us_dictionary_loads_for_offline_spelling() {
        let dictionary = Dictionary::new(EN_US_AFF, EN_US_DIC).expect("bundled dictionary loads");
        assert!(dictionary.check("developer"));
        assert!(!dictionary.check("mispeling"));
    }

    #[test]
    fn user_dictionary_write_and_sync_outbox_share_a_transaction() {
        let database = Database::in_memory().expect("database should migrate");
        let mut connection = database.lock().expect("database lock");
        let transaction = connection.transaction().expect("transaction");
        persist_dictionary_word(&transaction, "daymark", 42).expect("dictionary insert");
        transaction.commit().expect("transaction commit");
        let dictionary_word: String = connection
            .query_row(
                "SELECT word FROM user_dictionary WHERE deleted_at IS NULL",
                [],
                |row| row.get(0),
            )
            .expect("dictionary word");
        let queued_entity: String = connection
            .query_row("SELECT entity FROM sync_queue", [], |row| row.get(0))
            .expect("outbox entity");
        assert_eq!(dictionary_word, "daymark");
        assert_eq!(queued_entity, "user_dictionary");
    }
}
