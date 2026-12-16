mod common;

use std::time::{Duration, Instant};

use common::*;
use jsrpc_relay::state::AppState;
use serde_json::{json, Value};
use tokio_tungstenite::connect_async;

#[tokio::test]
async fn health_is_public() {
    let server = start_server().await;
    let (status, body) = server.get("/health", None).await;
    assert_eq!(status, 200);
    assert_eq!(body["status"], "ok");
    assert_eq!(body["agents"], 0);
    assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));
}

#[tokio::test]
async fn call_requires_valid_token() {
    let server = start_server().await;
    let (status, body) = server
        .call(json!({"function": "f", "args": []}), None)
        .await;
    assert_eq!(status, 401);
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "UNAUTHORIZED");

    let (status, body) = server
        .call(json!({"function": "f", "args": []}), Some("wrong-token"))
        .await;
    assert_eq!(status, 401);
    assert_eq!(body["error"]["code"], "UNAUTHORIZED");

    let (status, _) = server.get("/api/v1/agents", Some("wrong-token")).await;
    assert_eq!(status, 401);
}

#[tokio::test]
async fn ws_handshake_rejects_bad_token() {
    let server = start_server().await;
    let url = format!("ws://{}/ws/agent?token=nope&agent_id=a", server.addr);
    let err = connect_async(url).await.expect_err("handshake should fail");
    let text = err.to_string();
    assert!(text.contains("401") || text.to_lowercase().contains("unauthorized"), "unexpected error: {text}");
}

#[tokio::test]
async fn single_call_roundtrip() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["sum"]).await;
    server.wait_function("sum").await;

    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(addr, json!({"function": "sum", "args": [2, 3]}), Some(TOKEN)).await
    });

    let invoke = agent.recv_json().await;
    assert_eq!(invoke["type"], "invoke");
    assert_eq!(invoke["function"], "sum");
    assert_eq!(invoke["args"], json!([2, 3]));
    assert!(invoke.get("items").is_none());
    assert_eq!(invoke["tab_id"], Value::Null);
    assert_eq!(invoke["timeout_ms"], 5000);
    let id = invoke["id"].as_str().unwrap().to_string();

    agent
        .send(json!({"type": "result", "id": id, "ok": true, "result": 5}))
        .await;

    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(body["ok"], true);
    assert_eq!(body["result"], 5);
    assert!(body["elapsed_ms"].is_u64());
}

#[tokio::test]
async fn batch_call_roundtrip_and_error_passthrough() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["enc"]).await;
    server.wait_function("enc").await;

    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(
            addr,
            json!({"function": "enc", "items": [["a"], ["b"]], "timeout_ms": 1500, "tab_id": 42}),
            Some(TOKEN),
        )
        .await
    });

    let invoke = agent.recv_json().await;
    assert_eq!(invoke["type"], "invoke");
    assert_eq!(invoke["items"], json!([["a"], ["b"]]));
    assert!(invoke.get("args").is_none());
    assert_eq!(invoke["tab_id"], 42);
    assert_eq!(invoke["timeout_ms"], 1500);
    let id = invoke["id"].as_str().unwrap().to_string();

    let results = json!([
        {"ok": true, "value": "A"},
        {"ok": false, "error": {"code": "PAGE_ERROR", "message": "boom"}}
    ]);
    agent
        .send(json!({"type": "result", "id": id, "ok": true, "results": results}))
        .await;

    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(body["ok"], true);
    assert_eq!(body["results"], results);
}

#[tokio::test]
async fn agent_error_maps_to_http_status() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["enc"]).await;
    server.wait_function("enc").await;

    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(addr, json!({"function": "enc", "args": []}), Some(TOKEN)).await
    });
    let invoke = agent.recv_json().await;
    let id = invoke["id"].as_str().unwrap().to_string();
    agent
        .send(json!({
            "type": "result", "id": id, "ok": false,
            "error": {"code": "NO_MATCHING_TAB", "message": "no tab matches"}
        }))
        .await;

    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 409);
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "NO_MATCHING_TAB");
    assert_eq!(body["error"]["message"], "no tab matches");
}

#[tokio::test]
async fn bad_requests_return_json_envelopes() {
    let server = start_server().await;

    let (status, body) = server
        .call(json!({"function": "f", "args": [], "items": [[]]}), Some(TOKEN))
        .await;
    assert_eq!(status, 400);
    assert_eq!(body["error"]["code"], "BAD_REQUEST");

    let (status, body) = server.call(json!({"args": []}), Some(TOKEN)).await;
    assert_eq!(status, 400);
    assert_eq!(body["error"]["code"], "BAD_REQUEST");

    let client = reqwest::Client::new();
    let resp = client
        .post(format!("http://{}/api/v1/call", server.addr))
        .bearer_auth(TOKEN)
        .body("not json")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status().as_u16(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["error"]["code"], "BAD_REQUEST");
}

#[tokio::test]
async fn no_agent_returns_503() {
    let server = start_server().await;
    let (status, body) = server.call_default(json!({"function": "f", "args": []})).await;
    assert_eq!(status, 503);
    assert_eq!(body["error"]["code"], "NO_AGENT");
}

#[tokio::test]
async fn function_not_found_is_checked_against_hello() {
    let server = start_server().await;
    let _agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["sum"]).await;
    server.wait_function("sum").await;

    let (status, body) = server.call_default(json!({"function": "missing", "args": []})).await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "FUNCTION_NOT_FOUND");

    let (status, body) = server
        .call(json!({"function": "sum", "args": [], "agent": "ghost"}), Some(TOKEN))
        .await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "AGENT_NOT_FOUND");
}

