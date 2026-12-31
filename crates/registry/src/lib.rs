#![forbid(unsafe_code)]
mod edit;
mod memory;
mod transfer;
mod workspace;
use niumark_core::{
    self as core, knowledge, line, memory::validate, products, project, s, search, text,
};
use sqlx::Acquire;

use chrono::{DateTime, Utc};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction, postgres::PgPoolOptions};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, PartialEq)]
pub enum Error {
    Invalid,
    Unauthenticated,
    Forbidden,
    Missing,
    Conflict,
    Unavailable,
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        if e.as_database_error()
            .is_some_and(|d| d.is_unique_violation())
        {
            return Error::Conflict;
        }
        // Database diagnostics can include row values. Never log the message.
        tracing::error!("registry database operation failed");
        Error::Unavailable
    }
}
type Result<T> = std::result::Result<T, Error>;
type Tx<'a> = Transaction<'a, Postgres>;

pub type Request = Value;
fn uuid(v: &Value) -> Result<Uuid> {
    Uuid::parse_str(s(v)).map_err(|_| Error::Invalid)
}
fn required(ok: bool, err: Error) -> Result<()> {
    if ok { Ok(()) } else { Err(err) }
}
impl From<core::Error> for Error {
    fn from(e: core::Error) -> Self {
        match e.status {
            403 => Self::Forbidden,
            404 => Self::Missing,
            409 => Self::Conflict,
            500 => Self::Unavailable,
            _ => Self::Invalid,
        }
    }
}
#[derive(sqlx::FromRow)]
struct Credential {
    tenant_id: Uuid,
    id: Uuid,
    owner_id: Uuid,
    project_id: Option<Uuid>,
    expires_at: DateTime<Utc>,
    agent: Option<String>,
    model: Option<String>,
    channel: Option<String>,
    trust: Option<String>,
    access: String,
    product: Option<String>,
    origin: Option<String>,
}

#[derive(Clone)]
pub struct Registry(PgPool);
impl Registry {
    pub async fn connect(url: &str, max: u32) -> Result<Self> {
        let pool=PgPoolOptions::new().max_connections(max).acquire_timeout(Duration::from_secs(3))
        .after_connect(|conn,_|Box::pin(async move {
            sqlx::raw_sql("SET search_path = pg_catalog, niumark; SET statement_timeout = '4s'; SET lock_timeout = '2s'").execute(&mut *conn).await?;
            let safe:bool=sqlx::query_scalar("SELECT
              current_setting('server_version_num')::int / 10000 = 18
              AND NOT EXISTS (SELECT FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreaterole)
                AND pg_has_role(current_user,oid,'MEMBER'))
              AND (SELECT count(*) = 8 AND bool_and(relrowsecurity AND relforcerowsecurity
                AND NOT pg_has_role(current_user,relowner,'MEMBER'))
                FROM pg_class WHERE relnamespace = 'niumark'::regnamespace
                AND relname IN ('projects','credentials','memories','audit','shares','versions','roots','backups'))")
              .fetch_one(&mut *conn).await?;
            if !safe {return Err(sqlx::Error::Protocol("unsafe niumark runtime role or schema".into()));}
            Ok(())
        })).connect(url).await?;
        Ok(Self(pool))
    }

