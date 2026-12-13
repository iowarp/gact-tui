//! Ask the local controller to stop only this Desktop's remote launches before
//! closing its SSH bridges. Service drivers and ownership checks stay in CLIO.

use std::time::Duration;

pub struct DesktopDeploymentOwner(pub String);

#[tauri::command]
pub fn desktop_deployment_owner(owner: tauri::State<'_, DesktopDeploymentOwner>) -> String {
    owner.0.clone()
}

pub fn stop_remote_agents(
    base_url: &str,
    bearer_token: &str,
    desktop_id: &str,
) -> Result<(), String> {
    if base_url.is_empty() || bearer_token.is_empty() {
        return Ok(());
    }
    let endpoint = format!(
        "{}/v1/infrastructure/desktop-exit",
        base_url.trim_end_matches('/')
    );
    let body = serde_json::json!({"desktop_id": desktop_id}).to_string();
    let response = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(2))
        .timeout_read(Duration::from_secs(180))
        .build()
        .post(&endpoint)
        .set("Authorization", &format!("Bearer {bearer_token}"))
        .set("Content-Type", "application/json")
        .send_string(&body);
    match response {
        // An older controller has no ownership records to clean up.
        Err(ureq::Error::Status(404, _)) => Ok(()),
        Err(error) => Err(format!("Remote agent shutdown failed: {error}")),
        Ok(response) => {
            let text = response.into_string().map_err(|error| error.to_string())?;
            let result: serde_json::Value =
                serde_json::from_str(&text).map_err(|error| error.to_string())?;
            match result.get("failures").and_then(|value| value.as_array()) {
                Some(failures) if failures.is_empty() => Ok(()),
                _ => Err(format!("Remote agent shutdown incomplete: {text}")),
            }
        }
    }
}