#[tokio::test]
async fn routing_by_function_and_ambiguity() {
    let server = start_server().await;
    let mut a = FakeAgent::connect(&server, "agent-a", "alpha", &["fa"]).await;
    let mut b = FakeAgent::connect(&server, "agent-b", "beta", &["fb"]).await;
    server.wait_agents(2).await;

    // Routed to agent-b by function name, addressed by name.
    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(addr, json!({"function": "fb", "args": [1]}), Some(TOKEN)).await
    });
    let invoke = b.recv_json().await;
    assert_eq!(invoke["function"], "fb");
    b.send(json!({"type": "result", "id": invoke["id"], "ok": true, "result": "B"}))
        .await;
    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(body["result"], "B");

    // Explicit agent id routes even if function lives on another agent's list.
    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(
            addr,
            json!({"function": "fa", "args": [], "agent": "agent-a"}),
            Some(TOKEN),
        )
        .await
    });
    let invoke = a.recv_json().await;
    a.send(json!({"type": "result", "id": invoke["id"], "ok": true, "result": "A"}))
        .await;
    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(body["result"], "A");

    // Both agents now declare "shared" -> ambiguity.
    a.send_hello("agent-a", "alpha", &["fa", "shared"]).await;
    b.send_hello("agent-b", "beta", &["fb", "shared"]).await;
    server.wait_function("shared").await;
    let (status, body) = server.call_default(json!({"function": "shared", "args": []})).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "AMBIGUOUS_AGENT");

    // Explicit agent breaks the tie.
    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(
            addr,
            json!({"function": "shared", "args": [], "agent": "beta"}),
            Some(TOKEN),
        )
        .await
    });
    let invoke = b.recv_json().await;
    b.send(json!({"type": "result", "id": invoke["id"], "ok": true, "result": "tie"}))
        .await;
    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(body["result"], "tie");
}

#[tokio::test]
async fn hello_update_refreshes_functions() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["old"]).await;
    server.wait_function("old").await;

    agent.send_hello("agent-1", "chrome-a", &["new"]).await;
    server.wait_function("new").await;
    let (_, body) = server.get("/api/v1/agents", Some(TOKEN)).await;
    let names: Vec<&str> = body["agents"][0]["functions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["new"]);

    let (status, body) = server.call_default(json!({"function": "old", "args": []})).await;
    assert_eq!(status, 404);
    assert_eq!(body["error"]["code"], "FUNCTION_NOT_FOUND");
}

#[tokio::test]
async fn timeout_returns_504() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["slow"]).await;
    server.wait_function("slow").await;

    let started = Instant::now();
    let (status, body) = server
        .call_default(json!({"function": "slow", "args": [], "timeout_ms": 200}))
        .await;
    let elapsed = started.elapsed();
    assert_eq!(status, 504);
    assert_eq!(body["error"]["code"], "TIMEOUT");
    assert!(elapsed >= Duration::from_millis(180), "too fast: {elapsed:?}");
    assert!(elapsed < Duration::from_secs(3), "too slow: {elapsed:?}");

    // Late result must not break the relay.
    let invoke = agent.recv_json().await;
    let id = invoke["id"].as_str().unwrap().to_string();
    agent
        .send(json!({"type": "result", "id": id, "ok": true, "result": 1}))
        .await;
    let (status, _) = server.get("/health", None).await;
    assert_eq!(status, 200);
}

#[tokio::test]
async fn agent_disconnect_fails_pending_call() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["enc"]).await;
    server.wait_function("enc").await;

    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(addr, json!({"function": "enc", "args": []}), Some(TOKEN)).await
    });
    let invoke = agent.recv_json().await;
    assert_eq!(invoke["type"], "invoke");
    agent.close().await;

    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 503);
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "AGENT_DISCONNECTED");
    server.wait_agents(0).await;
}

#[tokio::test]
async fn ping_gets_pong() {
    let server = start_server().await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["f"]).await;
    agent.send(json!({"type": "ping"})).await;
    let pong = agent.recv_json().await;
    assert_eq!(pong["type"], "pong");
}

#[tokio::test]
async fn default_timeout_and_body_limit_are_applied() {
    let state = AppState::new(TOKEN.to_string(), 300, 1024);
    let server = start_server_with(state).await;
    let mut agent = FakeAgent::connect(&server, "agent-1", "chrome-a", &["slow", "big"]).await;
    server.wait_function("slow").await;

    let addr = server.addr;
    let call_task = tokio::spawn(async move {
        http_post_call(addr, json!({"function": "slow", "args": []}), Some(TOKEN)).await
    });
    let invoke = agent.recv_json().await;
    assert_eq!(invoke["timeout_ms"], 300);
    let (status, body) = call_task.await.unwrap();
    assert_eq!(status, 504);
    assert_eq!(body["error"]["code"], "TIMEOUT");

    // Body exceeding max_body_bytes is rejected by the server.
    let client = reqwest::Client::new();
    let huge = json!({"function": "big", "args": ["x".repeat(4096)]});
    let resp = client
        .post(format!("http://{}/api/v1/call", server.addr))
        .bearer_auth(TOKEN)
        .json(&huge)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status().as_u16(), 413);
}
