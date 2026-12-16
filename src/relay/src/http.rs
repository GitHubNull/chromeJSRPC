use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::DefaultBodyLimit;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Serialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::agent_ws;
use crate::error::ApiError;
use crate::protocol::{CallRequest, RelayMessage};
use crate::state::AppState;

pub fn router(state: AppState) -> Router {
    let max_body = state.max_body_bytes;
    Router::new()
        .route("/health", get(health))
        .route("/api/v1/agents", get(list_agents))
        .route("/api/v1/call", post(call))
        .route("/ws/agent", get(agent_ws::ws_handler))
        .layer(DefaultBodyLimit::max(max_body))
        .with_state(state)
}

fn check_auth(headers: &HeaderMap, state: &AppState) -> Result<(), ApiError> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    let Some(raw) = raw else {
        return Err(ApiError::unauthorized("missing Authorization header"));
    };
    let Some(token) = raw.strip_prefix("Bearer ") else {
        return Err(ApiError::unauthorized(
            "expected 'Authorization: Bearer <token>'",
        ));
    };
    if token.trim() == state.token.as_str() {
        Ok(())
    } else {
        Err(ApiError::unauthorized("invalid token"))
    }
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "agents": state.list_agents().len(),
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

#[derive(Serialize)]
struct AgentView {
    id: String,
    name: String,
    version: String,
    connected_at_ms: u64,
    functions: Vec<crate::protocol::FunctionInfo>,
}

#[derive(Serialize)]
struct AgentsResponse {
    agents: Vec<AgentView>,
}

async fn list_agents(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<AgentsResponse>, ApiError> {
    check_auth(&headers, &state)?;
    let agents = state
        .list_agents()
        .into_iter()
        .map(|a| AgentView {
            id: a.id,
            name: a.name,
            version: a.version,
            connected_at_ms: a.connected_at_ms,
            functions: a.functions,
        })
        .collect();
    Ok(Json(AgentsResponse { agents }))
}

async fn call(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    check_auth(&headers, &state)?;
    let req: CallRequest = serde_json::from_slice(&body)
        .map_err(|e| ApiError::bad_request(format!("invalid JSON body: {e}")))?;

    let function = req.function.trim().to_string();
    if function.is_empty() {
        return Err(ApiError::bad_request("'function' is required"));
    }
    if req.args.is_some() && req.items.is_some() {
        return Err(ApiError::bad_request(
            "provide either 'args' or 'items', not both",
        ));
    }
    let is_batch = req.items.is_some();
    let (conn_id, agent_tx) = state.resolve_agent(req.agent.as_deref(), &function)?;

    let timeout_ms = req.timeout_ms.unwrap_or(state.default_timeout_ms).max(1);
    let call_id = Uuid::new_v4().to_string();
    let rx = state.add_pending(&call_id, &conn_id);

    let msg = RelayMessage::Invoke {
        id: call_id.clone(),
        function,
        args: if is_batch {
            None
        } else {
            Some(req.args.unwrap_or_default())
        },
        items: if is_batch { req.items } else { None },
        tab_id: req.tab_id,
        timeout_ms,
    };
    let payload = serde_json::to_string(&msg)
        .map_err(|e| ApiError::internal(format!("failed to encode invoke: {e}")))?;

    let started = Instant::now();
    if agent_tx.send(payload).await.is_err() {
        state.take_pending(&call_id);
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AGENT_DISCONNECTED",
            "agent connection is closed",
        ));
    }

    let waited = tokio::time::timeout(Duration::from_millis(timeout_ms), rx).await;
    let elapsed_ms = started.elapsed().as_millis() as u64;

    match waited {
        Ok(Ok(crate::protocol::InvokeOutcome::Ok { result, results })) => {
            let body = if is_batch {
                json!({
                    "ok": true,
                    "results": results.unwrap_or_else(|| json!([])),
                    "elapsed_ms": elapsed_ms,
                })
            } else {
                json!({
                    "ok": true,
                    "result": result.unwrap_or(Value::Null),
                    "elapsed_ms": elapsed_ms,
                })
            };
            Ok(Json(body).into_response())
        }
        Ok(Ok(crate::protocol::InvokeOutcome::Err(err))) => Err(ApiError::from_agent(err)),
        Ok(Err(_)) => {
            state.take_pending(&call_id);
            Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "AGENT_DISCONNECTED",
                "agent disconnected before returning a result",
            ))
        }
        Err(_) => {
            state.take_pending(&call_id);
            Err(ApiError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "TIMEOUT",
                format!("call timed out after {timeout_ms} ms"),
            ))
        }
    }
}
