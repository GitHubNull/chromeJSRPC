use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use tokio::sync::{mpsc, oneshot};

use crate::error::ApiError;
use crate::protocol::{ErrorBody, FunctionInfo, InvokeOutcome};

#[derive(Debug, Clone)]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub connected_at_ms: u64,
    pub functions: Vec<FunctionInfo>,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct PendingCall {
    pub conn_id: String,
    pub tx: oneshot::Sender<InvokeOutcome>,
}

pub struct AgentHandle {
    pub info: AgentInfo,
    pub tx: mpsc::Sender<String>,
    pub close: Option<oneshot::Sender<()>>,
}

struct Inner {
    agents: Mutex<HashMap<String, AgentHandle>>,
    pending: Mutex<HashMap<String, PendingCall>>,
}

#[derive(Clone)]
pub struct AppState {
    inner: Arc<Inner>,
    pub token: Arc<String>,
    pub default_timeout_ms: u64,
    pub max_body_bytes: usize,
}

impl AppState {
    pub fn new(token: String, default_timeout_ms: u64, max_body_bytes: usize) -> Self {
        Self {
            inner: Arc::new(Inner {
                agents: Mutex::new(HashMap::new()),
                pending: Mutex::new(HashMap::new()),
            }),
            token: Arc::new(token),
            default_timeout_ms,
            max_body_bytes,
        }
    }

    /// Insert or update an agent connection (called on every `hello`).
    /// If another connection already registered the same agent id, it is closed.
    pub fn upsert_agent(
        &self,
        conn_id: &str,
        tx: mpsc::Sender<String>,
        mut info: AgentInfo,
        close: Option<oneshot::Sender<()>>,
    ) {
        let mut agents = self.inner.agents.lock().unwrap();
        let stale: Vec<String> = agents
            .iter()
            .filter(|(k, v)| k.as_str() != conn_id && v.info.id == info.id)
            .map(|(k, _)| k.clone())
            .collect();
        for key in stale {
            if let Some(mut old) = agents.remove(&key) {
                if let Some(c) = old.close.take() {
                    let _ = c.send(());
                }
            }
        }
        let prev = agents.remove(conn_id);
        let (prev_close, connected_at_ms) = match prev {
            Some(mut h) => (h.close.take(), h.info.connected_at_ms),
            None => (None, now_ms()),
        };
        info.connected_at_ms = connected_at_ms;
        agents.insert(
            conn_id.to_string(),
            AgentHandle {
                info,
                tx,
                close: close.or(prev_close),
            },
        );
    }

    /// Remove an agent connection and fail every pending call it owned.
    pub fn unregister_agent(&self, conn_id: &str, notify: bool) {
        let removed = self.inner.agents.lock().unwrap().remove(conn_id);
        if let Some(mut handle) = removed {
            handle.close.take();
        }
        let mut pending = self.inner.pending.lock().unwrap();
        let expired: Vec<String> = pending
            .iter()
            .filter(|(_, p)| p.conn_id == conn_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            if let Some(call) = pending.remove(&id) {
                if notify {
                    let _ = call.tx.send(InvokeOutcome::Err(ErrorBody::new(
                        "AGENT_DISCONNECTED",
                        "agent disconnected before returning a result",
                    )));
                }
            }
        }
    }

    pub fn add_pending(&self, id: &str, conn_id: &str) -> oneshot::Receiver<InvokeOutcome> {
        let (tx, rx) = oneshot::channel();
        self.inner.pending.lock().unwrap().insert(
            id.to_string(),
            PendingCall {
                conn_id: conn_id.to_string(),
                tx,
            },
        );
        rx
    }

    pub fn take_pending(&self, id: &str) -> Option<PendingCall> {
        self.inner.pending.lock().unwrap().remove(id)
    }

    pub fn list_agents(&self) -> Vec<AgentInfo> {
        let mut list: Vec<AgentInfo> = self
            .inner
            .agents
            .lock()
            .unwrap()
            .values()
            .map(|h| h.info.clone())
            .collect();
        list.sort_by_key(|a| a.connected_at_ms);
        list
    }

    /// Pick the agent to serve a call and return its connection id + outbound queue.
    pub fn resolve_agent(
        &self,
        requested: Option<&str>,
        function: &str,
    ) -> Result<(String, mpsc::Sender<String>), ApiError> {
        let agents = self.inner.agents.lock().unwrap();

        if let Some(req) = requested {
            let found = agents
                .iter()
                .find(|(_, h)| h.info.id == req || h.info.name == req);
            let Some((conn_id, handle)) = found else {
                return Err(ApiError::new(
                    StatusCode::NOT_FOUND,
                    "AGENT_NOT_FOUND",
                    format!("agent '{req}' is not connected"),
                ));
            };
            if !has_function(&handle.info.functions, function) {
                return Err(function_not_found(function, &handle.info));
            }
            return Ok((conn_id.clone(), handle.tx.clone()));
        }

        if agents.is_empty() {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "NO_AGENT",
                "no agent is connected",
            ));
        }

        if agents.len() == 1 {
            let (conn_id, handle) = agents.iter().next().unwrap();
            if !has_function(&handle.info.functions, function) {
                return Err(function_not_found(function, &handle.info));
            }
            return Ok((conn_id.clone(), handle.tx.clone()));
        }

        let providers: Vec<(&String, &AgentHandle)> = agents
            .iter()
            .filter(|(_, h)| has_function(&h.info.functions, function))
            .collect();
        match providers.len() {
            1 => {
                let (conn_id, handle) = providers[0];
                Ok((conn_id.clone(), handle.tx.clone()))
            }
            0 => Err(ApiError::new(
                StatusCode::NOT_FOUND,
                "FUNCTION_NOT_FOUND",
                format!("no connected agent provides function '{function}'"),
            )),
            _ => {
                let names: Vec<String> = providers
                    .iter()
                    .map(|(_, h)| format!("{}({})", h.info.name, h.info.id))
                    .collect();
                Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "AMBIGUOUS_AGENT",
                    format!(
                        "multiple agents provide function '{function}': {}; specify 'agent'",
                        names.join(", ")
                    ),
                ))
            }
        }
    }
}

fn has_function(functions: &[FunctionInfo], name: &str) -> bool {
    functions.iter().any(|f| f.name == name)
}

fn function_not_found(function: &str, agent: &AgentInfo) -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "FUNCTION_NOT_FOUND",
        format!(
            "function '{function}' is not registered on agent '{}'",
            agent.name
        ),
    )
}
