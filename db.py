"""Banco de dados — SQLite (local/testes) ou PostgreSQL/Supabase (defina DATABASE_URL).

O restante do sistema usa uma interface única (db.execute(sql, params) com "?"),
e este módulo traduz o SQL quando o banco é PostgreSQL.
"""
import os
import re
import sqlite3
import queue
import threading
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from decimal import Decimal

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("PISCINAS_DB", os.path.join(BASE, "data", "piscinas.db"))
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
IS_PG = bool(DATABASE_URL)

if IS_PG:
    import psycopg
    IntegrityError = psycopg.IntegrityError
    DatabaseError = psycopg.Error
else:
    IntegrityError = sqlite3.IntegrityError
    DatabaseError = sqlite3.DatabaseError

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo(os.environ.get("STORE_TZ", "America/Sao_Paulo"))
except Exception:  # pragma: no cover
    TZ = timezone(timedelta(hours=-3))


def now():
    return datetime.now(TZ).replace(tzinfo=None)


def now_s():
    return now().strftime("%Y-%m-%d %H:%M:%S")


def today_s():
    return now().strftime("%Y-%m-%d")


# ------------------------------------------------------------------ PostgreSQL
class Row(dict):
    """Linha que aceita row["col"] e row[0], como sqlite3.Row."""
    __slots__ = ()

    def __getitem__(self, k):
        if isinstance(k, int):
            return list(self.values())[k]
        return dict.__getitem__(self, k)


_ID_LESS = {"product_stock", "settings"}          # tabelas sem coluna id (não recebem RETURNING id)
_SQL_CACHE = {}


def translate(sql, escape=True):
    """SQL no dialeto SQLite -> PostgreSQL. Retorna (sql, é_insert_com_id)."""
    key = (sql, escape)
    if key in _SQL_CACHE:
        return _SQL_CACHE[key]
    s = sql
    if escape:
        s = s.replace("%", "%%").replace("?", "%s")
    ignore = bool(re.match(r"\s*INSERT\s+OR\s+IGNORE\s+INTO", s, re.I))
    s = re.sub(r"INSERT\s+OR\s+IGNORE\s+INTO", "INSERT INTO", s, flags=re.I)
    s = re.sub(r"\bLIKE\b", "ILIKE", s)
    s = re.sub(r"\bAS\s+REAL\b", "AS DOUBLE PRECISION", s, flags=re.I)
    returning = False
    m = re.match(r"\s*INSERT\s+INTO\s+(\w+)", s, re.I)
    if m:
        if ignore:
            s = s.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
        if m.group(1).lower() not in _ID_LESS and not re.search(r"\bRETURNING\b", s, re.I):
            s = s.rstrip().rstrip(";") + " RETURNING id"
            returning = True
    _SQL_CACHE[key] = (s, returning)
    return s, returning


class PgCursor:
    def __init__(self, cur, lastrowid=None):
        self._c, self.lastrowid = cur, lastrowid
        self.rowcount = cur.rowcount

    def fetchone(self):
        return self._c.fetchone() if self._c.description else None

    def fetchall(self):
        return self._c.fetchall() if self._c.description else []

    def __iter__(self):
        return iter(self.fetchall())


class PgConn:
    """Conexão PostgreSQL com a mesma interface usada do sqlite3 neste projeto."""

    def __init__(self, raw):
        self.raw = raw

    def execute(self, sql, params=()):
        s, returning = translate(sql)
        cur = self.raw.cursor()
        cur.execute(s, tuple(params or ()))
        rid = None
        if returning:
            r = cur.fetchone()
            rid = r[0] if r else None
        return PgCursor(cur, rid)

    def close(self):
        raw, self.raw = self.raw, None
        if raw is None:
            return
        try:
            if raw.closed or raw.broken:
                return
            if raw.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
                raw.execute("ROLLBACK")
            try:
                _POOL.put_nowait(raw)
                return
            except queue.Full:
                pass
        except Exception:
            pass
        try:
            raw.close()
        except Exception:
            pass


_POOL = queue.LifoQueue(maxsize=int(os.environ.get("DB_POOL_SIZE", "5")))
_pg_lock = threading.Lock()


def _row_factory(cursor):
    names = [c.name for c in cursor.description] if cursor.description else []
    return lambda vals: Row(zip(names, vals))


def _numeric_loader():
    class NumLoader(psycopg.adapt.Loader):
        def load(self, data):
            d = Decimal(bytes(data).decode())
            return int(d) if d == d.to_integral_value() else float(d)
    return NumLoader


