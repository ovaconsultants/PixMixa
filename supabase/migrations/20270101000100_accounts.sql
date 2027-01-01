create schema pixmixa;
revoke all on schema pixmixa from public,anon,authenticated;
create role pix_api nologin;
grant usage on schema pixmixa to pix_api;
set search_path=pixmixa,pg_catalog;

create table tbl_profiles(
 id uuid primary key references auth.users on delete cascade,
 email text unique, first_name text not null default '', last_name text not null default '',
 phone text, avatar text, consent_at timestamptz,
 status text not null default 'ACTIVE' check(status in ('ACTIVE','INACTIVE','SUSPENDED','DELETED')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 last_login timestamptz,last_activity timestamptz, updated_by uuid, purge_started_at timestamptz, revoked_before timestamptz
);
create table tbl_user_roles(
 id uuid primary key default gen_random_uuid(), role_code text unique not null,role_name text not null,
 description text,is_active boolean not null default true,created_at timestamptz default now(),updated_at timestamptz default now()
);
create table tbl_permissions(
 id uuid primary key default gen_random_uuid(),permission_code text unique not null, permission_name text not null,
 description text,created_at timestamptz default now(),updated_at timestamptz default now()
);
create table tbl_role_permissions(
 id uuid primary key default gen_random_uuid(),role_id uuid not null references tbl_user_roles,
 permission_id uuid not null references tbl_permissions, unique(role_id,permission_id),created_at timestamptz default now()
);
create table tbl_user_role_assignments(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references tbl_profiles on delete cascade,
 role_id uuid not null references tbl_user_roles,assigned_by uuid,assigned_at timestamptz default now(),unique(user_id,role_id)
);
create table tbl_audit_log(id uuid primary key default gen_random_uuid(), actor uuid, operation text not null,
 details jsonb,created_at timestamptz default now());
create function audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into pixmixa.tbl_audit_log(actor,operation,details) values(nullif(current_setting('pixmixa.actor',true),'')::uuid,
 tg_table_name||'.'||tg_op,jsonb_build_object('before',to_jsonb(old),'after',to_jsonb(new)));
 return null;
end $$;
do $$ declare t text; begin
 foreach t in array array['tbl_user_roles','tbl_permissions','tbl_role_permissions','tbl_user_role_assignments'] loop
 execute format('create trigger audit after insert or update or delete on pixmixa.%I for each row execute function pixmixa.audit()',t);
 end loop;
end $$;
insert into tbl_user_roles(role_code,role_name) values ('USER','User'),('ADMIN','Administrator'),('SUPER_ADMIN','Super administrator');
insert into tbl_permissions(permission_code,permission_name) values
 ('dashboard','Admin Dashboard'),('users','User Management'),('roles','Roles and Permissions'),
 ('reports','Activity Reports'),('prompts','AI Prompt Analytics'),('errors','Error Logs'),('messages','Contact Messages'),('purge','Permanent deletion');
insert into tbl_role_permissions(role_id,permission_id)
 select r.id,p.id from tbl_user_roles r cross join tbl_permissions p where role_code='SUPER_ADMIN'
 or (role_code='ADMIN' and permission_code not in ('roles','purge'));
create view members as
 select p.*,array(select role_code from tbl_user_role_assignments a join tbl_user_roles r on r.id=a.role_id
 where a.user_id=p.id and r.is_active order by role_code) roles,
 array(select distinct permission_code from tbl_user_role_assignments a join tbl_user_roles r on r.id=a.role_id
 join tbl_role_permissions rp using(role_id) join tbl_permissions x on x.id=rp.permission_id
 where a.user_id=p.id and r.is_active) permissions from tbl_profiles p;
create view valid_sessions as select s.id,s.user_id,s.created_at,s.created_at+interval '72 hours' expires
 from auth.sessions s join tbl_profiles p on s.user_id=p.id
 where p.status='ACTIVE' and s.created_at>now()-interval '72 hours'
 and (p.revoked_before is null or s.created_at>p.revoked_before)
 and (s.not_after is null or s.not_after>now());

create table tbl_user_sessions(id uuid primary key,user_id uuid not null references tbl_profiles on delete cascade,
 created_at timestamptz not null,last_seen timestamptz default now(),ended_at timestamptz);
create table tbl_login_history(id uuid primary key default gen_random_uuid(),user_id uuid references tbl_profiles on delete cascade,
 session_id uuid unique, success boolean not null,created_at timestamptz default now(),request_id uuid);
create table tbl_activity_types(activity_type text primary key,meaningful boolean not null default true);
insert into tbl_activity_types select x,x not in ('REGISTER','LOGIN','LOGOUT','PAGE_VIEW','PASSWORD_CHANGE','LOGIN_FAILURE','ERROR')
 from unnest(array['REGISTER','LOGIN','LOGOUT','PAGE_VIEW','PASSWORD_CHANGE','PROFILE_UPDATE','IMAGE_UPLOAD','IMAGE_EDIT','BACKGROUND_REMOVE','BACKGROUND_REPLACE','ENHANCE','VIDEO_UPLOAD','VIDEO_EDIT','VIDEO_TRIM','VIDEO_CUT','VIDEO_EXPORT','AUDIO_ADD','AI_ASSISTANT','AI_PROMPT','FILE_EXPORT','CONTACT','LOGIN_FAILURE','ERROR']) x;
create table tbl_user_activity_logs(id uuid primary key default gen_random_uuid(),user_id uuid references tbl_profiles on delete cascade,
 session_id uuid,activity_type text not null references tbl_activity_types,module_name text,request_id uuid,created_at timestamptz not null default now());
create table tbl_application_errors(id uuid primary key default gen_random_uuid(),user_id uuid references tbl_profiles on delete cascade,
 session_id uuid,request_id uuid,error_code text,error_type text,error_message text,stack_trace text,module_name text,function_name text,
 api_endpoint text,severity text check(severity in ('DEBUG','INFO','WARNING','ERROR','CRITICAL')),environment text,
 metadata jsonb,created_at timestamptz default now(),resolved_at timestamptz);
create table tbl_ai_prompts(id uuid primary key default gen_random_uuid(), user_id uuid not null references tbl_profiles on delete cascade,
 session_id uuid not null,planner_request_id uuid unique,prompt_text text,prompt_category text,module_name text default 'photo',ai_model text,response_summary text,
 execution_status text check(execution_status in ('PENDING','SUCCESS','FAILED','CANCELLED')),execution_time_ms integer check(execution_time_ms>=0),
 error_id uuid references tbl_application_errors on delete set null,created_at timestamptz default now(),updated_at timestamptz default now());
create table tbl_contact_messages(id uuid primary key default gen_random_uuid(),user_id uuid not null references tbl_profiles on delete cascade,
 name text not null,email text not null,phone text,subject text not null,message text not null,
 status text default 'NEW' check(status in ('NEW','IN_PROGRESS','RESOLVED','CLOSED')),admin_notes text,created_at timestamptz default now(),updated_at timestamptz default now(),resolved_at timestamptz);
create table tbl_rate_limits(key text primary key, hits int not null,created_at timestamptz default now());

create function fn_update_timestamp() returns trigger language plpgsql as $$
begin new.updated_at=now(); return new; end $$;
do $$ declare t text; begin
 foreach t in array array['tbl_profiles','tbl_user_roles','tbl_permissions','tbl_ai_prompts','tbl_contact_messages'] loop
 execute format('create trigger stamp before update on pixmixa.%I for each row execute function pixmixa.fn_update_timestamp()',t);
 end loop;
end $$;
create function fn_create_user_profile() returns trigger language plpgsql security definer set search_path='' as $$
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
create trigger pix_profile after insert or update of email on auth.users for each row execute function pixmixa.fn_create_user_profile();
insert into tbl_profiles(id,email,created_at,last_login) select id,email,coalesce(created_at,now()),last_sign_in_at from auth.users;
insert into tbl_user_role_assignments(user_id,role_id) select p.id,r.id from tbl_profiles p cross join tbl_user_roles r where r.role_code='USER';
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('pixmixa-avatars','pixmixa-avatars',false,2097152,array['image/webp']);
revoke execute on all functions in schema pixmixa from public;
reset search_path;