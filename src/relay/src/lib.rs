pub mod agent_ws;
pub mod config;
pub mod error;
pub mod http;
pub mod protocol;
pub mod state;

pub use state::AppState;

/// Build the full relay router (HTTP API + agent WebSocket).
pub fn build_app(state: AppState) -> axum::Router {
    http::router(state)
}