def _pg_connect():
    while True:
        try:
            raw = _POOL.get_nowait()
        except queue.Empty:
            break
        try:
            if not raw.closed and not raw.broken:
                raw.execute("SELECT 1")
                return PgConn(raw)
        except Exception:
            pass
        try:
            raw.close()
        except Exception:
            pass
    url = DATABASE_URL
    if "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    raw = psycopg.connect(url, autocommit=True, cursor_factory=psycopg.ClientCursor,
                          row_factory=_row_factory, prepare_threshold=None, connect_timeout=15)
    raw.adapters.register_loader("numeric", _numeric_loader())
    return PgConn(raw)


# ------------------------------------------------------------------ conexão / transação
def connect(path=None):
    if IS_PG and path is None:
        return _pg_connect()
    path = path or DB_PATH
    os.makedirs(os.path.dirname(path), exist_ok=True)
    c = sqlite3.connect(path, isolation_level=None, timeout=30)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA busy_timeout=30000")
    if os.environ.get("SQL_TRACE_FILE"):      # usado só para validar o SQL contra o PostgreSQL
        _trace(c)
    return c


def _trace(c):
    f = os.environ["SQL_TRACE_FILE"]

    def cb(stmt):
        if re.match(r"\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b", stmt, re.I):
            with open(f, "a", encoding="utf-8") as fh:
                fh.write(stmt.replace("\n", " ") + "\n")
    c.set_trace_callback(cb)


@contextmanager
def tx(db):
    """Transação atômica. SQLite: BEGIN IMMEDIATE. PostgreSQL: BEGIN + trava global de escrita
    (equivalente ao BEGIN IMMEDIATE; evita corridas de estoque entre vendas simultâneas)."""
    if IS_PG and isinstance(db, PgConn):
        db.execute("BEGIN")
        try:
            db.execute("SELECT pg_advisory_xact_lock(7311)")
        except BaseException:
            db.execute("ROLLBACK")
            raise
    else:
        db.execute("BEGIN IMMEDIATE")
    try:
        yield db
    except BaseException:
        db.execute("ROLLBACK")
        raise
    else:
        db.execute("COMMIT")


def q(db, sql, params=()):
    return [dict(r) for r in db.execute(sql, params).fetchall()]


def q1(db, sql, params=()):
    r = db.execute(sql, params).fetchone()
    return dict(r) if r else None


