alter table public.step_line_attendance_originals add column if not exists sender_key text check(sender_key is null or sender_key ~ '^[0-9a-f]{64}$');
