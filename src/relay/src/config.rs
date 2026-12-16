use clap::Parser;
use uuid::Uuid;

#[derive(Parser, Debug, Clone)]
#[command(
    name = "jsrpc-relay",
    version,
    about = "Relay service for chromeJSRPC: forwards HTTP calls to browser extension agents over WebSocket"
)]
pub struct Cli {
    /// Address to listen on, e.g. 0.0.0.0:8899
    #[arg(long, env = "JSRPC_LISTEN", default_value = "0.0.0.0:8899")]
    pub listen: String,

    /// Shared bearer token. Falls back to $JSRPC_TOKEN; when absent a random token is generated and printed.
    #[arg(long, env = "JSRPC_TOKEN", hide_env_values = true)]
    pub token: Option<String>,

    /// Default call timeout in milliseconds when a request does not set timeout_ms.
    #[arg(long, env = "JSRPC_CALL_TIMEOUT_MS", default_value_t = 30_000)]
    pub call_timeout_ms: u64,

    /// Maximum accepted HTTP request body size in megabytes.
    #[arg(long, env = "JSRPC_MAX_BODY_MB", default_value_t = 64)]
    pub max_body_mb: usize,
}

impl Cli {
    /// Returns (token, generated). A random token is generated when none was configured.
    pub fn resolve_token(&self) -> (String, bool) {
        match self
            .token
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
        {
            Some(t) => (t.to_string(), false),
            None => (
                format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
                true,
            ),
        }
    }
}
