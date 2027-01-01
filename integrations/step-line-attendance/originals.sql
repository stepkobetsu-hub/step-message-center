create table public.step_line_attendance_originals (
 channel text not null check(channel in ('main','otemachi')),
 message_id text not null check(message_id ~ '^[0-9]{5,40}$'),
 received_at timestamptz not null,
 original_text text,
 retracted boolean not null default false,
 primary key(channel,message_id),
 check((retracted and original_text is null) or (not retracted and original_text is not null))
);
alter table public.step_line_attendance_originals enable row level security;
revoke all on public.step_line_attendance_originals from public, anon, authenticated;
grant select,insert,update on public.step_line_attendance_originals to service_role;