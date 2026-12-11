use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncOperation {
    pub op_id: String,
    pub entity: String,
    pub entity_id: String,
    pub operation: String,
    pub payload: String,
    pub created_at: i64,
}

pub trait SyncProvider: Send + Sync {
    type Error: std::error::Error + Send + Sync + 'static;

    fn push(&self, operations: &[SyncOperation]) -> Result<(), Self::Error>;
}
