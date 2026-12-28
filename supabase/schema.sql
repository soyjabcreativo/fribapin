-- Fibrapin · Esquema PostgreSQL para Supabase SQL Editor
-- Ejecuta este script completo en Supabase -> SQL Editor -> New query

CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY,
  uid text NOT NULL UNIQUE,
  email text NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL DEFAULT 'tecnico',
  zone text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.settings (
  id integer PRIMARY KEY DEFAULT 1,
  company_name text NOT NULL DEFAULT 'Fibrapin',
  rif text NOT NULL DEFAULT 'J-50123456-7',
  bcv_rate real NOT NULL DEFAULT 949.22,
  billing_day_grace integer NOT NULL DEFAULT 5,
  bdv_demo_mode boolean NOT NULL DEFAULT true,
  bdv_merchant_code text NOT NULL DEFAULT 'FIBRAPIN-DEMO-001',
  bdv_phone text NOT NULL DEFAULT '0414-0000000',
  bdv_account_masked text NOT NULL DEFAULT '0102-****-****-4821',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  speed_mbps real NOT NULL DEFAULT 0,
  monthly_fee_usd real NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clients (
  id text PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL DEFAULT '',
  cedula text NOT NULL,
  address text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'Delta Amacuro',
  municipality text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  parish text NOT NULL DEFAULT '',
  sector text NOT NULL DEFAULT '',
  zone text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  plan_name text NOT NULL DEFAULT '',
  plan_speed_mbps real NOT NULL DEFAULT 0,
  monthly_fee_usd real NOT NULL DEFAULT 0,
  installation_date text NOT NULL,
  cutoff_date text NOT NULL,
  status text NOT NULL DEFAULT 'activo',
  last_payment_date text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_clients_cutoff ON public.clients (cutoff_date);
CREATE INDEX IF NOT EXISTS idx_pg_clients_cedula ON public.clients (cedula);
CREATE INDEX IF NOT EXISTS idx_pg_clients_status ON public.clients (status);

CREATE TABLE IF NOT EXISTS public.payments (
  id text PRIMARY KEY,
  client_id text NOT NULL,
  client_name text NOT NULL,
  cedula text NOT NULL,
  reference text NOT NULL,
  origin_bank text NOT NULL DEFAULT '',
  payer_phone text NOT NULL DEFAULT '',
  payer_cedula text NOT NULL DEFAULT '',
  amount_bs real NOT NULL DEFAULT 0,
  amount_usd real NOT NULL DEFAULT 0,
  bcv_rate real NOT NULL DEFAULT 1,
  payment_date text NOT NULL,
  month_covered text NOT NULL DEFAULT '',
  method text NOT NULL,
  status text NOT NULL DEFAULT 'confirmado',
  bdv_response_code text NOT NULL DEFAULT '',
  bdv_conciliation_id text NOT NULL DEFAULT '',
  bdv_mode text NOT NULL DEFAULT 'demo',
  notes text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_payments_client ON public.payments (client_id);
CREATE INDEX IF NOT EXISTS idx_pg_payments_date ON public.payments (payment_date);

CREATE TABLE IF NOT EXISTS public.installations (
  id text PRIMARY KEY,
  client_name text NOT NULL,
  cedula text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  zone text NOT NULL DEFAULT '',
  plan_name text NOT NULL DEFAULT '',
  plan_speed_mbps real NOT NULL DEFAULT 0,
  scheduled_date text NOT NULL,
  status text NOT NULL DEFAULT 'disponible',
  assigned_tech_id text NOT NULL DEFAULT '',
  assigned_tech_name text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  ont_serial text NOT NULL DEFAULT '',
  power_dbm text NOT NULL DEFAULT '',
  completion_notes text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_installations_status ON public.installations (status);
CREATE INDEX IF NOT EXISTS idx_pg_installations_tech ON public.installations (assigned_tech_id);
CREATE INDEX IF NOT EXISTS idx_pg_installations_date ON public.installations (scheduled_date);

CREATE TABLE IF NOT EXISTS public.incomes (
  id text PRIMARY KEY,
  description text NOT NULL,
  category text NOT NULL,
  amount_usd real NOT NULL DEFAULT 0,
  amount_bs real NOT NULL DEFAULT 0,
  bcv_rate real NOT NULL DEFAULT 1,
  date text NOT NULL,
  payment_id text NOT NULL DEFAULT '',
  client_name text NOT NULL DEFAULT '',
  method text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_incomes_date ON public.incomes (date);

CREATE TABLE IF NOT EXISTS public.expenses (
  id text PRIMARY KEY,
  description text NOT NULL,
  category text NOT NULL,
  amount_usd real NOT NULL DEFAULT 0,
  amount_bs real NOT NULL DEFAULT 0,
  bcv_rate real NOT NULL DEFAULT 1,
  date text NOT NULL,
  payment_method text NOT NULL DEFAULT '',
  vendor text NOT NULL DEFAULT '',
  receipt_ref text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pg_expenses_date ON public.expenses (date);

CREATE TABLE IF NOT EXISTS public.meta (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Configuración inicial por defecto
INSERT INTO public.settings (id, company_name, rif, bcv_rate, billing_day_grace, bdv_demo_mode, bdv_merchant_code, bdv_phone, bdv_account_masked)
VALUES (1, 'Fibrapin', 'J-50123456-7', 949.22, 5, true, 'FIBRAPIN-DEMO-001', '0414-0000000', '0102-****-****-4821')
ON CONFLICT (id) DO NOTHING;

-- Seguridad: bloquea acceso directo desde la API pública REST (PostgREST) para que solo el servidor autenticado gestione los datos
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meta ENABLE ROW LEVEL SECURITY;
