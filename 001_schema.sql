-- Tiger Dragon schema (Supabase / Postgres)
-- รันใน Supabase SQL Editor ครั้งเดียว

create extension if not exists "pgcrypto";

-- ========== members ==========
create table if not exists members (
  member_id text primary key,
  line_user_id text unique not null,
  display_name text not null default '',
  line_name text not null default '',
  account_name text not null default '',
  credit numeric(18,2) not null default 0 check (credit >= 0),
  status text not null default 'active',
  picture_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_members_line_user on members (line_user_id);

-- ========== rounds ==========
create table if not exists rounds (
  round_no integer primary key,
  status text not null check (status in ('OPEN', 'EDITING', 'SETTLED')),
  result text,
  result_type text check (result_type is null or result_type in ('TIGER', 'DRAGON', 'PAIR', 'TIE')),
  opened_at timestamptz,
  closed_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_rounds_status on rounds (status);

-- ========== system_state (1 row) ==========
create table if not exists system_state (
  id integer primary key default 1 check (id = 1),
  current_round_no integer,
  status text not null default 'IDLE',
  pending_result text not null default '',
  updated_at timestamptz not null default now()
);

insert into system_state (id, status)
values (1, 'IDLE')
on conflict (id) do nothing;

-- ========== bets ==========
create table if not exists bets (
  id bigserial primary key,
  round_no integer not null references rounds (round_no),
  member_id text not null references members (member_id),
  bet_type text not null check (bet_type in ('TIGER', 'DRAGON', 'PAIR', 'TIE')),
  amount numeric(18,2) not null check (amount > 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'CANCELLED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_bets_round_member on bets (round_no, member_id, status);
create index if not exists idx_bets_round_active on bets (round_no) where status = 'ACTIVE';

-- ========== settlement_logs ==========
create table if not exists settlement_logs (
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
  status text not null default 'PAID'
    check (status in ('PAID', 'LOST', 'CANCELLED', 'ROLLED_BACK')),
  credit_before numeric(18,2),
  credit_after numeric(18,2),
  payout_applied text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_settlement_round on settlement_logs (round_no, status);
create index if not exists idx_settlement_member on settlement_logs (member_id, round_no);

-- ========== transactions ==========
create table if not exists transactions (
  id bigserial primary key,
  transaction_id text unique not null,
  member_id text not null,
  line_user_id text not null default '',
  amount numeric(18,2) not null,
  balance_before numeric(18,2),
  balance_after numeric(18,2),
  status text not null default 'COMPLETED'
    check (status in ('PENDING', 'COMPLETED', 'REVERSED')),
  type text not null default 'OTHER',
  round_no integer,
  reference_id text not null default '',
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tx_member on transactions (member_id, created_at desc);

-- ========== helpers ==========
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_members_updated on members;
create trigger trg_members_updated before update on members
for each row execute function set_updated_at();

drop trigger if exists trg_rounds_updated on rounds;
create trigger trg_rounds_updated before update on rounds
for each row execute function set_updated_at();

drop trigger if exists trg_bets_updated on bets;
create trigger trg_bets_updated before update on bets
for each row execute function set_updated_at();
