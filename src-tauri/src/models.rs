use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub position: i64,
    pub is_default: bool,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Note {
    pub id: String,
    pub profile_id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Task {
    pub id: String,
    pub note_id: String,
    pub text: String,
    pub done: bool,
    pub done_at: Option<i64>,
    pub priority: i32,
    pub position: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}