SCHEMA = """
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS stores(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','vendedor')),
  active INTEGER NOT NULL DEFAULT 1,
  avatar TEXT, phone TEXT,
  must_change_pw INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  store_id INTEGER REFERENCES stores(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS suppliers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, doc TEXT, phone TEXT, email TEXT, notes TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  brand TEXT, model TEXT, description TEXT,
  cost_price INTEGER NOT NULL DEFAULT 0 CHECK(cost_price >= 0),
  sale_price INTEGER NOT NULL DEFAULT 0 CHECK(sale_price >= 0),
  stock_qty REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  supplier_id INTEGER REFERENCES suppliers(id),
  unit TEXT NOT NULL DEFAULT 'un',
  kind TEXT NOT NULL DEFAULT 'product' CHECK(kind IN ('product','service')),
  active INTEGER NOT NULL DEFAULT 1,
  image TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_products_cat ON products(category_id);

CREATE TABLE IF NOT EXISTS stock_movements(
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type TEXT NOT NULL CHECK(type IN ('entrada','saida','ajuste','venda','estorno')),
  qty REAL NOT NULL,
  balance_after REAL NOT NULL,
  unit_cost INTEGER,
  reason TEXT,
  sale_id INTEGER,
  user_id INTEGER REFERENCES users(id),
  store_id INTEGER REFERENCES stores(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_mov_prod ON stock_movements(product_id, created_at);

-- Estoque por loja: o cadastro do produto é único, a quantidade é de cada loja.
CREATE TABLE IF NOT EXISTS product_stock(
  product_id INTEGER NOT NULL REFERENCES products(id),
  store_id INTEGER NOT NULL REFERENCES stores(id),
  qty REAL NOT NULL DEFAULT 0,
  min_qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(product_id, store_id)
);

CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  doc TEXT, phone TEXT, whatsapp TEXT, email TEXT,
  address TEXT, city TEXT, notes TEXT,
  created_by INTEGER REFERENCES users(id),
  store_id INTEGER REFERENCES stores(id),
  walkin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
DROP INDEX IF EXISTS ux_customers_doc;
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers_store_doc ON customers(store_id, doc) WHERE doc IS NOT NULL AND doc <> '';

CREATE TABLE IF NOT EXISTS packages(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  sale_price INTEGER NOT NULL CHECK(sale_price >= 0),
  allow_extras INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  image TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS package_items(
  id INTEGER PRIMARY KEY,
  package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL CHECK(qty > 0),
  cost_override INTEGER,
  price_alloc INTEGER NOT NULL DEFAULT 0,
  commission_eligible INTEGER NOT NULL DEFAULT 1,
  removable INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS commission_rules(
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK(scope IN ('default','category','product','package')),
  ref_id INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL CHECK(type IN ('percent','fixed')),
  value REAL NOT NULL CHECK(value >= 0),
  base TEXT NOT NULL DEFAULT 'line' CHECK(base IN ('line','total','eligible')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_at TEXT,
  UNIQUE(scope, ref_id)
);

CREATE TABLE IF NOT EXISTS sales(
  id INTEGER PRIMARY KEY,
  number TEXT UNIQUE,
  idem_key TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled','refunded')),
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0,
  freight INTEGER NOT NULL DEFAULT 0, install INTEGER NOT NULL DEFAULT 0, other INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  cost_total INTEGER NOT NULL DEFAULT 0,
  freight_cost INTEGER NOT NULL DEFAULT 0, install_cost INTEGER NOT NULL DEFAULT 0, other_cost INTEGER NOT NULL DEFAULT 0,
  costs_confirmed INTEGER NOT NULL DEFAULT 1,
  gross_profit INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL,
  installments INTEGER NOT NULL DEFAULT 1,
  down_payment INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  store_id INTEGER REFERENCES stores(id),
  created_at TEXT NOT NULL,
  cancelled_at TEXT, cancel_reason TEXT, cancelled_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_sales_seller ON sales(seller_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_date ON sales(created_at);
CREATE INDEX IF NOT EXISTS ix_sales_store ON sales(store_id, created_at);

CREATE TABLE IF NOT EXISTS sale_items(
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  parent_id INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('product','package','component')),
  product_id INTEGER REFERENCES products(id),
  package_id INTEGER REFERENCES packages(id),
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  unit_price INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  net_revenue INTEGER NOT NULL DEFAULT 0,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  cost_total INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS ix_items_prod ON sale_items(product_id);

CREATE TABLE IF NOT EXISTS sale_commissions(
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'normal' CHECK(kind IN ('normal','estorno')),
  base INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'prevista' CHECK(status IN ('prevista','aprovada','paga','cancelada')),
  snapshot TEXT,
  note TEXT,
  created_at TEXT NOT NULL, approved_at TEXT, paid_at TEXT,
  UNIQUE(sale_id, kind)
);
CREATE INDEX IF NOT EXISTS ix_comm_seller ON sale_commissions(seller_id, status);

CREATE TABLE IF NOT EXISTS receivables(
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  installment_no INTEGER NOT NULL,
  installments_total INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','recebido','cancelado','estornado')),
  received_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_rec_due ON receivables(status, due_date);

CREATE TABLE IF NOT EXISTS payables(
  id INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'despesa' CHECK(category IN ('despesa','fornecedor','frete','instalacao','estorno','outros')),
  supplier_id INTEGER REFERENCES suppliers(id),
  sale_id INTEGER REFERENCES sales(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','pago','cancelado')),
  paid_at TEXT,
  notes TEXT,
  store_id INTEGER REFERENCES stores(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_pay_due ON payables(status, due_date);

CREATE TABLE IF NOT EXISTS goals(
  id INTEGER PRIMARY KEY,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  UNIQUE(seller_id, month)
);

CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY,
  user_id INTEGER, user_name TEXT,
  action TEXT NOT NULL, entity TEXT, entity_id TEXT, detail TEXT, ip TEXT,
  created_at TEXT NOT NULL
);

-- Premiação mensal dos vendedores: vale o maior prêmio cujo critério foi atingido (valor vendido OU piscinas vendidas).
CREATE TABLE IF NOT EXISTS award_tiers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
  min_sold INTEGER NOT NULL DEFAULT 0, min_pools INTEGER NOT NULL DEFAULT 0,
  prize INTEGER NOT NULL CHECK(prize >= 0), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);

-- Agenda: instalações e outras demandas com data (contas a pagar aparecem na agenda a partir do financeiro).
CREATE TABLE IF NOT EXISTS agenda_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id INTEGER REFERENCES stores(id),
  kind TEXT NOT NULL CHECK(kind IN ('instalacao','outro')), title TEXT NOT NULL,
  event_date TEXT NOT NULL, end_date TEXT, event_time TEXT, customer_name TEXT, address TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','concluido')),
  done_at TEXT, done_by INTEGER REFERENCES users(id), created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_agenda_date ON agenda_events(store_id, event_date);

-- Despesas operacionais (gastos do dia a dia): categorias compartilhadas, lançamentos por loja.
CREATE TABLE IF NOT EXISTS expense_categories(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS expenses(
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id INTEGER REFERENCES stores(id),
  description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), expense_date TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id), method TEXT, notes TEXT,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_exp_date ON expenses(store_id, expense_date);

-- Visitas: vendedores marcam visitas a clientes/prospectos para fechar vendas.
CREATE TABLE IF NOT EXISTS visits(
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id INTEGER REFERENCES stores(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  customer_name TEXT NOT NULL, phone TEXT, address TEXT, notes TEXT, result TEXT,
  visit_date TEXT NOT NULL, visit_time TEXT,
  status TEXT NOT NULL DEFAULT 'agendada' CHECK(status IN ('agendada','realizada','cancelada')),
  done_at TEXT, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_visits_date ON visits(store_id, visit_date);

-- Imutabilidade no próprio banco: histórico não pode ser apagado nem reescrito.
CREATE TRIGGER IF NOT EXISTS trg_sales_nodelete BEFORE DELETE ON sales
BEGIN SELECT RAISE(ABORT,'vendas não podem ser excluídas; use cancelamento/estorno'); END;
CREATE TRIGGER IF NOT EXISTS trg_mov_nodelete BEFORE DELETE ON stock_movements
BEGIN SELECT RAISE(ABORT,'movimentações de estoque não podem ser excluídas'); END;
CREATE TRIGGER IF NOT EXISTS trg_mov_noupdate BEFORE UPDATE ON stock_movements
BEGIN SELECT RAISE(ABORT,'movimentações de estoque não podem ser alteradas'); END;
CREATE TRIGGER IF NOT EXISTS trg_audit_nodelete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT,'auditoria é imutável'); END;
CREATE TRIGGER IF NOT EXISTS trg_audit_noupdate BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT,'auditoria é imutável'); END;
CREATE TRIGGER IF NOT EXISTS trg_comm_nodelete BEFORE DELETE ON sale_commissions
BEGIN SELECT RAISE(ABORT,'comissões não podem ser excluídas; use cancelamento'); END;
-- Venda: itens e valores de uma venda confirmada nunca mudam depois de gravados.
-- Só a rotina de edição de venda (que grava auditoria) liga o sinal edit_sale dentro da própria transação.
CREATE TABLE IF NOT EXISTS app_flags(k TEXT PRIMARY KEY, v TEXT);
DROP TRIGGER IF EXISTS trg_items_nodelete;
DROP TRIGGER IF EXISTS trg_items_noupdate;
CREATE TRIGGER trg_items_nodelete BEFORE DELETE ON sale_items
WHEN NOT EXISTS (SELECT 1 FROM app_flags WHERE k='edit_sale' AND v='1')
BEGIN SELECT RAISE(ABORT,'itens de venda não podem ser excluídos'); END;
CREATE TRIGGER trg_items_noupdate BEFORE UPDATE ON sale_items
WHEN NOT EXISTS (SELECT 1 FROM app_flags WHERE k='edit_sale' AND v='1')
BEGIN SELECT RAISE(ABORT,'itens de venda são imutáveis'); END;
"""

