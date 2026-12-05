use laravel::db::{self, col};
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::{DatabaseInstance, Project};
use crate::platform::audit;
use crate::platform::node_agent;
use crate::platform::nodes;
use crate::platform::quota;
use crate::platform::slug::{MAX_SLUG_LENGTH, slugify};

const MAX_NAME_LENGTH: usize = 80;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub service_count: i64,
    pub database_count: i64,
    pub database_engine: Option<String>,
    pub status: &'static str,
    pub created_at: laravel::time::Timestamp,
    pub updated_at: laravel::time::Timestamp,
}

pub fn validate_name(value: &str) -> laravel::Result<String> {
    let name = value.trim();
    if name.is_empty() {
        return Err(invalid("Nama Project wajib diisi."));
    }
    if name.chars().count() > MAX_NAME_LENGTH {
        return Err(invalid(format!("Nama Project maksimal {MAX_NAME_LENGTH} karakter.")));
    }
    Ok(name.to_owned())
}

pub fn validate_slug(value: Option<&str>, fallback_name: &str) -> laravel::Result<String> {
    let slug = match value.map(str::trim).filter(|slug| !slug.is_empty()) {
        Some(slug) => slug.to_lowercase(),
        None => slugify(fallback_name),
    };

    if slug.is_empty() {
        return Err(invalid(
            "Slug Project wajib diisi dan harus mengandung huruf atau angka.",
        ));
    }

    if slug.len() > MAX_SLUG_LENGTH
        || !slug
            .split('-')
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
        || slug.starts_with('-')
        || slug.ends_with('-')
    {
        return Err(invalid(format!(
            "Slug Project harus huruf kecil, angka, dan satu tanda hubung, maksimal {MAX_SLUG_LENGTH} karakter."
        )));
    }

    Ok(slug)
}

fn invalid(message: impl Into<String>) -> laravel::Error {
    laravel::Error::from(InvalidInput(message.into()))
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(422)]
pub struct InvalidInput(pub String);

async fn summarize(project: Project) -> laravel::Result<ProjectSummary> {
    let service_count = db::table("service")
        .filter(col("projectId").eq(&project.id) & col("previewOfServiceId").is_null())
        .count()
        .await? as i64;

    let databases = DatabaseInstance::query()
        .filter(DatabaseInstance::project_id.eq(&project.id))
        .get()
        .await?;

    Ok(ProjectSummary {
        id: project.id,
        name: project.name,
        slug: project.slug,
        service_count,
        database_count: databases.len() as i64,
        database_engine: databases.first().map(|database| database.engine.clone()),
        status: if service_count == 0 && databases.is_empty() {
            "empty"
        } else {
            "active"
        },
        created_at: project.created_at,
        updated_at: project.updated_at,
    })
}

pub async fn list(organization_id: &str) -> laravel::Result<Vec<ProjectSummary>> {
    let projects = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .order_by(Project::created_at)
        .order_by(Project::id)
        .get()
        .await?;

    let mut summaries = Vec::with_capacity(projects.len());
    for project in projects {
        summaries.push(summarize(project).await?);
    }

    Ok(summaries)
}

pub async fn get(organization_id: &str, project_id: &str) -> laravel::Result<ProjectSummary> {
    let project = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .filter(Project::id.eq(project_id))
        .first()
        .await?
        .or_abort(404)?;

    summarize(project).await
}

pub async fn create_project(
    organization_id: &str,
    actor_user_id: &str,
    name: &str,
    slug: Option<&str>,
) -> laravel::Result<ProjectSummary> {
    let name = validate_name(name)?;
    let slug = validate_slug(slug, &name)?;

    let project = db::transaction(async |_| {
        // Serialize Project creation per Organization so two concurrent
        // requests cannot both observe a free slot and exceed the Quota.
        db::query!("SELECT pg_advisory_xact_lock(hashtext({organization_id}))")
            .statement()
            .await?;

        quota::assert_project_slot(organization_id).await?;

        let existing = db::table("project")
            .filter(col("organizationId").eq(organization_id) & col("slug").eq(&slug))
            .exists()
            .await?;

        if existing {
            return Err(laravel::Error::from(Conflict(format!(
                "Organization ini sudah punya Project dengan slug \"{slug}\"."
            ))));
        }

        create!(Project {
            id: str::uuid().to_string(),
            organization_id: organization_id.to_owned(),
            name,
            slug,
        })
        .await
    })
    .await?;

    audit::record(
        "project.created",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project.id, "name": project.name, "slug": project.slug }),
    )
    .await?;

    summarize(project).await
}

pub async fn update_project(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    name: Option<&str>,
    slug: Option<&str>,
) -> laravel::Result<ProjectSummary> {
    let current = get(organization_id, project_id).await?;

    let next_name = match name {
        Some(name) => validate_name(name)?,
        None => current.name.clone(),
    };

    let next_slug = match slug {
        Some(slug) => validate_slug(Some(slug), &next_name)?,
        None => current.slug.clone(),
    };

    if next_slug != current.slug {
        let taken = db::table("project")
            .filter(col("organizationId").eq(organization_id) & col("slug").eq(&next_slug) & col("id").ne(project_id))
            .exists()
            .await?;

        if taken {
            return Err(laravel::Error::from(Conflict(format!(
                "Organization ini sudah punya Project dengan slug \"{next_slug}\"."
            ))));
        }
    }

    let project = Project::query()
        .filter(Project::organization_id.eq(organization_id))
        .filter(Project::id.eq(project_id))
        .first()
        .await?
        .or_abort(404)?;

    let mut project = project;
    laravel::model::update!(project {
        name: next_name,
        slug: next_slug,
    })
    .await?;

    audit::record(
        "project.updated",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": project.id, "name": project.name, "slug": project.slug }),
    )
    .await?;

    summarize(project).await
}

