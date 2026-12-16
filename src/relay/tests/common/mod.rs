#![allow(dead_code)]

use std::net::SocketAddr;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use jsrpc_relay::state::AppState;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

pub const TOKEN: &str = "test-token-123";

pub struct TestServer {
    pub addr: SocketAddr,
    pub token: String,
}

pub async fn start_server() -> TestServer {
    start_server_with(AppState::new(TOKEN.to_string(), 5_000, 8 * 1024 * 1024)).await
}

pub async fn start_server_with(state: AppState) -> TestServer {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = jsrpc_relay::build_app(state);
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    TestServer {
        addr,
        token: TOKEN.to_string(),
    }
}

impl TestServer {
    pub async fn get(&self, path: &str, token: Option<&str>) -> (u16, Value) {
        http_get(self.addr, path, token).await
    }

    pub async fn call(&self, body: Value, token: Option<&str>) -> (u16, Value) {
        http_post_call(self.addr, body, token).await
    }

    pub async fn call_default(&self, body: Value) -> (u16, Value) {
        http_post_call(self.addr, body, Some(TOKEN)).await
    }

    /// Wait until /api/v1/agents reports exactly `expected` agents.
    pub async fn wait_agents(&self, expected: usize) {
        for _ in 0..150 {
            let (status, body) = self.get("/api/v1/agents", Some(TOKEN)).await;
            let count = body["agents"].as_array().map(|a| a.len()).unwrap_or(0);
            if status == 200 && count == expected {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("agents did not reach {expected}");
    }

    /// Wait until the single agent's function list contains `function`.
    pub async fn wait_function(&self, function: &str) {
        for _ in 0..150 {
            let (_, body) = self.get("/api/v1/agents", Some(TOKEN)).await;
            let found = body["agents"]
                .as_array()
                .map(|agents| {
                    agents.iter().any(|a| {
                        a["functions"]
                            .as_array()
                            .map(|fns| fns.iter().any(|f| f["name"] == function))
                            .unwrap_or(false)
                    })
                })
                .unwrap_or(false);
            if found {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("function {function} never appeared");
    }
}

pub async fn http_get(addr: SocketAddr, path: &str, token: Option<&str>) -> (u16, Value) {
    let client = reqwest::Client::new();
    let mut req = client.get(format!("http://{addr}{path}"));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    let resp = req.send().await.expect("http get failed");
    let status = resp.status().as_u16();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    (status, body)
}

pub async fn http_post_call(addr: SocketAddr, body: Value, token: Option<&str>) -> (u16, Value) {
    let client = reqwest::Client::new();
    let mut req = client
        .post(format!("http://{addr}/api/v1/call"))
        .json(&body);
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    let resp = req.send().await.expect("http post failed");
    let status = resp.status().as_u16();
    let parsed: Value = resp.json().await.unwrap_or(Value::Null);
    (status, parsed)
}

pub struct FakeAgent {
    pub ws: WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>,
}

impl FakeAgent {
    pub async fn connect(
        server: &TestServer,
        id: &str,
        name: &str,
        functions: &[&str],
    ) -> Self {
        let query = format!(
            "token={}&agent_id={}&name={}&version=0.1.0-test",
            server.token, id, name
        );
        let url = format!("ws://{}/ws/agent?{}", server.addr, query);
        let (ws, _) = connect_async(url).await.expect("ws connect failed");
        let mut agent = Self { ws };
        agent.send_hello(id, name, functions).await;
        agent
    }

    pub async fn send_hello(&mut self, id: &str, name: &str, functions: &[&str]) {
        let fns: Vec<Value> = functions
            .iter()
            .map(|n| json!({"name": n, "description": "test function", "url_pattern": "https://example.com/*"}))
            .collect();
        self.send(json!({
            "type": "hello",
            "agent_id": id,
            "name": name,
            "version": "0.1.0-test",
            "functions": fns,
        }))
        .await;
    }

    pub async fn send(&mut self, value: Value) {
        self.ws
            .send(Message::Text(value.to_string().into()))
            .await
            .expect("ws send failed");
    }

    pub async fn recv_json(&mut self) -> Value {
        loop {
            let next = tokio::time::timeout(Duration::from_secs(5), self.ws.next())
                .await
                .expect("ws recv timeout");
            let msg = next.expect("ws stream ended").expect("ws error");
            if let Message::Text(text) = msg {
                return serde_json::from_str(&text).expect("bad json from relay");
            }
        }
    }

    pub async fn close(mut self) {
        let _ = self.ws.close(None).await;
    }
}
