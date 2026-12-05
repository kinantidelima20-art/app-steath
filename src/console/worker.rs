use laravel::console::{Console, command};
use laravel::prelude::*;
use laravel::task;

use crate::platform::{backups, deployments, jobs, restores};

/// Claim and run deploy Jobs until stopped. This is the separate worker
/// process: the Control Plane only enqueues, and only this loop touches the
/// Node Agent for builds.
#[command("worker", long_running)]
pub async fn worker(console: &mut Console) -> laravel::Result<()> {
    for job in jobs::requeue_stale().await? {
        console.warn(format!("Job {} habis percobaannya.", job.id));
    }

    // A Restore is a multi-step flow with a unique active-target index; one left
    // pending by a dead process would block every later Restore of that target.
    // With one worker, every active Restore at boot is orphaned.
    let stale_restores = restores::recover_orphaned_restores().await?;
    if stale_restores > 0 {
        console.warn(format!("{stale_restores} Restore yatim ditandai gagal."));
    }

    console.info("Worker siap.");

    loop {
        let Some(job) = jobs::claim().await? else {
            task::sleep(1.seconds()).await;
            continue;
        };

        let result = match job.kind.as_str() {
            "deployment.build" => deployments::run_build_job(&job).await,
            "deployment.rollback" => deployments::run_rollback_job(&job).await,
            "backup" => backups::run_backup_job(&job).await,
            "restore" => restores::run_restore_job(&job).await,
            _ => {
                jobs::complete(&job.id, "failed").await?;
                console.warn(format!("Tidak ada handler untuk Job {}.", job.kind));
                continue;
            }
        };

        match result {
            Ok((status, message)) => {
                let outcome = match status.as_str() {
                    "failed" => "failed",
                    "cancelled" => "cancelled",
                    _ => "succeeded",
                };
                jobs::complete(&job.id, outcome).await?;
                console.info(format!("{} {} {}", job.kind, job.id, status));
                if !message.is_empty() {
                    console.warn(message);
                }
            }
            Err(error) => {
                let message = error.to_string();
                jobs::fail(&job.id, &message).await?;
                console.error(format!("{} gagal: {message}", job.kind));
            }
        }
    }
}
