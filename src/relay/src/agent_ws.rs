use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use crate::protocol::{
    AgentMessage, AgentQuery, ErrorBody, InvokeOutcome, RelayMessage,
};
use crate::state::{AgentInfo, AppState};

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<AgentQuery>,
    State(state): State<AppState>,
) -> Response {
    if query.token != *state.token {
        return (StatusCode::UNAUTHORIZED, "unauthorized: invalid token").into_response();
    }
    ws.on_upgrade(move |socket| handle_socket(socket, state, query))
}

async fn handle_socket(socket: WebSocket, state: AppState, query: AgentQuery) {
    let conn_id = Uuid::new_v4().to_string();
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::channel::<String>(128);
    let (close_tx, mut close_rx) = oneshot::channel::<()>();

    let mut writer = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut close_rx => {
                    let _ = sink.send(Message::Close(None)).await;
                    break;
                }
                msg = rx.recv() => match msg {
                    Some(text) => {
                        if sink.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    None => {
                        let _ = sink.close().await;
                        break;
                    }
                },
            }
        }
    });

    let mut close_slot = Some(close_tx);
    tracing::debug!(%conn_id, "agent socket connected");

    while let Some(next) = stream.next().await {
        let msg = match next {
            Ok(m) => m,
            Err(err) => {
                tracing::debug!(%conn_id, error = %err, "agent socket read error");
                break;
            }
        };
        match msg {
            Message::Text(text) => {
                handle_text(&state, &conn_id, &query, &tx, text.as_str(), &mut close_slot);
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) => {}
        }
    }

    state.unregister_agent(&conn_id, true);
    drop(tx);
    drop(close_slot);
    if tokio::time::timeout(Duration::from_secs(1), &mut writer)
        .await
        .is_err()
    {
        writer.abort();
    }
    tracing::debug!(%conn_id, "agent socket closed");
}

fn handle_text(
    state: &AppState,
    conn_id: &str,
    query: &AgentQuery,
    tx: &mpsc::Sender<String>,
    text: &str,
    close_slot: &mut Option<oneshot::Sender<()>>,
) {
    let parsed: AgentMessage = match serde_json::from_str(text) {
        Ok(m) => m,
        Err(err) => {
            tracing::warn!(%conn_id, error = %err, "invalid agent message ignored");
            return;
        }
    };

    match parsed {
        AgentMessage::Hello {
            agent_id,
            name,
            version,
            functions,
        } => {
            let info = AgentInfo {
                id: agent_id
                    .or_else(|| query.agent_id.clone())
                    .unwrap_or_else(|| conn_id.to_string()),
                name: name
                    .or_else(|| query.name.clone())
                    .unwrap_or_else(|| "agent".to_string()),
                version: version
                    .or_else(|| query.version.clone())
                    .unwrap_or_else(|| "0.0.0".to_string()),
                connected_at_ms: 0,
                functions,
            };
            tracing::info!(
                agent_id = %info.id,
                name = %info.name,
                functions = info.functions.len(),
                "agent hello"
            );
            state.upsert_agent(conn_id, tx.clone(), info, close_slot.take());
        }
        AgentMessage::Result {
            id,
            ok,
            result,
            results,
            error,
        } => {
            let Some(pending) = state.take_pending(&id) else {
                tracing::warn!(call_id = %id, "result for unknown or expired call");
                return;
            };
            let outcome = if ok {
                InvokeOutcome::Ok { result, results }
            } else {
                InvokeOutcome::Err(error.unwrap_or_else(|| {
                    ErrorBody::new("PAGE_ERROR", "agent reported failure without details")
                }))
            };
            let _ = pending.tx.send(outcome);
        }
        AgentMessage::Ping => {
            if let Ok(pong) = serde_json::to_string(&RelayMessage::Pong) {
                let _ = tx.try_send(pong);
            }
        }
    }
}
