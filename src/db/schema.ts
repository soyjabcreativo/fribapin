import { pgTable, serial, integer, text, real, boolean, timestamp, index } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('tecnico'),
  zone: text('zone').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1),
  companyName: text('company_name').notNull().default('Fibrapin'),
  rif: text('rif').notNull().default('J-50123456-7'),
  bcvRate: real('bcv_rate').notNull().default(949.22),
  billingDayGrace: integer('billing_day_grace').notNull().default(5),
  bdvDemoMode: boolean('bdv_demo_mode').notNull().default(true),
  bdvMerchantCode: text('bdv_merchant_code').notNull().default('FIBRAPIN-DEMO-001'),
  bdvPhone: text('bdv_phone').notNull().default('0414-0000000'),
  bdvAccountMasked: text('bdv_account_masked').notNull().default('0102-****-****-4821'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  speedMbps: real('speed_mbps').notNull().default(0),
  monthlyFeeUsd: real('monthly_fee_usd').notNull().default(0),
  description: text('description').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const clients = pgTable(
  'clients',
  {
    id: text('id').primaryKey(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull().default(''),
    cedula: text('cedula').notNull(),
    address: text('address').notNull().default(''),
    state: text('state').notNull().default('Delta Amacuro'),
    municipality: text('municipality').notNull().default(''),
    city: text('city').notNull().default(''),
    parish: text('parish').notNull().default(''),
    sector: text('sector').notNull().default(''),
    zone: text('zone').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    planName: text('plan_name').notNull().default(''),
    planSpeedMbps: real('plan_speed_mbps').notNull().default(0),
    monthlyFeeUsd: real('monthly_fee_usd').notNull().default(0),
    installationDate: text('installation_date').notNull(),
    cutoffDate: text('cutoff_date').notNull(),
    status: text('status').notNull().default('activo'),
    lastPaymentDate: text('last_payment_date').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pg_clients_cutoff').on(table.cutoffDate),
    index('idx_pg_clients_cedula').on(table.cedula),
    index('idx_pg_clients_status').on(table.status),
  ]
);

export const payments = pgTable(
  'payments',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    cedula: text('cedula').notNull(),
    reference: text('reference').notNull(),
    originBank: text('origin_bank').notNull().default(''),
    payerPhone: text('payer_phone').notNull().default(''),
    payerCedula: text('payer_cedula').notNull().default(''),
    amountBs: real('amount_bs').notNull().default(0),
    amountUsd: real('amount_usd').notNull().default(0),
    bcvRate: real('bcv_rate').notNull().default(1),
    paymentDate: text('payment_date').notNull(),
    monthCovered: text('month_covered').notNull().default(''),
    method: text('method').notNull(),
    status: text('status').notNull().default('confirmado'),
    bdvResponseCode: text('bdv_response_code').notNull().default(''),
    bdvConciliationId: text('bdv_conciliation_id').notNull().default(''),
    bdvMode: text('bdv_mode').notNull().default('demo'),
    notes: text('notes').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pg_payments_client').on(table.clientId),
    index('idx_pg_payments_date').on(table.paymentDate),
  ]
);

export const installations = pgTable(
  'installations',
  {
    id: text('id').primaryKey(),
    clientName: text('client_name').notNull(),
    cedula: text('cedula').notNull().default(''),
    phone: text('phone').notNull().default(''),
    address: text('address').notNull().default(''),
    zone: text('zone').notNull().default(''),
    planName: text('plan_name').notNull().default(''),
    planSpeedMbps: real('plan_speed_mbps').notNull().default(0),
    scheduledDate: text('scheduled_date').notNull(),
    status: text('status').notNull().default('disponible'),
    assignedTechId: text('assigned_tech_id').notNull().default(''),
    assignedTechName: text('assigned_tech_name').notNull().default(''),
    notes: text('notes').notNull().default(''),
    ontSerial: text('ont_serial').notNull().default(''),
    powerDbm: text('power_dbm').notNull().default(''),
    completionNotes: text('completion_notes').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pg_installations_status').on(table.status),
    index('idx_pg_installations_tech').on(table.assignedTechId),
    index('idx_pg_installations_date').on(table.scheduledDate),
  ]
);

export const incomes = pgTable(
  'incomes',
  {
    id: text('id').primaryKey(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    amountUsd: real('amount_usd').notNull().default(0),
    amountBs: real('amount_bs').notNull().default(0),
    bcvRate: real('bcv_rate').notNull().default(1),
    date: text('date').notNull(),
    paymentId: text('payment_id').notNull().default(''),
    clientName: text('client_name').notNull().default(''),
    method: text('method').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_pg_incomes_date').on(table.date)]
);

export const expenses = pgTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    amountUsd: real('amount_usd').notNull().default(0),
    amountBs: real('amount_bs').notNull().default(0),
    bcvRate: real('bcv_rate').notNull().default(1),
    date: text('date').notNull(),
    paymentMethod: text('payment_method').notNull().default(''),
    vendor: text('vendor').notNull().default(''),
    receiptRef: text('receipt_ref').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_pg_expenses_date').on(table.date)]
);

export const meta = pgTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const clientsRelations = relations(clients, ({ many }) => ({
  payments: many(payments),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  client: one(clients, {
    fields: [payments.clientId],
    references: [clients.id],
  }),
}));
