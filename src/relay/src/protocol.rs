use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ErrorBody {
    pub code: String,
    pub message: String,
}

impl ErrorBody {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

/// HTTP `POST /api/v1/call` request body.
#[derive(Debug, Default, Deserialize)]
pub struct CallRequest {
    #[serde(default)]
    pub function: String,
    #[serde(default)]
    pub args: Option<Vec<Value>>,
    #[serde(default)]
    pub items: Option<Vec<Vec<Value>>>,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub tab_id: Option<i64>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionInfo {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub url_pattern: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentDesc {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub functions: Vec<FunctionInfo>,
}

/// Messages sent by the extension agent over the WebSocket.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentMessage {
    Hello {
        #[serde(default)]
        agent_id: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        version: Option<String>,
        #[serde(default)]
        functions: Vec<FunctionInfo>,
    },
    Result {
        id: String,
        #[serde(default)]
        ok: bool,
        #[serde(default)]
        result: Option<Value>,
        #[serde(default)]
        results: Option<Value>,
        #[serde(default)]
        error: Option<ErrorBody>,
    },
    Ping,
}

/// Messages sent by the relay to the extension agent.
#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RelayMessage {
    Invoke {
        id: String,
        function: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        args: Option<Vec<Value>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        items: Option<Vec<Vec<Value>>>,
        tab_id: Option<i64>,
        timeout_ms: u64,
    },
    Pong,
}

/// Outcome of one invoke, delivered from the agent session to the HTTP handler.
#[derive(Debug)]
pub enum InvokeOutcome {
    Ok {
        result: Option<Value>,
        results: Option<Value>,
    },
    Err(ErrorBody),
}

/// WebSocket query parameters for `/ws/agent`.
#[derive(Debug, Default, Deserialize)]
pub struct AgentQuery {
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
}