pub async fn delete_project(
    organization_id: &str,
    project_id: &str,
    actor_user_id: &str,
    confirmation: &str,
) -> laravel::Result<ProjectSummary> {
    let current = get(organization_id, project_id).await?;

    if confirmation.trim().is_empty() {
        return Err(invalid("Konfirmasi nama Project wajib diisi."));
    }

    if confirmation.trim() != current.name {
        return Err(invalid("Teks konfirmasi tidak cocok dengan nama Project."));
    }

    delete_children(project_id).await?;

    db::table("project")
        .filter(col("organizationId").eq(organization_id) & col("id").eq(project_id))
        .delete()
        .await?;

    audit::record(
        "project.deleted",
        organization_id,
        Some(actor_user_id),
        None,
        serde_json::json!({ "projectId": current.id, "name": current.name, "slug": current.slug }),
    )
    .await?;

    Ok(current)
}

/// Deletes everything inside a Project before the Project row itself. The page
/// promises this, and nothing in the schema cascades, so every child row is
/// removed here after the node has been asked to drop its container or data.
async fn delete_children(project_id: &str) -> laravel::Result<()> {
    #[derive(laravel::db::FromRow)]
    struct ServiceRow {
        id: String,
    }

    #[derive(laravel::db::FromRow)]
    struct VolumeRow {
        #[db(rename = "dockerVolumeName")]
        docker_volume_name: String,
    }

    #[derive(laravel::db::FromRow)]
    struct DomainRow {
        #[db(rename = "serviceId")]
        service_id: String,
        hostname: String,
    }

    #[derive(laravel::db::FromRow)]
    struct BucketRow {
        #[db(rename = "objectName")]
        object_name: String,
    }

    let services = db::query!(r#"SELECT "id" FROM "service" WHERE "projectId" = {project_id}"#)
        .select_as::<ServiceRow>()
        .await?;
    let volumes = db::query!(
        r#"SELECT v."dockerVolumeName" FROM "volume" v
           JOIN "service" s ON s."id" = v."serviceId"
           WHERE s."projectId" = {project_id}"#
    )
    .select_as::<VolumeRow>()
    .await?;
    let domains = db::query!(
        r#"SELECT "serviceId", "hostname" FROM "custom_domain"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .select_as::<DomainRow>()
    .await?;
    let database_id = db::query!(r#"SELECT "id" FROM "database" WHERE "projectId" = {project_id}"#)
        .scalar::<String>()
        .await?;
    let buckets = db::query!(r#"SELECT "objectName" FROM "storage_bucket" WHERE "projectId" = {project_id}"#)
        .select_as::<BucketRow>()
        .await?;

    // Best effort: the rows are deleted either way, so a node that is down must
    // not block the delete the user asked for. Stopping the Services first also
    // frees their Volumes, which the Agent refuses to remove while mounted.
    if let Some(node) = nodes::healthy().await? {
        for service in &services {
            let _ = node_agent::remove_service(&node, &service.id).await;
        }
        for domain in &domains {
            let _ = node_agent::remove_hostname(&node, &domain.service_id, &domain.hostname).await;
        }
        for volume in &volumes {
            let _ = node_agent::remove_volume(&node, &volume.docker_volume_name).await;
        }
        if let Some(database_id) = &database_id {
            let _ = node_agent::remove_database(&node, database_id).await;
        }
        for bucket in &buckets {
            let _ = node_agent::remove_storage_bucket(&node, &bucket.object_name).await;
        }
    }

    // These hang off a Service and hold secrets or history; nothing else removes
    // them once the Service row is gone.
    db::query!(
        r#"DELETE FROM "environment_variable"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .delete()
    .await?;
    db::query!(
        r#"DELETE FROM "service_env_dependency"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})
              OR "dependsOnServiceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .delete()
    .await?;
    db::query!(
        r#"DELETE FROM "deployment"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .delete()
    .await?;
    db::query!(
        r#"DELETE FROM "custom_domain"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .delete()
    .await?;
    db::query!(
        r#"DELETE FROM "volume"
           WHERE "serviceId" IN (SELECT "id" FROM "service" WHERE "projectId" = {project_id})"#
    )
    .delete()
    .await?;
    db::query!(r#"DELETE FROM "service" WHERE "projectId" = {project_id}"#)
        .delete()
        .await?;
    db::query!(r#"DELETE FROM "database" WHERE "projectId" = {project_id}"#)
        .delete()
        .await?;
    db::query!(r#"DELETE FROM "storage_bucket" WHERE "projectId" = {project_id}"#)
        .delete()
        .await?;

    Ok(())
}

#[derive(Debug, thiserror::Error, laravel::errors::Status)]
#[error("{0}")]
#[status(409)]
pub struct Conflict(pub String);
