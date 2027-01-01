set search_path=pix,pg_catalog;
create index activity_user on user_activity_logs(user_id,created_at desc);
create index activity_time on user_activity_logs(created_at,activity_type,user_id);
create index sessions_user on user_sessions(user_id,created_at);
create index logins_user on login_history(user_id,created_at);
create index logins_time on login_history(created_at);
create index prompts_user on ai_prompts(user_id,created_at);
create index prompts_time on ai_prompts(created_at);
create index errors_time on application_errors(created_at,severity);
create index messages_user on contact_messages(user_id,created_at);
create index messages_queue on contact_messages(status,created_at);
create index profiles_time on profiles(created_at);
create view meaningful_days as select distinct user_id,(created_at at time zone 'UTC')::date as day
 from user_activity_logs join activity_types using(activity_type) where meaningful and user_id is not null;
create view vw_weekly_active_users as select date_trunc('week',day::timestamp)::date as week_start,
 count(distinct user_id) active_users from meaningful_days group by 1;
create view vw_monthly_active_users as select date_trunc('month',day::timestamp)::date as month_start,
 count(distinct user_id) active_users from meaningful_days group by 1;
create view vw_daily_active_users as select day,count(*) active_users,count(*) filter(where day>first_day) returning_users
 from (select *,min(day) over(partition by user_id) first_day from meaningful_days) t group by day;
create view vw_daily_login_statistics as select (created_at at time zone 'UTC')::date as day,
 count(*) filter(where success) logins,count(distinct user_id) filter(where success) unique_logins,
 count(*) filter(where not success) failed from login_history group by 1;
create view vw_user_last_activity as select id user_id,last_activity from profiles;
create view vw_user_activity_summary as select id user_id,email,last_activity,
 (select count(*) from login_history where user_id=p.id and success) logins,
 (select count(*) from user_sessions where user_id=p.id) sessions,
 (select count(*) from user_activity_logs where user_id=p.id and activity_type='PAGE_VIEW') page_views,
 (select count(*) from user_activity_logs join activity_types using(activity_type) where user_id=p.id and meaningful) actions
 from profiles p;
create view vw_feature_usage_statistics as select (created_at at time zone 'UTC')::date as day,activity_type,module_name,count(*) uses,count(distinct user_id) users
 from user_activity_logs group by 1,2,3;
create view vw_ai_prompt_usage as select (created_at at time zone 'UTC')::date as day,prompt_category,ai_model,execution_status,count(*) requests,round(avg(execution_time_ms)) avg_ms
 from ai_prompts group by 1,2,3,4;
create view vw_application_error_summary as select (created_at at time zone 'UTC')::date as day,module_name,error_code,severity,count(*) occurrences
 from application_errors group by 1,2,3,4;
create view vw_user_registration_statistics as select (created_at at time zone 'UTC')::date as day,count(*) registrations from profiles group by 1;
create view vw_admin_dashboard_statistics as
 with clock as (select (now() at time zone 'UTC')::date today),
 totals as (select count(*) registered,count(*) filter(where status='ACTIVE') active,
 count(*) filter(where status<>'ACTIVE') inactive,count(*) filter(where created_at>=today::timestamp at time zone 'UTC') registrations_today from profiles,clock),
 usage as (select count(distinct user_id) filter(where day=today) daily_users,
 count(distinct user_id) filter(where day>=today-6) weekly_users,count(distinct user_id) monthly_users from meaningful_days,clock where day>=today-29)
 select totals.*,usage.*,coalesce(l.logins,0) logins_today,coalesce(l.unique_logins,0) unique_logins_today,coalesce(l.failed,0) failed_today,
 coalesce(d.returning_users,0) returning_today,
 (select count(*) from ai_prompts where created_at>=today::timestamp at time zone 'UTC') prompts_today,
 (select count(*) from application_errors where created_at>=today::timestamp at time zone 'UTC') errors_today,
 (select count(distinct user_id) from user_sessions where ended_at is null and last_seen>now()-interval '2 minutes') online,
 (select round(avg(extract(epoch from coalesce(ended_at,last_seen)-created_at))) from user_sessions) avg_session_seconds
 from totals cross join usage cross join clock left join vw_daily_login_statistics l on l.day=today left join vw_daily_active_users d on d.day=today;
create table retention(id boolean primary key default true check(id),prompt_days integer not null check(prompt_days between 1 and 365),
 log_days integer not null check(log_days between 1 and 3650));
insert into retention(prompt_days,log_days) values(30,180);
create function cleanup() returns void language plpgsql set search_path=pix,pg_catalog as $$
declare cutoff timestamptz; begin
 select now()-make_interval(days=>log_days) into cutoff from retention;
 delete from ai_prompts where created_at<now()-make_interval(days=>(select prompt_days from retention));
 delete from application_errors where created_at<cutoff;
 delete from user_activity_logs where created_at<cutoff;
 delete from login_history where created_at<cutoff;
 delete from user_sessions where created_at<cutoff;
 delete from rate_limits where created_at<now()-interval '1 day';
end $$;
revoke execute on function cleanup() from public;
do $$ declare t text; begin
 for t in select tablename from pg_tables where schemaname='pix' loop
 execute format('alter table pix.%I enable row level security',t);
 execute format('create policy backend_only on pix.%I to pix_api using(true) with check(true)',t);
 end loop;
end $$;
grant select on all tables in schema pix to pix_api;
grant insert on audit_log,login_history,user_activity_logs,application_errors,contact_messages,ai_prompts,user_sessions,rate_limits,user_role_assignments,role_permissions to pix_api;
grant update on profiles,application_errors,contact_messages,ai_prompts,user_sessions,rate_limits to pix_api;
grant delete on ai_prompts,user_role_assignments,role_permissions to pix_api;
reset search_path;
