-- The project owner must be able to SET LOCAL ROLE on pooled connections.
grant pix_api to postgres;

create or replace function pixmixa.fn_create_user_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  meta jsonb := new.raw_user_meta_data;
begin
  if tg_op='UPDATE' then
    update pixmixa.tbl_profiles set email=new.email where id=new.id;
  else
    insert into pixmixa.tbl_profiles(id,email,first_name,last_name,phone,created_at)
    values(new.id,new.email,
      left(trim(coalesce(meta->>'first_name','')),70),
      left(trim(coalesce(meta->>'last_name','')),70),
      case when meta->>'phone' ~ '^[+]?[0-9 ()-]{7,24}$' then meta->>'phone' end,
      coalesce(new.created_at,now()));
    insert into pixmixa.tbl_user_role_assignments(user_id,role_id)
      select new.id,id from pixmixa.tbl_user_roles where role_code='USER';
    insert into pixmixa.tbl_user_activity_logs(user_id,activity_type) values(new.id,'REGISTER');
  end if;
  return new;
end $$;
