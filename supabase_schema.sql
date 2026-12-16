begin;
-- Tabela de sessões (uma por vez que ligar o agente)
CREATE TABLE meetings (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  started_at  timestamptz DEFAULT now(),
  ended_at    timestamptz,
  source_lang text,
  target_lang text
);

-- Tabela de turnos (uma linha por frase final transcrita)
CREATE TABLE meeting_turns (
  id                   uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  meeting_id           uuid REFERENCES meetings(id) ON DELETE CASCADE,
  created_at           timestamptz DEFAULT now(),
  original_text        text NOT NULL,
  translated_text      text,
  is_question          boolean DEFAULT false,
  suggested_response   text,
  suggested_response_pt text,
  key_points           text[]
);

-- Substitua REPLACE_WITH_SHA256 pelo hash hexadecimal do token, nunca pelo token.
revoke all on public.meetings, public.meeting_turns from public, anon, authenticated;
grant select, insert on public.meetings, public.meeting_turns to anon;
grant update(ended_at) on public.meetings to anon;
alter table public.meetings enable row level security;
create policy private_meetings on public.meetings for all to anon
using ((select encode(sha256(convert_to(current_setting('request.headers',true)::json ->> 'x-ariba-history','UTF8')),'hex') = 'REPLACE_WITH_SHA256'))
with check ((select encode(sha256(convert_to(current_setting('request.headers',true)::json ->> 'x-ariba-history','UTF8')),'hex') = 'REPLACE_WITH_SHA256'));
alter table public.meeting_turns enable row level security;
create policy private_meeting_turns on public.meeting_turns for all to anon
using ((select encode(sha256(convert_to(current_setting('request.headers',true)::json ->> 'x-ariba-history','UTF8')),'hex') = 'REPLACE_WITH_SHA256'))
with check ((select encode(sha256(convert_to(current_setting('request.headers',true)::json ->> 'x-ariba-history','UTF8')),'hex') = 'REPLACE_WITH_SHA256'));
commit;
