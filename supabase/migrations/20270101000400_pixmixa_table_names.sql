-- Existing installations retain table OIDs, data, grants, policies and dependent views.
-- Fresh installations already use the final names.
do $upgrade$
declare
  job_id bigint;
begin
  if to_regclass('pixmixa.tbl_profiles') is not null then
    return;
  end if;
  if to_regclass('pix.profiles') is null or to_regnamespace('pixmixa') is not null then
    raise exception 'Expected the original PixMixa schema or a completed fresh installation';
  end if;

  alter schema pix rename to pixmixa;
  alter table pixmixa.profiles rename to tbl_profiles;
  alter table pixmixa.user_roles rename to tbl_user_roles;
  alter table pixmixa.permissions rename to tbl_permissions;
  alter table pixmixa.role_permissions rename to tbl_role_permissions;
  alter table pixmixa.user_role_assignments rename to tbl_user_role_assignments;
  alter table pixmixa.audit_log rename to tbl_audit_log;
  alter table pixmixa.user_sessions rename to tbl_user_sessions;
  alter table pixmixa.login_history rename to tbl_login_history;
  alter table pixmixa.activity_types rename to tbl_activity_types;
  alter table pixmixa.user_activity_logs rename to tbl_user_activity_logs;
  alter table pixmixa.application_errors rename to tbl_application_errors;
  alter table pixmixa.ai_prompts rename to tbl_ai_prompts;
  alter table pixmixa.contact_messages rename to tbl_contact_messages;
  alter table pixmixa.rate_limits rename to tbl_rate_limits;
  alter table pixmixa.retention rename to tbl_retention;

  -- PostgreSQL does not rewrite PL/pgSQL source or stored search paths on rename.
create or replace function pixmixa.audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into pixmixa.tbl_audit_log(actor,operation,details) values(nullif(current_setting('pixmixa.actor',true),'')::uuid,
 tg_table_name||'.'||tg_op,jsonb_build_object('before',to_jsonb(old),'after',to_jsonb(new)));
 return null;
end $$;

create or replace function pixmixa.fn_create_user_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
 update pixmixa.tbl_profiles set email=new.email where id=new.id;
 else
 insert into pixmixa.tbl_profiles(id,email,phone,created_at) values(new.id,new.email,left(new.raw_user_meta_data->>'phone',25),coalesce(new.created_at,now()));
 insert into pixmixa.tbl_user_role_assignments(user_id,role_id) select new.id,id from pixmixa.tbl_user_roles where role_code='USER';
 insert into pixmixa.tbl_user_activity_logs(user_id,activity_type) values(new.id,'REGISTER');
 end if;
 return new;
end $$;

create or replace function pixmixa.cleanup() returns void language plpgsql set search_path=pixmixa,pg_catalog as $$
declare cutoff timestamptz; begin
 select now()-make_interval(days=>log_days) into cutoff from tbl_retention;
 delete from tbl_ai_prompts where created_at<now()-make_interval(days=>(select prompt_days from tbl_retention));
 delete from tbl_application_errors where created_at<cutoff;
 delete from tbl_user_activity_logs where created_at<cutoff;
 delete from tbl_login_history where created_at<cutoff;
 delete from tbl_user_sessions where created_at<cutoff;
 delete from tbl_rate_limits where created_at<now()-interval '1 day';
end $$;

  if exists(select 1 from pg_extension where extname='pg_cron') then
    for job_id in select jobid from cron.job
      where jobname='pixmixa-retention' and command='select pix.cleanup()'
        and database=current_database()
    loop
      perform cron.alter_job(job_id, command => 'select pixmixa.cleanup()');
    end loop;
  end if;
end
$upgrade$;
