-- Install the nightly job when Supabase Cron is already enabled.
do $$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
   if not exists(select 1 from cron.job where jobname='pixmixa-retention') then
     perform cron.schedule('pixmixa-retention','17 3 * * *','select pixmixa.cleanup()');
   end if;
 end if;
end $$;