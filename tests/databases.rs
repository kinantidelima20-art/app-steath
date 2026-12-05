use laravel::hash;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::models::{DatabaseInstance, Node, Project, Service, User};
use app::platform::secrets;

async fn owner(email: &str) -> laravel::Result<User> {
    create!(User {
        id: laravel::str::uuid().to_string(),
        name: "Taylor",
        email: email.to_string(),
        username: Some(email.replace(['@', '.'], "-")),
        display_username: None,
        image: None,
        platform_admin: false,
        password: Some(hash::make("secret123").await?),
        remember_token: None,
    })
    .await
}

async fn node() -> laravel::Result<Node> {
    create!(Node {
        id: laravel::str::uuid().to_string(),
        name: "node-1",
        base_url: "http://agent:8081".to_owned(),
        token_hash: "hash".to_owned(),
        status: "healthy".to_owned(),
        last_seen_at: Some(laravel::time::Timestamp::now()),
        capacity: json!({}),
    })
    .await
}

async fn project(app: &Application, user: &User) -> laravel::Result<Project> {
    app.post("/dashboard/projects")
        .acting_as(user)
        .form([("name", "Alpha")])
        .await
        .assert_status(302);

    let user_id = &user.id;
    let organization_id = laravel::db::query!(r#"SELECT "organizationId" FROM "member" WHERE "userId" = {user_id}"#)
        .scalar::<String>()
        .await?
        .unwrap_or_default();

    Project::first_where(Project::organization_id.eq(&organization_id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Project exists"))
}

fn agent() -> client::HttpFake {
    client::fake().with("*", |request: &client::Request| {
        let url = request.url();

        if request.method().as_str() == "DELETE" {
            json!({ "databaseId": "ignored", "removed": true })
        } else if url.contains("/rotate") {
            json!({
                "databaseId": "ignored",
                "status": "running",
                "storageLimitMb": 1024,
                "usageMb": 0,
                "healthy": true
            })
        } else if url.contains("/v1/databases/") {
            json!({
                "databaseId": "ignored",
                "status": "running",
                "storageLimitMb": 1024,
                "usageMb": 12,
                "healthy": true
            })
        } else {
            json!({})
        }
    })
}

#[laravel::test]
async fn creates_a_running_database_and_bumps_every_service(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;

    app.post(format!("/dashboard/projects/{}/services", project.id))
        .acting_as(&owner)
        .form([("name", "api"), ("repo_url", "https://github.com/acme/api")])
        .await
        .assert_status(302);
    let service = Service::first_where(Service::project_id.eq(&project.id))
        .await?
        .expect("the Service exists");
    let revision = service.env_revision;

    let http = agent();

    app.post(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("engine", "postgres"), ("storage_limit_mb", "1024")])
        .await
        .assert_status(302);

    let database = DatabaseInstance::first_where(DatabaseInstance::project_id.eq(&project.id))
        .await?
        .expect("the Database exists");
    assert_eq!(database.engine, "postgres");
    assert_eq!(database.status, "running");
    assert_eq!(
        secrets::decrypt(&database.encrypted_password)?.len(),
        64,
        "the stored password is 32 random bytes as hex"
    );
    assert!(
        Service::find(service.id.clone())
            .await?
            .expect("the Service exists")
            .env_revision
            > revision
    );

    http.assert_sent_count(2);
    Ok(())
}

#[laravel::test]
async fn removes_the_row_when_the_agent_cannot_provision(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;

    let _http = client::fake().with("*", |_request: &client::Request| json!({ "error": "down" }));

    app.post(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("engine", "postgres")])
        .await
        .assert_status(502);

    assert!(
        DatabaseInstance::first_where(DatabaseInstance::project_id.eq(&project.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn rotates_credentials_and_records_audit_without_the_value(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("engine", "postgres")])
        .await
        .assert_status(302);

    let before = DatabaseInstance::first_where(DatabaseInstance::project_id.eq(&project.id))
        .await?
        .expect("the Database exists")
        .encrypted_password;

    app.post(format!("/dashboard/projects/{}/database/rotate", project.id))
        .acting_as(&owner)
        .await
        .assert_status(302);

    let after = DatabaseInstance::first_where(DatabaseInstance::project_id.eq(&project.id))
        .await?
        .expect("the Database exists")
        .encrypted_password;
    assert_ne!(before, after);

    assert_eq!(
        app::models::AuditEvent::query()
            .filter(app::models::AuditEvent::action.eq("database.credentials_rotated"))
            .count()
            .await?,
        1
    );

    Ok(())
}

#[laravel::test]
async fn deletes_the_database_after_matching_the_project_name(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("engine", "postgres")])
        .await
        .assert_status(302);

    app.delete(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("confirmation", "wrong")])
        .await
        .assert_status(422);

    app.delete(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("confirmation", "Alpha")])
        .await
        .assert_status(302);

    assert!(
        DatabaseInstance::first_where(DatabaseInstance::project_id.eq(&project.id))
            .await?
            .is_none()
    );

    Ok(())
}

#[laravel::test]
async fn the_database_page_lists_the_organization_databases(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let _http = agent();

    app.post(format!("/dashboard/projects/{}/database", project.id))
        .acting_as(&owner)
        .form([("engine", "postgres")])
        .await
        .assert_status(302);

    app.get("/dashboard/databases")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Databases/Index")
        .has_count("databases", 1);

    Ok(())
}

/// Creates a Database while the Agent answers normally, then returns its row.
async fn running_database(app: &Application, owner: &User, project_id: &str) -> laravel::Result<DatabaseInstance> {
    let http = agent();

    app.post(format!("/dashboard/projects/{project_id}/database"))
        .acting_as(owner)
        .form([("engine", "postgres")])
        .await
        .assert_status(302);

    drop(http);

    DatabaseInstance::first_where(DatabaseInstance::project_id.eq(project_id))
        .await?
        .ok_or_else(|| laravel::Error::msg("the Database exists"))
}

#[laravel::test]
async fn reading_a_project_does_not_persist_a_status_from_an_unreachable_node(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    let node = node().await?;
    let project = project(&app, &owner).await?;
    let database = running_database(&app, &owner, &project.id).await?;
    assert_eq!(database.status, "running");

    // Three missed heartbeats make the node unhealthy, so the Database status is
    // unknown. Reading the page must not turn that into a stored `stopped`.
    let node_id = &node.id;
    laravel::db::query!(r#"UPDATE "node" SET "lastSeenAt" = now() - interval '10 minutes' WHERE "id" = {node_id}"#)
        .update()
        .await?;

    app.get(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .await
        .assert_ok();

    let database = DatabaseInstance::find(database.id)
        .await?
        .expect("the Database still exists");
    assert_eq!(database.status, "running");

    Ok(())
}

#[laravel::test]
async fn reading_a_project_does_not_fail_the_database_on_a_404(app: Application) -> laravel::Result<()> {
    let owner = owner("owner@example.com").await?;
    node().await?;
    let project = project(&app, &owner).await?;
    let database = running_database(&app, &owner, &project.id).await?;

    // The Agent answers 404 when the shared server container cannot be inspected,
    // which says nothing about this tenant's Database.
    let _http = client::fake().with(
        "/v1/databases/*",
        client::response().status(404).json(json!({ "error": "not_found" })),
    );

    app.get(format!("/dashboard/projects/{}", project.id))
        .acting_as(&owner)
        .await
        .assert_ok();

    let database = DatabaseInstance::find(database.id)
        .await?
        .expect("the Database still exists");
    assert_eq!(database.status, "running");

    Ok(())
}
