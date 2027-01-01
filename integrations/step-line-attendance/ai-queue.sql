create table if not exists public.step_line_attendance_ai_queue (
 channel text not null check(channel in ('main','otemachi')),
 message_id text not null check(message_id ~ '^[0-9]{5,40}$'),
 received_at timestamptz not null,
 sender_key text check(sender_key is null or sender_key ~ '^[0-9a-f]{64}$'),
 sender_id text,
 display_name text,
 original_text text,
 state text not null default 'pending' check(state in ('pending','processing','classified','done','retracted')),
 decision jsonb,
 lease_until timestamptz,
 checked_at timestamptz,
 primary key(channel,message_id)
);
alter table public.step_line_attendance_ai_queue enable row level security;
revoke all on public.step_line_attendance_ai_queue from anon, authenticated, public;
grant select,insert,update,delete on public.step_line_attendance_ai_queue to service_role;
create index if not exists step_line_ai_queue_state_received_idx on public.step_line_attendance_ai_queue(state,received_at);
create or replace function public.step_line_ai_claim()
returns setof public.step_line_attendance_ai_queue
language plpgsql security invoker set search_path=''
as $$
begin
 if not pg_try_advisory_xact_lock(773681901) then return; end if;
 if exists(select 1 from public.step_line_attendance_ai_queue where state='processing' and lease_until>now()) then return; end if;
 return query with selected as (
   select channel,message_id from public.step_line_attendance_ai_queue
   where (state='pending' or (state='processing' and lease_until<=now()))
   and received_at>=now()-interval '7 days'
   order by received_at,channel,message_id limit 20 for update skip locked
 ) update public.step_line_attendance_ai_queue q set state='processing',lease_until=now()+interval '3 minutes'
 from selected s where q.channel=s.channel and q.message_id=s.message_id returning q.*;
end;
$$;
revoke all on function public.step_line_ai_claim() from public,anon,authenticated;
grant execute on function public.step_line_ai_claim() to service_role;
