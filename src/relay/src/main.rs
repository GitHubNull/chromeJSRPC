use clap::Parser;
use jsrpc_relay::config::Cli;
use jsrpc_relay::state::AppState;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    init_tracing();

    let (token, generated) = cli.resolve_token();
    let state = AppState::new(
        token.clone(),
        cli.call_timeout_ms,
        cli.max_body_mb.saturating_mul(1024 * 1024),
    );

    let listener = match tokio::net::TcpListener::bind(&cli.listen).await {
        Ok(l) => l,
        Err(err) => {
            eprintln!("failed to bind {}: {err}", cli.listen);
            std::process::exit(1);
        }
    };
    let local = listener
        .local_addr()
        .map(|a| a.to_string())
        .unwrap_or_else(|_| cli.listen.clone());

    tracing::info!("jsrpc-relay listening on http://{local}");
    tracing::info!("agent websocket endpoint: ws://{local}/ws/agent");
    if generated {
        tracing::warn!("no token configured; generated token (use this for agents/SDK): {token}");
    } else {
        tracing::info!("token authentication enabled");
    }

    let app = jsrpc_relay::build_app(state);
    if let Err(err) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        eprintln!("server error: {err}");
        std::process::exit(1);
    }
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .init();
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("shutting down");
}
