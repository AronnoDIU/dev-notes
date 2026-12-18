use std::{
    collections::{BTreeMap, HashMap},
    sync::RwLock,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, Transaction, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::db::{AppError, Database, run_blocking};

const DEVELOPER_WORDS: &str = include_str!("../assets/developer_words.txt");
const INDEX_VERSION_KEY: &str = "suggestion_index_v1";
const REPEATED_DISMISSALS: u64 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct WordStats {
    frequency: u64,
    updated_at: i64,
    developer: bool,
}

#[derive(Debug, Default)]
struct TrieNode {
    children: BTreeMap<char, TrieNode>,
    candidate: Option<WordStats>,
}

impl TrieNode {
    fn set(&mut self, word: &str, stats: Option<WordStats>) {
        let mut node = self;
        for character in word.chars() {
            node = node.children.entry(character).or_default();
        }
        node.candidate = stats;
    }

    fn prefix_node(&self, prefix: &str) -> Option<&Self> {
        prefix
            .chars()
            .try_fold(self, |node, character| node.children.get(&character))
    }

    fn collect(&self, word: &mut String, output: &mut Vec<(String, WordStats)>) {
        if let Some(candidate) = self.candidate {
            output.push((word.clone(), candidate));
        }
        for (character, child) in &self.children {
            word.push(*character);
            child.collect(word, output);
            word.pop();
        }
    }
}

#[derive(Debug)]
struct SuggestionIndex {
    trie: TrieNode,
    terms: HashMap<String, WordStats>,
    bigrams: HashMap<(String, String), WordStats>,
    document_terms: HashMap<String, HashMap<String, u64>>,
    document_bigrams: HashMap<String, HashMap<(String, String), u64>>,
    dismissals: HashMap<String, u64>,
}

impl Default for SuggestionIndex {
    fn default() -> Self {
        let mut index = Self {
            trie: TrieNode::default(),
            terms: HashMap::new(),
            bigrams: HashMap::new(),
            document_terms: HashMap::new(),
            document_bigrams: HashMap::new(),
            dismissals: HashMap::new(),
        };
        for word in DEVELOPER_WORDS.split_whitespace().flat_map(tokenize) {
            if !index.terms.contains_key(&word) {
                index.trie.set(
                    &word,
                    Some(WordStats {
                        developer: true,
                        ..WordStats::default()
                    }),
                );
                index.terms.insert(
                    word,
                    WordStats {
                        developer: true,
                        ..WordStats::default()
                    },
                );
            }
        }
        index
    }
}

impl SuggestionIndex {
    fn from_connection(connection: &Connection) -> Result<Self, AppError> {
        let mut index = Self::default();
        {
            let mut statement = connection.prepare(
                "SELECT term, frequency, updated_at FROM suggestion_terms ORDER BY term",
            )?;
            let rows = statement.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })?;
            for row in rows {
                let (term, frequency, updated_at) = row?;
                let developer = index.terms.get(&term).is_some_and(|stats| stats.developer);
                let stats = WordStats {
                    frequency,
                    updated_at,
                    developer,
                };
                index.terms.insert(term.clone(), stats);
                index.trie.set(&term, Some(stats));
            }
        }
        {
            let mut statement = connection.prepare(
                "SELECT previous_word, word, frequency, updated_at FROM suggestion_bigrams",
            )?;
            let rows = statement.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, u64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })?;
            for row in rows {
                let (previous, word, frequency, updated_at) = row?;
                index.bigrams.insert(
                    (previous, word),
                    WordStats {
                        frequency,
                        updated_at,
                        developer: false,
                    },
                );
            }
        }
        {
            let mut statement = connection
                .prepare("SELECT document_id, term, frequency FROM suggestion_document_terms")?;
            let rows = statement.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, u64>(2)?,
                ))
            })?;
            for row in rows {
                let (document, term, frequency) = row?;
                index
                    .document_terms
                    .entry(document)
                    .or_default()
                    .insert(term, frequency);
            }
        }
        {
            let mut statement = connection.prepare(
                "SELECT document_id, previous_word, word, frequency FROM suggestion_document_bigrams",
            )?;
            let rows = statement.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, u64>(3)?,
                ))
            })?;
            for row in rows {
                let (document, previous, word, frequency) = row?;
                index
                    .document_bigrams
                    .entry(document)
                    .or_default()
                    .insert((previous, word), frequency);
            }
        }
        {
            let mut statement =
                connection.prepare("SELECT word, dismiss_count FROM suggestion_dismissals")?;
            let rows = statement.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, u64>(1)?))
            })?;
            for row in rows {
                let (word, count) = row?;
                index.dismissals.insert(word, count);
            }
        }
        Ok(index)
    }

    fn replace_document(&mut self, document_id: &str, text: &str, updated_at: i64) {
        if let Some(previous) = self.document_terms.remove(document_id) {
            for (term, frequency) in previous {
                self.adjust_term(&term, -(frequency as i64), updated_at);
            }
        }
        if let Some(previous) = self.document_bigrams.remove(document_id) {
            for ((previous, word), frequency) in previous {
                self.adjust_bigram(&(previous, word), -(frequency as i64), updated_at);
            }
        }

        let tokens = tokenize(text);
        let mut terms = HashMap::new();
        for token in &tokens {
            *terms.entry(token.clone()).or_insert(0_u64) += 1;
        }
        let mut bigrams = HashMap::new();
        for pair in tokens.windows(2) {
            *bigrams
                .entry((pair[0].clone(), pair[1].clone()))
                .or_insert(0_u64) += 1;
        }
        for (term, frequency) in &terms {
            self.adjust_term(term, *frequency as i64, updated_at);
        }
        for (pair, frequency) in &bigrams {
            self.adjust_bigram(pair, *frequency as i64, updated_at);
        }
        if !terms.is_empty() {
            self.document_terms.insert(document_id.to_string(), terms);
        }
        if !bigrams.is_empty() {
            self.document_bigrams
                .insert(document_id.to_string(), bigrams);
        }
    }

    fn adjust_term(&mut self, term: &str, delta: i64, updated_at: i64) {
        let mut stats = self.terms.get(term).copied().unwrap_or_default();
        stats.frequency = stats.frequency.saturating_add_signed(delta);
        if delta > 0 {
            stats.updated_at = stats.updated_at.max(updated_at);
        }
        if stats.frequency == 0 && !stats.developer {
            self.terms.remove(term);
            self.trie.set(term, None);
        } else {
            self.terms.insert(term.to_string(), stats);
            self.trie.set(term, Some(stats));
        }
    }

    fn adjust_bigram(&mut self, pair: &(String, String), delta: i64, updated_at: i64) {
        let mut stats = self.bigrams.get(pair).copied().unwrap_or_default();
        stats.frequency = stats.frequency.saturating_add_signed(delta);
        if delta > 0 {
            stats.updated_at = stats.updated_at.max(updated_at);
        }
        if stats.frequency == 0 {
            self.bigrams.remove(pair);
        } else {
            self.bigrams.insert(pair.clone(), stats);
        }
    }

    fn snapshot(&self) -> SuggestionIndexSnapshot {
        let mut terms = self
            .terms
            .iter()
            .map(|(word, stats)| SuggestionTermSnapshot {
                word: word.clone(),
                frequency: stats.frequency,
                updated_at: stats.updated_at,
                developer: stats.developer,
            })
            .collect::<Vec<_>>();
        terms.sort_by(|left, right| left.word.cmp(&right.word));

        let mut bigrams = self
            .bigrams
            .iter()
            .map(|((previous_word, word), stats)| SuggestionBigramSnapshot {
                previous_word: previous_word.clone(),
                word: word.clone(),
                frequency: stats.frequency,
                updated_at: stats.updated_at,
            })
            .collect::<Vec<_>>();
        bigrams.sort_by(|left, right| {
            left.previous_word
                .cmp(&right.previous_word)
                .then_with(|| left.word.cmp(&right.word))
        });

        SuggestionIndexSnapshot {
            terms,
            bigrams,
            dismissals: self.dismissals.clone(),
        }
    }

    fn best_match(&self, prefix: &str, previous_word: Option<&str>) -> Option<String> {
        let prefix = prefix.to_lowercase();
        let previous_word = previous_word.map(str::to_lowercase);
        let mut candidates = Vec::new();
        self.trie
            .prefix_node(&prefix)?
            .collect(&mut prefix.clone(), &mut candidates);
        let now = unix_now();
        candidates
            .into_iter()
            .filter(|(word, _)| {
                self.dismissals.get(word).copied().unwrap_or_default() < REPEATED_DISMISSALS
            })
            .filter_map(|(word, stats)| {
                let bigram = previous_word
                    .as_ref()
                    .and_then(|previous| self.bigrams.get(&(previous.clone(), word.clone())))
                    .copied();
                if prefix.is_empty() && bigram.is_none() {
                    return None;
                }
                let age_days = now.saturating_sub(stats.updated_at).max(0) / 86_400;
                let recency = if stats.updated_at == 0 {
                    0_u64
                } else {
                    100 / (age_days as u64 + 1)
                };
                let bigram_score = bigram.map_or(0, |value| value.frequency.saturating_mul(25));
                let completion_quality = 100 / (word.chars().count() as u64 + 1);
                let score = stats
                    .frequency
                    .saturating_mul(10)
                    .saturating_add(recency)
                    .saturating_add(bigram_score)
                    .saturating_add(completion_quality)
                    .saturating_add(u64::from(stats.developer));
                Some((word, score))
            })
            .max_by(|left, right| left.1.cmp(&right.1).then_with(|| right.0.cmp(&left.0)))
            .map(|(word, _)| word)
    }
}

