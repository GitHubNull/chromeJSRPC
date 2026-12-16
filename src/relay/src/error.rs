use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use crate::protocol::ErrorBody;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
}

impl ApiError {
    pub fn new(status: StatusCode, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.into(),
            message: message.into(),
        }
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "BAD_REQUEST", message)
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", message)
    }

    /// Build an API error from an error body reported by the extension agent.
    pub fn from_agent(body: ErrorBody) -> Self {
        let status = agent_code_status(&body.code);
        Self::new(status, body.code, body.message)
    }
}

fn agent_code_status(code: &str) -> StatusCode {
    match code {
        "FUNCTION_NOT_FOUND" | "TAB_NOT_FOUND" => StatusCode::NOT_FOUND,
        "NO_MATCHING_TAB" => StatusCode::CONFLICT,
        "TIMEOUT" => StatusCode::GATEWAY_TIMEOUT,
        "AGENT_DISCONNECTED" | "NO_AGENT" => StatusCode::SERVICE_UNAVAILABLE,
        "PAGE_ERROR" | "PAGE_SERIALIZATION" | "INVALID_CODE" | "EXECUTE_FAILED" => {
            StatusCode::UNPROCESSABLE_ENTITY
        }
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = json!({
            "ok": false,
            "error": { "code": self.code, "message": self.message }
        });
        (self.status, Json(body)).into_response()
    }
}