DEFAULT_SETTINGS = {
    "store_name": "Aqua Piscinas",
    "store_tagline": "Gestão de vendas e estoque",
    "logo": "",
    "allow_oversell": "0",
    "seller_max_discount_pct": "5",
    "commission_cancel_policy": "clawback",  # clawback | keep_paid
}

CATEGORIES = [
    "Cascos de piscinas", "Bombas e motores", "Filtros", "Aquecedores",
    "Produtos de limpeza", "Pedras e revestimentos", "Acessórios",
    "Materiais de instalação", "Outros produtos", "Serviços (instalação e frete)",
]


def get_settings(db):
    s = dict(DEFAULT_SETTINGS)
    for r in db.execute("SELECT key,value FROM settings"):
        s[r["key"]] = r["value"]
    if not s.get("logo"):
        s["logo"] = "/static/icons/icon-192.png"      # logo padrão (gota Hidro Gestão) enquanto não houver uma própria
    return s


def init_db(db=None, admin_email=None, admin_password=None):
    """Cria o esquema (SQLite) e os dados mínimos. Idempotente.
    No PostgreSQL/Supabase o esquema vem de schema_postgres.sql (aplicado uma vez no SQL Editor)."""
    from werkzeug.security import generate_password_hash
    own = db is None
    db = db or connect()
    if IS_PG and isinstance(db, PgConn):
        if not db.execute("SELECT to_regclass('public.users')").fetchone()[0]:
            raise RuntimeError("Banco vazio: execute o arquivo schema_postgres.sql no SQL Editor do Supabase.")
    else:
        db.executescript(SCHEMA)
        # migração: bancos criados antes do desconto por item não têm a coluna
        if "end_date" not in [r[1] for r in db.execute("PRAGMA table_info(agenda_events)")]:
            db.execute("ALTER TABLE agenda_events ADD COLUMN end_date TEXT")
        if "discount" not in [r[1] for r in db.execute("PRAGMA table_info(sale_items)")]:
            db.execute("ALTER TABLE sale_items ADD COLUMN discount INTEGER NOT NULL DEFAULT 0")
        # migração: várias lojas — tudo que já existe passa a pertencer à loja 1
        for tbl in ("users", "customers", "sales", "stock_movements", "payables"):
            if "store_id" not in [r[1] for r in db.execute(f"PRAGMA table_info({tbl})")]:
                db.execute(f"ALTER TABLE {tbl} ADD COLUMN store_id INTEGER REFERENCES stores(id)")
        if not db.execute("SELECT 1 FROM stores LIMIT 1").fetchone():
            db.execute("INSERT INTO stores(id,name,created_at) VALUES(1,'Loja 1',?)", (now_s(),))
        for tbl in ("customers", "sales", "stock_movements", "payables"):
            db.execute(f"UPDATE {tbl} SET store_id=1 WHERE store_id IS NULL")
        db.execute("UPDATE users SET store_id=1 WHERE store_id IS NULL AND role='vendedor'")
        if not db.execute("SELECT 1 FROM product_stock LIMIT 1").fetchone():
            db.execute("INSERT INTO product_stock(product_id,store_id,qty,min_qty) SELECT id,1,stock_qty,min_stock FROM products WHERE kind='product'")
        if "walkin" not in [r[1] for r in db.execute("PRAGMA table_info(customers)")]:
            db.execute("ALTER TABLE customers ADD COLUMN walkin INTEGER NOT NULL DEFAULT 0")
        # migração: foto em produtos e pacotes
        for tbl in ("products", "packages"):
            if "image" not in [r[1] for r in db.execute(f"PRAGMA table_info({tbl})")]:
                db.execute(f"ALTER TABLE {tbl} ADD COLUMN image TEXT")
    for k, v in DEFAULT_SETTINGS.items():
        db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)", (k, v))
    for name in CATEGORIES:
        db.execute("INSERT OR IGNORE INTO categories(name) VALUES(?)", (name,))
    for name in ("Combustível", "Alimentação", "Compras do dia a dia", "Outros"):
        db.execute("INSERT OR IGNORE INTO expense_categories(name,created_at) VALUES(?,?)", (name, now_s()))
    if not db.execute("SELECT 1 FROM award_tiers LIMIT 1").fetchone():
        for nm, ms, mp, pz in (("Prêmio R$ 150 mil vendidos", 15000000, 0, 50000), ("Prêmio R$ 200 mil ou 10 piscinas", 20000000, 10, 100000)):
            db.execute("INSERT INTO award_tiers(name,min_sold,min_pools,prize,created_at) VALUES(?,?,?,?,?)", (nm, ms, mp, pz, now_s()))
    db.execute(
        "INSERT OR IGNORE INTO commission_rules(scope,ref_id,type,value,base,note,updated_at) "
        "VALUES('default',0,'percent',5,'line','Regra inicial: 5% sobre o valor elegível vendido',?)",
        (now_s(),),
    )
    if db.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
        email = admin_email or os.environ.get("ADMIN_EMAIL", "admin@loja.com")
        pw = admin_password or os.environ.get("ADMIN_PASSWORD", "admin12345")
        db.execute(
            "INSERT INTO users(name,email,password_hash,role,must_change_pw,created_at) VALUES(?,?,?,?,1,?)",
            ("Administrador", email, generate_password_hash(pw), "admin", now_s()),
        )
    if own:
        db.close()