pub struct SuggestionState(RwLock<SuggestionIndex>);

impl Default for SuggestionState {
    fn default() -> Self {
        Self(RwLock::new(SuggestionIndex::default()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SuggestionSettings {
    pub enabled: bool,
    pub minimum_prefix_length: u8,
}

impl Default for SuggestionSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            minimum_prefix_length: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SuggestionResponse {
    pub request_id: u64,
    pub suggestion: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SuggestionTermSnapshot {
    pub word: String,
    pub frequency: u64,
    pub updated_at: i64,
    pub developer: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SuggestionBigramSnapshot {
    pub previous_word: String,
    pub word: String,
    pub frequency: u64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SuggestionIndexSnapshot {
    pub terms: Vec<SuggestionTermSnapshot>,
    pub bigrams: Vec<SuggestionBigramSnapshot>,
    pub dismissals: HashMap<String, u64>,
}

pub fn initialize(database: &Database, state: &SuggestionState) -> Result<(), AppError> {
    if database.setting(INDEX_VERSION_KEY)?.as_deref() != Some("1") {
        rebuild_index(database)?;
    }
    let connection = database.lock()?;
    let index = SuggestionIndex::from_connection(&connection)?;
    *state.0.write().map_err(|_| AppError::LockUnavailable)? = index;
    Ok(())
}

pub fn replace_document_in_transaction(
    transaction: &Transaction<'_>,
    document_id: &str,
    text: &str,
    updated_at: i64,
) -> Result<(), AppError> {
    let old_terms = {
        let mut statement = transaction.prepare_cached(
            "SELECT term, frequency FROM suggestion_document_terms WHERE document_id = ?1",
        )?;
        let rows = statement.query_map([document_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let old_bigrams = {
        let mut statement = transaction.prepare_cached(
            "SELECT previous_word, word, frequency FROM suggestion_document_bigrams WHERE document_id = ?1",
        )?;
        let rows = statement.query_map([document_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    transaction.execute(
        "DELETE FROM suggestion_document_terms WHERE document_id = ?1",
        [document_id],
    )?;
    transaction.execute(
        "DELETE FROM suggestion_document_bigrams WHERE document_id = ?1",
        [document_id],
    )?;
    for (term, frequency) in old_terms {
        transaction.execute(
            "DELETE FROM suggestion_terms WHERE term = ?1 AND frequency <= ?2",
            params![term, frequency],
        )?;
        transaction.execute(
            "UPDATE suggestion_terms SET frequency = frequency - ?1 WHERE term = ?2 AND frequency > ?1",
            params![frequency, term],
        )?;
        transaction.execute(
            "UPDATE suggestion_terms SET updated_at = COALESCE((SELECT MAX(updated_at) FROM suggestion_document_terms WHERE term = ?1), 0) WHERE term = ?1",
            [&term],
        )?;
    }
    for (previous, word, frequency) in old_bigrams {
        transaction.execute(
            "DELETE FROM suggestion_bigrams WHERE previous_word = ?1 AND word = ?2 AND frequency <= ?3",
            params![previous, word, frequency],
        )?;
        transaction.execute(
            "UPDATE suggestion_bigrams SET frequency = frequency - ?1 WHERE previous_word = ?2 AND word = ?3 AND frequency > ?1",
            params![frequency, previous, word],
        )?;
        transaction.execute(
            "UPDATE suggestion_bigrams SET updated_at = COALESCE((SELECT MAX(updated_at) FROM suggestion_document_bigrams WHERE previous_word = ?1 AND word = ?2), 0) WHERE previous_word = ?1 AND word = ?2",
            params![previous, word],
        )?;
    }

    let tokens = tokenize(text);
    let mut terms = HashMap::new();
    for token in &tokens {
        *terms.entry(token.clone()).or_insert(0_i64) += 1;
    }
    for (term, frequency) in &terms {
        transaction.execute(
            "INSERT INTO suggestion_document_terms(document_id, term, frequency, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![document_id, term, frequency, updated_at],
        )?;
        transaction.execute(
            "INSERT INTO suggestion_terms(term, frequency, updated_at) VALUES (?1, ?2, ?3) \
             ON CONFLICT(term) DO UPDATE SET frequency = suggestion_terms.frequency + excluded.frequency, \
             updated_at = MAX(suggestion_terms.updated_at, excluded.updated_at)",
            params![term, frequency, updated_at],
        )?;
    }
    let mut bigrams = HashMap::new();
    for pair in tokens.windows(2) {
        *bigrams
            .entry((pair[0].clone(), pair[1].clone()))
            .or_insert(0_i64) += 1;
    }
    for ((previous, word), frequency) in bigrams {
        transaction.execute(
            "INSERT INTO suggestion_document_bigrams(document_id, previous_word, word, frequency, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![document_id, previous, word, frequency, updated_at],
        )?;
        transaction.execute(
            "INSERT INTO suggestion_bigrams(previous_word, word, frequency, updated_at) VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT(previous_word, word) DO UPDATE SET frequency = suggestion_bigrams.frequency + excluded.frequency, \
             updated_at = MAX(suggestion_bigrams.updated_at, excluded.updated_at)",
            params![previous, word, frequency, updated_at],
        )?;
    }
    Ok(())
}

pub fn update_memory(state: &SuggestionState, document_id: &str, text: &str, updated_at: i64) {
    if let Ok(mut index) = state.0.write() {
        index.replace_document(document_id, text, updated_at);
    }
}

pub fn rebuild_index(database: &Database) -> Result<(), AppError> {
    let mut connection = database.lock()?;
    let transaction = connection.transaction()?;
    transaction.execute("DELETE FROM suggestion_document_terms", [])?;
    transaction.execute("DELETE FROM suggestion_document_bigrams", [])?;
    transaction.execute("DELETE FROM suggestion_terms", [])?;
    transaction.execute("DELETE FROM suggestion_bigrams", [])?;

    let documents = {
        let mut statement = transaction.prepare_cached(
            "SELECT 'note:' || id, title, updated_at FROM notes WHERE deleted_at IS NULL \
             UNION ALL \
             SELECT 'task:' || t.id, t.text, t.updated_at FROM tasks t \
             JOIN notes n ON n.id = t.note_id WHERE t.deleted_at IS NULL AND n.deleted_at IS NULL",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for (document_id, text, updated_at) in documents {
        replace_document_in_transaction(&transaction, &document_id, &text, updated_at)?;
    }
    transaction.execute(
        "INSERT INTO settings(key, value) VALUES (?1, '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
        [INDEX_VERSION_KEY],
    )?;
    transaction.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn rebuild_suggestion_index(app: AppHandle) -> Result<(), String> {
    let state_app = app.clone();
    run_blocking(app, rebuild_index)
        .await
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let database = state_app.state::<Database>();
        let state = state_app.state::<SuggestionState>();
        let connection = database.lock().map_err(|error| error.to_string())?;
        let index =
            SuggestionIndex::from_connection(&connection).map_err(|error| error.to_string())?;
        *state
            .0
            .write()
            .map_err(|_| "Suggestion index lock is unavailable".to_string())? = index;
        Ok::<(), String>(())
    })
    .await
    .map_err(|error| error.to_string())??;
    Ok(())
}

#[tauri::command]
pub async fn get_suggestion_index_snapshot(
    app: AppHandle,
) -> Result<SuggestionIndexSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let database = app.state::<Database>();
        let state = app.state::<SuggestionState>();
        initialize(database.inner(), &state).map_err(|error| error.to_string())?;
        let snapshot = state
            .0
            .read()
            .map_err(|_| "Suggestion index lock is unavailable".to_string())?
            .snapshot();
        Ok(snapshot)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn suggest_completion(
    app: AppHandle,
    prefix: String,
    previous_word: Option<String>,
    request_id: u64,
) -> Result<SuggestionResponse, String> {
    if prefix.chars().count() > 128 {
        return Err("Suggestion prefix is too long".to_string());
    }
    let response = tauri::async_runtime::spawn_blocking(move || {
        let _started = Instant::now();
        let state = app.state::<SuggestionState>();
        let suggestion = state
            .0
            .read()
            .map_err(|_| "Suggestion index lock is unavailable".to_string())?
            .best_match(&prefix, previous_word.as_deref());
        #[cfg(debug_assertions)]
        eprintln!(
            "DEV_PERF autocomplete.query prefix_chars={} elapsed_us={}",
            prefix.chars().count(),
            _started.elapsed().as_micros()
        );
        Ok::<_, String>(SuggestionResponse {
            request_id,
            suggestion,
        })
    })
    .await
    .map_err(|error| error.to_string())??;
    Ok(response)
}

#[tauri::command]
pub async fn dismiss_suggestion(app: AppHandle, word: String) -> Result<(), String> {
    let word = word.to_lowercase();
    if word.is_empty() || word.chars().count() > 128 {
        return Err("Invalid suggestion word".to_string());
    }
    let database_word = word.clone();
    let app_state = app.clone();
    let updated = run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO suggestion_dismissals(word, dismiss_count) VALUES (?1, 1) \
             ON CONFLICT(word) DO UPDATE SET dismiss_count = suggestion_dismissals.dismiss_count + 1",
            [&database_word],
        )?;
        let count = transaction.query_row(
            "SELECT dismiss_count FROM suggestion_dismissals WHERE word = ?1",
            [&database_word],
            |row| row.get::<_, u64>(0),
        )?;
        transaction.commit()?;
        Ok(count)
    })
    .await
    .map_err(|error| error.to_string())?;
    let state = app_state.state::<SuggestionState>();
    if let Ok(mut index) = state.0.write() {
        index.dismissals.insert(word, updated);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_suggestion_settings(app: AppHandle) -> Result<SuggestionSettings, String> {
    run_blocking(app, |database| {
        let enabled = database
            .setting("suggestions_enabled")?
            .and_then(|value| value.parse::<bool>().ok())
            .unwrap_or(true);
        let minimum_prefix_length = database
            .setting("suggestions_min_prefix")?
            .and_then(|value| value.parse::<u8>().ok())
            .filter(|value| (2..=4).contains(value))
            .unwrap_or(2);
        Ok(SuggestionSettings {
            enabled,
            minimum_prefix_length,
        })
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_suggestion_settings(
    app: AppHandle,
    settings: SuggestionSettings,
) -> Result<SuggestionSettings, String> {
    if !(2..=4).contains(&settings.minimum_prefix_length) {
        return Err("Minimum suggestion prefix must be between 2 and 4".to_string());
    }
    run_blocking(app, move |database| {
        let mut connection = database.lock()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO settings(key, value) VALUES ('suggestions_enabled', ?1) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [settings.enabled.to_string()],
        )?;
        transaction.execute(
            "INSERT INTO settings(key, value) VALUES ('suggestions_min_prefix', ?1) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [settings.minimum_prefix_length.to_string()],
        )?;
        transaction.commit()?;
        Ok(settings)
    })
    .await
    .map_err(|error| error.to_string())
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or_default()
}

pub fn tokenize(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    for character in text.chars() {
        if character.is_alphanumeric() {
            current.extend(character.to_lowercase());
        } else if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::OptionalExtension;

    #[test]
    fn trie_returns_prefix_completion_ranked_by_frequency_recency_and_bigram() {
        let mut index = SuggestionIndex::default();
        index.replace_document("a", "deploy docker", 1_800_000_000);
        index.replace_document("b", "deploy rollback deploy rollback", 1_800_000_001);
        assert_eq!(index.best_match("dep", None).as_deref(), Some("deploy"));
        assert_eq!(
            index.best_match("", Some("deploy")).as_deref(),
            Some("rollback")
        );
    }

    #[test]
    fn snapshot_serializes_terms_bigrams_and_dismissals() {
        let mut index = SuggestionIndex::default();
        index.replace_document("doc", "deploy design", 100);
        index.dismissals.insert("deploy".to_string(), 3);

        let snapshot = serde_json::to_value(index.snapshot()).expect("snapshot should serialize");
        let terms = snapshot["terms"]
            .as_array()
            .expect("terms should be an array");
        assert!(terms.iter().any(|term| {
            term["word"] == "deploy" && term["frequency"] == 1 && term["developer"] == true
        }));
        assert!(
            snapshot["bigrams"]
                .as_array()
                .unwrap()
                .iter()
                .any(|bigram| {
                    bigram["previous_word"] == "deploy"
                        && bigram["word"] == "design"
                        && bigram["frequency"] == 1
                })
        );
        assert_eq!(snapshot["dismissals"]["deploy"], 3);
    }

    #[test]
    fn replacing_a_document_updates_only_its_term_and_bigram_contributions() {
        let mut index = SuggestionIndex::default();
        index.replace_document("one", "alpha beta alpha", 100);
        index.replace_document("two", "alpha beta", 101);
        assert_eq!(
            index.terms.get("alpha").map(|stats| stats.frequency),
            Some(3)
        );
        index.replace_document("one", "gamma beta", 102);
        assert_eq!(
            index.terms.get("alpha").map(|stats| stats.frequency),
            Some(1)
        );
        assert_eq!(
            index.terms.get("gamma").map(|stats| stats.frequency),
            Some(1)
        );
        assert_eq!(
            index
                .bigrams
                .get(&("alpha".into(), "beta".into()))
                .map(|s| s.frequency),
            Some(1)
        );
    }

    #[test]
    fn tokenizer_normalizes_case_and_splits_punctuation() {
        assert_eq!(
            tokenize("GitHub, deploy-now! API 2"),
            ["github", "deploy", "now", "api", "2"]
        );
    }

    #[test]
    fn repeated_dismissal_suppresses_a_candidate() {
        let mut index = SuggestionIndex::default();
        index.replace_document("a", "deploy deploy", 1_800_000_000);
        index
            .dismissals
            .insert("deploy".to_string(), REPEATED_DISMISSALS);
        assert_ne!(index.best_match("dep", None).as_deref(), Some("deploy"));
    }

    #[test]
    fn bundled_developer_wordlist_contains_at_least_five_hundred_terms() {
        let terms: std::collections::HashSet<_> = DEVELOPER_WORDS
            .split_whitespace()
            .flat_map(tokenize)
            .collect();
        assert!(terms.len() >= 500, "developer word count: {}", terms.len());
    }

    #[test]
    fn rebuild_backfills_active_task_and_note_text() {
        let database = Database::in_memory().expect("database should migrate");
        {
            let connection = database.lock().expect("database lock");
            connection
                .execute(
                    "INSERT INTO profiles(id,name,icon,color,position,is_default,updated_at) \
                     VALUES ('p','Personal','P','#000',0,1,1)",
                    [],
                )
                .expect("profile insert");
            connection
                .execute(
                    "INSERT INTO notes(id,profile_id,title,created_at,updated_at) \
                     VALUES ('n','p','Deploy notes',1,1)",
                    [],
                )
                .expect("note insert");
            connection
                .execute(
                    "INSERT INTO tasks(id,note_id,text,done,priority,position,updated_at) \
                     VALUES ('t','n','rollback deploy',0,0,0,1)",
                    [],
                )
                .expect("task insert");
        }
        let state = SuggestionState::default();
        initialize(&database, &state).expect("startup index backfill");
        let connection = database.lock().expect("database lock");
        let count: i64 = connection
            .query_row(
                "SELECT frequency FROM suggestion_terms WHERE term='deploy'",
                [],
                |row| row.get(0),
            )
            .expect("backfilled term");
        assert_eq!(count, 2);
        let marker = connection
            .query_row(
                "SELECT value FROM settings WHERE key=?1",
                [INDEX_VERSION_KEY],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .expect("marker query");
        assert_eq!(marker.as_deref(), Some("1"));
        assert_eq!(
            state
                .0
                .read()
                .expect("suggestion lock")
                .best_match("dep", None)
                .as_deref(),
            Some("deploy")
        );
    }

    #[test]
    fn incremental_database_update_changes_only_the_document_contribution() {
        let database = Database::in_memory().expect("database should migrate");
        {
            let mut connection = database.lock().expect("database lock");
            let transaction = connection.transaction().expect("transaction");
            replace_document_in_transaction(&transaction, "task:one", "alpha beta", 10)
                .expect("initial contribution");
            replace_document_in_transaction(&transaction, "task:two", "alpha gamma", 11)
                .expect("second contribution");
            transaction.commit().expect("commit");
        }
        {
            let mut connection = database.lock().expect("database lock");
            let transaction = connection.transaction().expect("transaction");
            replace_document_in_transaction(&transaction, "task:one", "alpha delta", 12)
                .expect("incremental replace");
            transaction.commit().expect("commit");
        }
        let connection = database.lock().expect("database lock");
        let alpha: i64 = connection
            .query_row(
                "SELECT frequency FROM suggestion_terms WHERE term='alpha'",
                [],
                |row| row.get(0),
            )
            .expect("aggregate alpha");
        let beta_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM suggestion_terms WHERE term='beta'",
                [],
                |row| row.get(0),
            )
            .expect("removed term query");
        let sync_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM sync_queue", [], |row| row.get(0))
            .expect("derived index is not synced");
        assert_eq!(alpha, 2);
        assert_eq!(beta_count, 0);
        assert_eq!(sync_count, 0);
    }
}
