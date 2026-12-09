-- รันครั้งเดียวใน Supabase SQL Editor
create extension if not exists "pgcrypto";

drop table if exists transactions cascade;
drop table if exists settlement_logs cascade;
drop table if exists bets cascade;
drop table if exists system_state cascade;
drop table if exists rounds cascade;
drop table if exists members cascade;

create table members (
  member_id text primary key,
  line_user_id text unique not null,
  display_name text not null default '',
  line_name text not null default '',
  credit numeric(18,2) not null default 0 check (credit >= 0),
  status text not null default 'active',
  picture_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table rounds (
  round_no integer primary key,
  status text not null check (status in ('OPEN','EDITING','SETTLED')),
  result text,
  result_type text,
  opened_at timestamptz,
  closed_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table system_state (
  id integer primary key default 1 check (id = 1),
  current_round_no integer,
  status text not null default 'IDLE',
  pending_result text not null default '',
  updated_at timestamptz not null default now()
);
insert into system_state (id, status) values (1, 'IDLE') on conflict do nothing;

create table bets (
  id bigserial primary key,
  round_no integer not null references rounds(round_no),
  member_id text not null references members(member_id),
  bet_type text not null,
  amount numeric(18,2) not null check (amount > 0),
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table settlement_logs (
  id bigserial primary key,
  settlement_id text not null,
  round_no integer not null,
  member_id text not null,
  result text,
  bet_type text,
  bet_amount numeric(18,2) not null default 0,
  payout_rate numeric(10,2) not null default 0,
  payout numeric(18,2) not null default 0,
  profit numeric(18,2) not null default 0,
  status text not null default 'PAID',
  credit_before numeric(18,2),
  credit_after numeric(18,2),
  created_at timestamptz not null default now()
);