    pub async fn call(&self, token: &str, op: &str, p: Request) -> Result<Value> {
        // The UUID selects a partition only. The digest binds the entire token,
        // including the selector, to the independently provisioned identity.
        let (selector, key) = token.split_once('.').ok_or(Error::Unauthenticated)?;
        if key.len() < 32 || token.len() > 256 {
            return Err(Error::Unauthenticated);
        }
        let tenant = Uuid::parse_str(selector).map_err(|_| Error::Unauthenticated)?;
        let mut tx = self.0.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id',$1,true)")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        let owner:Uuid=sqlx::query_scalar("SELECT owner_id FROM credentials WHERE tenant_id=$1 AND key_hash=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()")
            .bind(tenant).bind(Sha256::digest(token).to_vec()).fetch_optional(&mut *tx).await?.ok_or(Error::Unauthenticated)?;
        // Serialize sharing, revocation and multi-record updates within one owner.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("{}:{}", tenant, owner))
            .execute(&mut *tx)
            .await?;
        let actor:Credential=sqlx::query_as("SELECT tenant_id,id,owner_id,project_id,agent,model,channel,trust,access,product,origin,expires_at FROM credentials WHERE tenant_id=$1 AND key_hash=$2
           AND revoked_at IS NULL AND created_at<=clock_timestamp() AND expires_at>clock_timestamp() FOR SHARE")
           .bind(tenant).bind(Sha256::digest(token).to_vec()).fetch_optional(&mut *tx).await?.ok_or(Error::Unauthenticated)?;
        required(
            p.is_object()
                && !["tenantId", "tenant_id", "ownerId", "owner_id", "userId"]
                    .iter()
                    .any(|k| p.get(k).is_some()),
            Error::Invalid,
        )?;
        let mut work = tx.begin().await?;
        let result = actor.dispatch(&mut work, op, &p).await;
        if result.is_ok() {
            work.commit().await?
        } else {
            work.rollback().await?
        }
        if matches!(result, Err(Error::Forbidden | Error::Missing)) {
            actor
                .audit(&mut tx, "denied", None, None, None, None)
                .await?;
        } else if result.is_err() {
            return result;
        }
        if op != "session.end" && actor.expires_at <= Utc::now() {
            return Err(Error::Unauthenticated);
        }
        tx.commit().await?;
        result
    }
}

impl Credential {
    async fn dispatch(&self, tx: &mut Tx<'_>, op: &str, p: &Request) -> Result<Value> {
        if self.project_id.is_some() {
            let read = matches!(op, "memory.search" | "memory.get" | "memory.bootstrap");
            let write = matches!(op, "memory.propose" | "handoff.save" | "product.propose")
                && self.access == "contribute";
            required(
                (read || write)
                    && p["projectId"] == json!(self.project_id)
                    && self.agent.as_deref() == p["agent"].as_str()
                    && self.model.as_deref() == p["model"].as_str()
                    && self.channel.as_deref() == p["channel"].as_str(),
                Error::Forbidden,
            )?;
            if let Some(product) = &self.product {
                required(
                    self.origin.as_deref() == p["origin"].as_str()
                        && ((read && products::lookup(product)?.reads) || op == "product.propose"),
                    Error::Forbidden,
                )?;
            } else {
                required(op != "product.propose", Error::Forbidden)?
            }
        } else {
            match op {
                "memory.bootstrap" | "codex.enable" | "codex.ask" => return Err(Error::Forbidden),
                "workspace.list" | "session.end" | "project.resolve" => {
                    return self.session(tx, op, p).await;
                }
                "project.create" | "project.restore" | "backup.import" => {
                    return self.new_project(tx, op, p, None).await;
                }
                _ => (),
            }
        }
        let pid = uuid(&p["projectId"])?;
        self.owns(tx, pid).await?;
        match op {
            "memory.get" | "memory.search" | "memory.bootstrap" | "memory.preview" => {
                self.read(tx, op, pid, p).await
            }
            "memory.create" | "memory.propose" | "handoff.save" | "memory.extract"
            | "product.preview" | "product.propose" => self.create(tx, op, pid, p).await,
            "memory.update" | "memory.forget" | "memory.inspect" | "memory.merge"
            | "memory.replace" | "memory.share" | "memory.history" | "memory.restore"
            | "memory.confirm" => self.edit(tx, op, pid, p).await,
            "project.export" | "memory.import" | "backup.export" | "backup.create"
            | "backup.restore" => self.transfer(tx, op, pid, p).await,
            _ => self.manage(tx, op, pid, p).await,
        }
    }

    async fn owns(&self, tx: &mut Tx<'_>, pid: Uuid) -> Result<()> {
        let owned: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT FROM projects WHERE tenant_id=$1 AND id=$2 AND owner_id=$3)",
        )
        .bind(self.tenant_id)
        .bind(pid)
        .bind(self.owner_id)
        .fetch_one(&mut **tx)
        .await?;
        required(owned, Error::Forbidden)
    }

    async fn audit(
        &self,
        tx: &mut Tx<'_>,
        event: &str,
        pid: Option<Uuid>,
        mid: Option<Uuid>,
        version: Option<i32>,
        gid: Option<Uuid>,
    ) -> Result<()> {
        sqlx::query("INSERT INTO audit(tenant_id,credential_id,event,project_id,memory_id,version,grant_id) VALUES($1,$2,$3,$4,$5,$6,$7)")
          .bind(self.tenant_id).bind(self.id).bind(event).bind(pid).bind(mid).bind(version).bind(gid).execute(&mut **tx).await?;
        Ok(())
    }
}
