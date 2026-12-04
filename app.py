"""API Flask — Sistema de Gestão para Loja de Piscinas.

Todas as permissões são aplicadas AQUI, no servidor: o navegador nunca acessa o banco, e cada rota
checa o perfil (admin/vendedor) e filtra os dados (vendedor só enxerga o que é dele e nunca custos).
"""
import base64
import json
import os
import re
import secrets
import threading
import time
import uuid
from datetime import timedelta
from functools import wraps

from flask import Flask, jsonify, request, session, g, send_from_directory, send_file, abort, make_response
from werkzeug.security import generate_password_hash, check_password_hash

import db as D
from db import q, q1, tx, now_s, today_s, get_settings
import logic as L
from logic import ApiError, audit, to_int, to_qty

BASE = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=os.path.join(BASE, "static"), static_url_path="/static")
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "0") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=1024 * 1024,
)


def _secret():
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    p = os.path.join(os.path.dirname(D.DB_PATH), "secret.key")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if not os.path.exists(p):
        with open(p, "w") as f:
            f.write(secrets.token_hex(32))
        os.chmod(p, 0o600)
    return open(p).read().strip()


app.secret_key = _secret()
_DUMMY_HASH = generate_password_hash("dummy-password-for-timing")


# ------------------------------------------------------------------ infra
def get_db():
    if "db" not in g:
        g.db = D.connect()
    return g.db


@app.teardown_appcontext
def _close(_):
    c = g.pop("db", None)
    if c:
        c.close()


@app.after_request
def _headers(r):
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["X-Frame-Options"] = "DENY"
    r.headers["Referrer-Policy"] = "same-origin"
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; "
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
    if request.path.startswith("/api/"):
        r.headers["Cache-Control"] = "no-store"
    return r


@app.errorhandler(ApiError)
def _api_error(e):
    return jsonify(error=e.msg, field=e.field), e.status


@app.errorhandler(D.IntegrityError)
def _integrity(e):
    m = str(e)
    if "UNIQUE" in m or "unique constraint" in m or "duplicate key" in m:
        return jsonify(error="Registro duplicado (valor já cadastrado)."), 409
    return jsonify(error="Operação recusada pelo banco de dados: " + m.split(":")[0]), 400


@app.errorhandler(D.DatabaseError)
def _dberr(e):
    if "imutáv" in str(e) or "não podem" in str(e):
        return jsonify(error=str(e)), 400
    app.logger.exception(e)
    return jsonify(error="Erro interno no banco de dados."), 500


@app.errorhandler(404)
def _404(e):
    if request.path.startswith("/api/"):
        return jsonify(error="Não encontrado"), 404
    return send_from_directory(app.static_folder, "index.html")


@app.errorhandler(413)
def _413(e):
    return jsonify(error="Arquivo/dados grandes demais"), 413


@app.errorhandler(Exception)
def _500(e):
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        return e
    app.logger.exception(e)
    return jsonify(error="Erro interno do servidor."), 500


@app.before_request
def _csrf():
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.path.startswith("/api/"):
        tok = session.get("csrf")
        if not session.get("uid") and request.path != "/api/login" and not tok:
            return jsonify(error="Faça login para continuar"), 401
        if not tok or not secrets.compare_digest(tok, request.headers.get("X-CSRF-Token", "")):
            return jsonify(error="Sessão inválida. Recarregue a página."), 403


def cu():
    if "user" in g:
        return g.user
    uid = session.get("uid")
    g.user = None
    if uid:
        u = q1(get_db(), "SELECT id,name,email,role,active,avatar,phone,must_change_pw,store_id FROM users WHERE id=?", (uid,))
        if u and u["active"]:
            g.user = u
        else:
            session.pop("uid", None)
    return g.user


def login_required(f):
    @wraps(f)
    def w(*a, **k):
        if not cu():
            return jsonify(error="Faça login para continuar"), 401
        return f(*a, **k)
    return w


def admin_required(f):
    @wraps(f)
    @login_required
    def w(*a, **k):
        if cu()["role"] != "admin":
            return jsonify(error="Acesso restrito ao administrador"), 403
        return f(*a, **k)
    return w


def is_general(u=None):
    """Administrador geral: admin sem loja fixa, enxerga e escolhe qualquer loja."""
    u = u or cu()
    return bool(u) and u["role"] == "admin" and not u.get("store_id")


def general_required(f):
    """Cadastros compartilhados entre as lojas (catálogo, preços, regras, configurações): só o administrador geral."""
    @wraps(f)
    @login_required
    def w(*a, **k):
        if not is_general():
            return jsonify(error="Apenas o administrador geral pode alterar isso, pois vale para todas as lojas"), 403
        return f(*a, **k)
    return w


def store_ctx():
    """Loja em uso: a do usuário; no admin geral, a escolhida no topo da tela (None = todas as lojas)."""
    u = cu()
    if u.get("store_id"):
        return u["store_id"]
    if u["role"] == "admin":
        sid = session.get("store")
        if sid == 0:                      # "Todas as lojas" escolhido de propósito (só consulta)
            return None
        if sid and q1(get_db(), "SELECT 1 x FROM stores WHERE id=? AND active=1", (sid,)):
            return sid
        first = q1(get_db(), "SELECT MIN(id) id FROM stores WHERE active=1")   # padrão: a primeira loja ativa
        return first["id"] if first else None
    return None


def require_store():
    sid = store_ctx()
    if not sid:
        raise ApiError("Escolha uma loja no topo da tela para continuar", 409)
    return sid


def store_where(col, params):
    """Filtro SQL da loja em uso (nada quando o admin geral está vendo todas)."""
    sid = store_ctx()
    if sid:
        params.append(sid)
        return f" AND {col}=?"
    return ""


def body():
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def ip():
    return request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip()


def s(v, n=200):
    return (str(v).strip()[:n]) if v is not None else ""


def need(d, key, label=None):
    v = s(d.get(key))
    if not v:
        raise ApiError(f"Informe {label or key}", field=key)
    return v


def flag(v):
    return 1 if v in (1, True, "1", "true", "on") else 0


def digits(v):
    return re.sub(r"\D", "", v or "")


def valid_cpf(c):
    if len(c) != 11 or c == c[0] * 11:
        return False
    for n in (9, 10):
        t = sum(int(c[i]) * (n + 1 - i) for i in range(n))
        if (t * 10 % 11) % 10 != int(c[n]):
            return False
    return True


def valid_cnpj(c):
    if len(c) != 14 or c == c[0] * 14:
        return False
    for n in (12, 13):
        w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2][-n:] if n == 12 else [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        t = sum(int(c[i]) * w[i] for i in range(n))
        if (t % 11 < 2 and int(c[n]) != 0) or (t % 11 >= 2 and int(c[n]) != 11 - t % 11):
            return False
    return True


PHOTO_KB = 400


def img_data(v, maxkb):
    v = v or ""
    if v == "":
        return ""
    if not re.match(r"^data:image/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$", v):
        raise ApiError("Imagem inválida (use PNG, JPG, WEBP ou SVG)")
    if len(v) > maxkb * 1366:
        raise ApiError(f"Imagem grande demais (máx. {maxkb} KB)")
    return v


period = L.period
_next_day = L.next_day


# ------------------------------------------------------------------ páginas
@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/sw.js")
def service_worker():
    r = send_from_directory(app.static_folder, "sw.js", mimetype="text/javascript")
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.get("/manifest.webmanifest")
def manifest():
    r = send_from_directory(app.static_folder, "manifest.webmanifest", mimetype="application/manifest+json")
    r.headers["Cache-Control"] = "no-cache"
    return r


@app.get("/api/branding")
def branding():
    st = get_settings(get_db())
    return jsonify(store_name=st["store_name"], tagline=st["store_tagline"], logo=st["logo"])


def store_info():
    db, u = get_db(), cu()
    if not u:
        return None, []
    if is_general(u):
        stores = q(db, "SELECT id,name FROM stores WHERE active=1 ORDER BY id")
    else:
        stores = q(db, "SELECT id,name FROM stores WHERE id=?", (u["store_id"],))
    sid = store_ctx() if u else None
    cur = next((x for x in stores if x["id"] == sid), None)
    return cur, stores


@app.get("/api/me")
def me():
    if "csrf" not in session:
        session["csrf"] = secrets.token_hex(24)
    u = cu()
    st = get_settings(get_db())
    cur, stores = store_info()
    return jsonify(user=u, csrf=session["csrf"], branding={"store_name": st["store_name"], "tagline": st["store_tagline"], "logo": st["logo"]},
                   store={"current": cur, "stores": stores, "general": is_general(u) if u else False, "multi": q1(get_db(), "SELECT COUNT(*) n FROM stores WHERE active=1")["n"] > 1} if u else None,
                   settings={"seller_max_discount_pct": float(st["seller_max_discount_pct"]), "allow_oversell": st["allow_oversell"] == "1"})


@app.post("/api/me/store")
@login_required
def set_store():
    if not is_general():
        raise ApiError("Você só tem acesso à sua loja", 403)
    sid = body().get("store_id")
    if sid in (None, "", 0, "0"):
        session["store"] = 0
    else:
        if not q1(get_db(), "SELECT 1 x FROM stores WHERE id=? AND active=1", (sid,)):
            raise ApiError("Loja não encontrada", 404)
        session["store"] = int(sid)
    return me()


@app.post("/api/login")
def login():
    d = body()
    db = get_db()
    email, pw = s(d.get("email")).lower(), d.get("password") or ""
    u = q1(db, "SELECT * FROM users WHERE email=?", (email,))
    msg = "E-mail ou senha incorretos"
    if u and u["locked_until"] and u["locked_until"] > now_s():
        raise ApiError("Conta bloqueada temporariamente por tentativas inválidas. Tente em alguns minutos.", 429)
    ok = check_password_hash(u["password_hash"] if u else _DUMMY_HASH, pw)
    if not u or not ok:
        if u:
            n = u["failed_logins"] + 1
            lock = (D.now() + timedelta(minutes=10)).strftime("%Y-%m-%d %H:%M:%S") if n >= 5 else None
            db.execute("UPDATE users SET failed_logins=?, locked_until=? WHERE id=?", (0 if lock else n, lock, u["id"]))
        audit(db, None, "login.falha", "user", email, ip=ip())
        time.sleep(0.4)
        raise ApiError(msg, 401)
    if not u["active"]:
        raise ApiError("Usuário inativo. Fale com o administrador.", 403)
    db.execute("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?", (u["id"],))
    session.clear()
    session.permanent = True
    session["uid"] = u["id"]
    session["csrf"] = secrets.token_hex(24)
    audit(db, u, "login", "user", u["id"], ip=ip())
    g.pop("user", None)
    return me()


@app.post("/api/logout")
@login_required
def logout():
    audit(get_db(), cu(), "logout", "user", cu()["id"], ip=ip())
    session.clear()
    return jsonify(ok=True)


@app.post("/api/me/password")
@login_required
def change_password():
    d, db, u = body(), get_db(), cu()
    row = q1(db, "SELECT password_hash FROM users WHERE id=?", (u["id"],))
    if not check_password_hash(row["password_hash"], d.get("current") or ""):
        raise ApiError("Senha atual incorreta", 400, "current")
    new = d.get("new") or ""
    if len(new) < 8 or new == d.get("current"):
        raise ApiError("A nova senha deve ter ao menos 8 caracteres e ser diferente da atual", 400, "new")
    db.execute("UPDATE users SET password_hash=?, must_change_pw=0 WHERE id=?", (generate_password_hash(new), u["id"]))
    audit(db, u, "senha.alterar", "user", u["id"], ip=ip())
    return jsonify(ok=True)


@app.post("/api/me/avatar")
@login_required
def set_avatar():
    v = img_data(body().get("avatar"), 150)
    get_db().execute("UPDATE users SET avatar=? WHERE id=?", (v or None, cu()["id"]))
    return jsonify(ok=True)


# ------------------------------------------------------------------ configurações
@app.get("/api/settings")
@general_required
def settings_get():
    return jsonify(get_settings(get_db()))


@app.put("/api/settings")
@general_required
def settings_put():
    d, db = body(), get_db()
    upd = {}
    if "store_name" in d:
        upd["store_name"] = need(d, "store_name", "o nome da loja")[:80]
    if "store_tagline" in d:
        upd["store_tagline"] = s(d["store_tagline"], 120)
    if "logo" in d:
        upd["logo"] = img_data(d["logo"], 300)
    if "allow_oversell" in d:
        upd["allow_oversell"] = "1" if flag(d["allow_oversell"]) else "0"
    if "seller_max_discount_pct" in d:
        try:
            v = float(d["seller_max_discount_pct"])
        except (TypeError, ValueError):
            raise ApiError("Percentual inválido")
        if not 0 <= v <= 100:
            raise ApiError("Percentual deve estar entre 0 e 100")
        upd["seller_max_discount_pct"] = str(v)
    if "commission_cancel_policy" in d:
        if d["commission_cancel_policy"] not in ("clawback", "keep_paid"):
            raise ApiError("Política inválida")
        upd["commission_cancel_policy"] = d["commission_cancel_policy"]
    with tx(db):
        for k, v in upd.items():
            db.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (k, v))
        audit(db, cu(), "config.alterar", "settings", None, {k: (v if k != "logo" else "[imagem]") for k, v in upd.items()}, ip())
    return jsonify(get_settings(db))


# ------------------------------------------------------------------ usuários
def user_row(r):
    r = dict(r)
    r.pop("password_hash", None)
    return r


def check_store_for(user_role, store_id):
    """Quem não é admin geral precisa ter loja; vale só para lojas existentes."""
    if store_id in (None, "", 0, "0"):
        if user_role == "vendedor":
            raise ApiError("Escolha a loja do vendedor", field="store_id")
        return None
    if not q1(get_db(), "SELECT 1 x FROM stores WHERE id=?", (store_id,)):
        raise ApiError("Loja inválida", field="store_id")
    return int(store_id)


@app.get("/api/users")
@admin_required
def users_list():
    par = []
    where = "1=1"
    if not is_general():
        where += " AND u.store_id=?"; par.append(cu()["store_id"])
    return jsonify(q(get_db(), "SELECT u.id,u.name,u.email,u.role,u.active,u.phone,u.avatar,u.must_change_pw,u.created_at,u.store_id,st.name store "
                               f"FROM users u LEFT JOIN stores st ON st.id=u.store_id WHERE {where} ORDER BY u.role, u.name", par))


@app.post("/api/users")
@admin_required
def users_create():
    d, db = body(), get_db()
    name, email = need(d, "name", "o nome"), need(d, "email", "o e-mail").lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise ApiError("E-mail inválido", field="email")
    role = d.get("role")
    if role not in ("admin", "vendedor"):
        raise ApiError("Perfil inválido", field="role")
    if not is_general():     # admin de loja só cria vendedores da própria loja
        if role != "vendedor":
            raise ApiError("Apenas o administrador geral cria administradores", 403, "role")
        d["store_id"] = cu()["store_id"]
    store_id = check_store_for(role, d.get("store_id"))
    pw = d.get("password") or ""
    if len(pw) < 8:
        raise ApiError("A senha deve ter ao menos 8 caracteres", field="password")
    with tx(db):
        uid = db.execute("INSERT INTO users(name,email,password_hash,role,phone,must_change_pw,store_id,created_at) VALUES(?,?,?,?,?,1,?,?)",
                         (name, email, generate_password_hash(pw), role, s(d.get("phone"), 30), store_id, now_s())).lastrowid
        audit(db, cu(), "usuario.criar", "user", uid, {"email": email, "role": role, "loja": store_id}, ip())
    return jsonify(id=uid), 201


@app.put("/api/users/<int:uid>")
@admin_required
def users_update(uid):
    d, db = body(), get_db()
    u = q1(db, "SELECT * FROM users WHERE id=?", (uid,))
    if not u or (not is_general() and u["store_id"] != cu()["store_id"]):
        raise ApiError("Usuário não encontrado", 404)
    sets, vals = [], []
    if "name" in d:
        sets.append("name=?"); vals.append(need(d, "name", "o nome"))
    if "email" in d:
        e = need(d, "email").lower()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", e):
            raise ApiError("E-mail inválido", field="email")
        sets.append("email=?"); vals.append(e)
    if "phone" in d:
        sets.append("phone=?"); vals.append(s(d["phone"], 30))
    if "role" in d:
        if d["role"] not in ("admin", "vendedor"):
            raise ApiError("Perfil inválido")
        if not is_general() and d["role"] != u["role"]:
            raise ApiError("Apenas o administrador geral altera o perfil", 403, "role")
        sets.append("role=?"); vals.append(d["role"])
    if "store_id" in d:
        if not is_general():
            raise ApiError("Apenas o administrador geral muda a loja", 403, "store_id")
        sets.append("store_id=?"); vals.append(check_store_for(d.get("role", u["role"]), d["store_id"]))
    if "active" in d:
        sets.append("active=?"); vals.append(flag(d["active"]))
    if d.get("password"):
        if len(d["password"]) < 8:
            raise ApiError("A senha deve ter ao menos 8 caracteres", field="password")
        sets += ["password_hash=?", "must_change_pw=1", "failed_logins=0", "locked_until=NULL"]
        vals.append(generate_password_hash(d["password"]))
    if not sets:
        return jsonify(ok=True)
    with tx(db):
        db.execute(f"UPDATE users SET {','.join(sets)} WHERE id=?", vals + [uid])
        if db.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1 AND store_id IS NULL").fetchone()[0] == 0:
            raise ApiError("Deve existir ao menos um administrador geral ativo")
        audit(db, cu(), "usuario.alterar", "user", uid, {k: ("[nova senha]" if k == "password" else v) for k, v in d.items()}, ip())
    return jsonify(ok=True)


# ------------------------------------------------------------------ lojas
@app.get("/api/stores")
@admin_required
def stores_list():
    db = get_db()
    rows = q(db, "SELECT id,name,active,created_at FROM stores ORDER BY id")
    if not is_general():
        rows = [r for r in rows if r["id"] == cu()["store_id"]]
    return jsonify(rows)


@app.put("/api/stores")
@general_required
def stores_put():
    d, db = body(), get_db()
    name = need(d, "name", "o nome da loja")[:80]
    with tx(db):
        if d.get("id"):
            if not q1(db, "SELECT 1 x FROM stores WHERE id=?", (d["id"],)):
                raise ApiError("Loja não encontrada", 404)
            db.execute("UPDATE stores SET name=?, active=? WHERE id=?", (name, flag(d.get("active", 1)), d["id"]))
            sid = d["id"]
        else:
            sid = db.execute("INSERT INTO stores(name,active,created_at) VALUES(?,?,?)", (name, flag(d.get("active", 1)), now_s())).lastrowid
        audit(db, cu(), "loja.salvar", "store", sid, {"name": name}, ip())
    return jsonify(id=sid)


@app.get("/api/sellers")
@admin_required
def sellers():
    par = []
    sw = store_where("store_id", par)
    return jsonify(q(get_db(), f"SELECT id,name,avatar,store_id FROM users WHERE role='vendedor' AND active=1{sw} ORDER BY name", par))


# ------------------------------------------------------------------ categorias e fornecedores
@app.get("/api/categories")
@login_required
def categories():
    return jsonify(q(get_db(), "SELECT id,name,active FROM categories ORDER BY id"))


@app.post("/api/categories")
@general_required
def categories_create():
    name = need(body(), "name", "o nome")
    cid = get_db().execute("INSERT INTO categories(name) VALUES(?)", (name,)).lastrowid
    return jsonify(id=cid), 201


@app.get("/api/suppliers")
@admin_required
def suppliers():
    return jsonify(q(get_db(), "SELECT * FROM suppliers ORDER BY name"))


@app.post("/api/suppliers")
@general_required
def suppliers_create():
    d, db = body(), get_db()
    sid = db.execute("INSERT INTO suppliers(name,doc,phone,email,notes) VALUES(?,?,?,?,?)",
                     (need(d, "name", "o nome"), s(d.get("doc"), 20), s(d.get("phone"), 30), s(d.get("email"), 100), s(d.get("notes"), 500))).lastrowid
    return jsonify(id=sid), 201


@app.put("/api/suppliers/<int:sid>")
@general_required
def suppliers_update(sid):
    d, db = body(), get_db()
    db.execute("UPDATE suppliers SET name=?,doc=?,phone=?,email=?,notes=?,active=? WHERE id=?",
               (need(d, "name", "o nome"), s(d.get("doc"), 20), s(d.get("phone"), 30), s(d.get("email"), 100), s(d.get("notes"), 500),
                flag(d.get("active", 1)), sid))
    return jsonify(ok=True)


# ------------------------------------------------------------------ produtos e estoque
PRODUCT_COLS = ("p.id,p.sku,p.name,p.category_id,p.brand,p.model,p.description,p.cost_price,p.sale_price,"
                "p.supplier_id,p.unit,p.kind,p.active,p.created_at")


def stock_cols():
    """Colunas stock_qty/min_stock da loja em uso (soma das lojas quando o admin geral vê todas) + parâmetros."""
    sid = store_ctx()
    if sid:
        return ("COALESCE((SELECT ps.qty FROM product_stock ps WHERE ps.product_id=p.id AND ps.store_id=?),0)",
                "COALESCE((SELECT ps.min_qty FROM product_stock ps WHERE ps.product_id=p.id AND ps.store_id=?),0)", [sid])
    return ("COALESCE((SELECT SUM(ps.qty) FROM product_stock ps WHERE ps.product_id=p.id),0)",
            "COALESCE((SELECT SUM(ps.min_qty) FROM product_stock ps WHERE ps.product_id=p.id),0)", [])


def public_product(p):
    return {k: p[k] for k in ("id", "sku", "name", "category_id", "category", "brand", "model", "description",
                              "sale_price", "stock_qty", "unit", "kind", "active", "img_v")} | {"low": p["stock_qty"] <= p["min_stock"] and p["kind"] == "product"}


@app.get("/api/product-models")
@login_required
def product_models():
    """Modelos (linhas) de piscina cadastrados, para os filtros de produtos e da tela de venda."""
    rows = q(get_db(), "SELECT DISTINCT model FROM products WHERE model IS NOT NULL AND model<>'' AND active=1 ORDER BY model")
    return jsonify([r["model"] for r in rows])


@app.get("/api/products")
@login_required
def products_list():
    db, a, u = get_db(), request.args, cu()
    sq, mq, sp = stock_cols()
    where, par = [], []
    if a.get("q"):
        like = f"%{a['q'].strip()}%"
        where.append("(p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ? OR p.model LIKE ?)")
        par += [like] * 4
    if a.get("category_id"):
        where.append("p.category_id=?"); par.append(a["category_id"])
    if a.get("model"):
        where.append("p.model=?"); par.append(a["model"])
    if a.get("kind") in ("product", "service"):
        where.append("p.kind=?"); par.append(a["kind"])
    if a.get("low") == "1":
        where.append(f"p.kind='product' AND {sq}<={mq}"); par += sp + sp
    if u["role"] != "admin":
        where.append("p.active=1")
    elif a.get("active") in ("0", "1"):
        where.append("p.active=?"); par.append(a["active"])
    sql = (f"SELECT {PRODUCT_COLS}, {sq} stock_qty, {mq} min_stock, COALESCE(length(p.image),0) img_v, c.name category, s.name supplier FROM products p "
           "LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id" + (" WHERE " + " AND ".join(where) if where else "") +
           " ORDER BY p.name LIMIT 500")
    rows = q(db, sql, sp + sp + par)
    if u["role"] != "admin":
        rows = [public_product(p) for p in rows]   # vendedor NUNCA recebe custo/fornecedor/estoque mínimo
    return jsonify(rows)


def product_fields(d, partial=False):
    out = {}
    if not partial or "sku" in d:
        out["sku"] = need(d, "sku", "o código/SKU").upper()
    if not partial or "name" in d:
        out["name"] = need(d, "name", "o nome")
    if "category_id" in d:
        out["category_id"] = to_int(d["category_id"], "categoria", 1) if d["category_id"] else None
    for k in ("brand", "model", "unit"):
        if k in d:
            out[k] = s(d[k], 60) or ("un" if k == "unit" else None)
    if "description" in d:
        out["description"] = s(d["description"], 1000)
    for k, lbl in (("cost_price", "custo"), ("sale_price", "preço de venda")):
        if k in d:
            out[k] = to_int(d[k], lbl)
    if "min_stock" in d:   # estoque mínimo é por loja (gravado em product_stock)
        out["_min_stock"] = to_qty(d["min_stock"], "estoque mínimo") if float(d["min_stock"] or 0) > 0 else 0
    if "supplier_id" in d:
        out["supplier_id"] = to_int(d["supplier_id"], "fornecedor", 1) if d["supplier_id"] else None
    if "kind" in d:
        if d["kind"] not in ("product", "service"):
            raise ApiError("Tipo inválido")
        out["kind"] = d["kind"]
    if "active" in d:
        out["active"] = flag(d["active"])
    if "image" in d and d["image"] is not None:   # "" remove a foto; ausente/None mantém
        out["image"] = img_data(d["image"], PHOTO_KB) or None
    return out


def serve_image(table, pid):
    """Entrega a foto (data URL guardada no banco) como imagem comum, com cache no navegador."""
    row = q1(get_db(), f"SELECT image FROM {table} WHERE id=?", (pid,))
    m = re.match(r"^data:(image/[a-z+]+);base64,(.+)$", (row or {}).get("image") or "", re.S) if row else None
    if not m:
        return ("", 404)
    resp = make_response(base64.b64decode(m.group(2)))
    resp.headers["Content-Type"] = m.group(1)
    resp.headers["Cache-Control"] = "private, max-age=31536000, immutable"   # a URL muda com ?v= quando a foto muda
    return resp


@app.get("/api/products/<int:pid>/image")
@login_required
def product_image(pid):
    return serve_image("products", pid)


@app.get("/api/packages/<int:pid>/image")
@login_required
def package_image(pid):
    return serve_image("packages", pid)


@app.post("/api/products")
@general_required
def products_create():
    d, db = body(), get_db()
    f = product_fields(d)
    min_stock = f.pop("_min_stock", 0)
    init = float(d.get("stock_qty") or 0)
    if init < 0:
        raise ApiError("Estoque inicial inválido", field="stock_qty")
    store = store_ctx()
    if (init > 0 or min_stock > 0) and not store:
        raise ApiError("Escolha uma loja no topo da tela para informar o estoque inicial", 409, "stock_qty")
    f["created_at"] = now_s()
    with tx(db):
        pid = db.execute(f"INSERT INTO products({','.join(f)}) VALUES({','.join('?'*len(f))})", list(f.values())).lastrowid
        if f.get("kind", "product") == "product" and store:
            db.execute("INSERT INTO product_stock(product_id,store_id,qty,min_qty) VALUES(?,?,?,?)", (pid, store, init, min_stock))
            if init > 0:
                db.execute("INSERT INTO stock_movements(product_id,type,qty,balance_after,unit_cost,reason,user_id,store_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                           (pid, "entrada", init, init, f.get("cost_price"), "Estoque inicial", cu()["id"], store, now_s()))
        audit(db, cu(), "produto.criar", "product", pid, {"sku": f["sku"]}, ip())
    return jsonify(id=pid), 201


@app.put("/api/products/<int:pid>")
@general_required
def products_update(pid):
    d, db = body(), get_db()
    old = q1(db, "SELECT * FROM products WHERE id=?", (pid,))
    if not old:
        raise ApiError("Produto não encontrado", 404)
    f = product_fields(d, partial=True)  # estoque NÃO é editável aqui: só via movimentação
    min_stock = f.pop("_min_stock", None)
    store = store_ctx()
    if min_stock is not None and not store:
        min_stock = None    # estoque mínimo é de cada loja: só grava com uma loja escolhida
    if not f and min_stock is None:
        return jsonify(ok=True)
    with tx(db):
        if f:
            db.execute(f"UPDATE products SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [pid])
        if min_stock is not None:
            db.execute("INSERT INTO product_stock(product_id,store_id,qty,min_qty) VALUES(?,?,0,?) "
                       "ON CONFLICT(product_id,store_id) DO UPDATE SET min_qty=excluded.min_qty", (pid, store, min_stock))
        ch = {k: [old[k], v] for k, v in f.items() if k != "image" and old[k] != v}
        if "image" in f:
            ch["foto"] = "removida" if not f["image"] else "alterada"
        audit(db, cu(), "produto.alterar", "product", pid, ch, ip())
    return jsonify(ok=True)


@app.post("/api/stock/move")
@admin_required
def stock_move():
    d, db, u = body(), get_db(), cu()
    t = d.get("type")
    if t not in ("entrada", "saida", "ajuste"):
        raise ApiError("Tipo de movimentação inválido", field="type")
    reason = s(d.get("reason"), 300)
    if t != "entrada" and not reason:
        raise ApiError("Informe o motivo", field="reason")
    store = require_store()
    with tx(db):
        p = q1(db, "SELECT * FROM products WHERE id=?", (d.get("product_id"),))
        if not p:
            raise ApiError("Produto não encontrado", 404)
        if p["kind"] != "product":
            raise ApiError("Serviços não possuem estoque")
        cur = L.stock_get(db, p["id"], store)
        if t == "ajuste":
            try:
                counted = round(float(d.get("qty")), 3)
            except (TypeError, ValueError):
                raise ApiError("Quantidade inválida", field="qty")
            if counted < 0:
                raise ApiError("Quantidade contada não pode ser negativa", field="qty")
            delta, bal = round(counted - cur, 3), counted
        else:
            qty = to_qty(d.get("qty"))
            delta = qty if t == "entrada" else -qty
            bal = round(cur + delta, 3)
            if bal < 0:
                raise ApiError(f"Saída maior que o estoque ({cur:g})", 409, "qty")
        uc = None
        if t == "entrada" and d.get("unit_cost") not in (None, "") and is_general():
            uc = to_int(d["unit_cost"], "custo unitário")
            db.execute("UPDATE products SET cost_price=? WHERE id=?", (uc, p["id"]))
        L.stock_set(db, p["id"], store, bal)
        db.execute("INSERT INTO stock_movements(product_id,type,qty,balance_after,unit_cost,reason,user_id,store_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                   (p["id"], t, delta, bal, uc, reason or (f"Fornecedor: {s(d.get('supplier'))}" if d.get("supplier") else None), u["id"], store, now_s()))
        audit(db, u, "estoque." + t, "product", p["id"], {"delta": delta, "saldo": bal, "motivo": reason, "loja": store}, ip())
    return jsonify(balance=bal)


def int_arg(name):
    """Parâmetro inteiro da URL; vazio = 0; texto inválido = erro 400 (e não 500)."""
    v = request.args.get(name)
    if not v:
        return 0
    try:
        return int(v)
    except ValueError:
        raise ApiError(f"Valor inválido em {name}")


def date_arg(name):
    v = request.args.get(name, "")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
        raise ApiError("Data inválida (AAAA-MM-DD)")
    return v


@app.get("/api/stock/movements")
@admin_required
def stock_movements():
    a = request.args
    where, par = [], []
    sw = store_where("m.store_id", par)
    if sw:
        where.append(sw[5:])
    if a.get("product_id"):
        where.append("m.product_id=?"); par.append(a["product_id"])
    if a.get("type"):
        where.append("m.type=?"); par.append(a["type"])
    if a.get("category_id"):
        where.append("p.category_id=?"); par.append(a["category_id"])
    if a.get("from"):
        where.append("m.created_at>=?"); par.append(date_arg("from") + " 00:00:00")
    if a.get("to"):
        where.append("m.created_at<?"); par.append(_next_day(date_arg("to")) + " 00:00:00")
    sql = ("SELECT m.*, p.sku, p.name product, p.unit, u.name AS \"user\" FROM stock_movements m JOIN products p ON p.id=m.product_id "
           "LEFT JOIN users u ON u.id=m.user_id" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY m.id DESC LIMIT 500")
    return jsonify(q(get_db(), sql, par))


# ------------------------------------------------------------------ pacotes
def package_full(db, pkg, admin):
    sq, _, sp = stock_cols()
    items = q(db, f"SELECT pi.*, p.name, p.sku, p.unit, p.kind, {sq} stock_qty, p.cost_price FROM package_items pi "
                  "JOIN products p ON p.id=pi.product_id WHERE pi.package_id=? ORDER BY pi.id", sp + [pkg["id"]])
    avail = None
    for it in items:
        if it["kind"] == "product":
            n = int(it["stock_qty"] // it["qty"]) if it["qty"] > 0 else 0
            avail = n if avail is None else min(avail, n)
    out = {"id": pkg["id"], "name": pkg["name"], "description": pkg["description"], "sale_price": pkg["sale_price"],
           "allow_extras": pkg["allow_extras"], "active": pkg["active"], "available": avail, "img_v": pkg["img_v"], "model": pkg.get("model")}
    if admin:
        cost = sum(L.rnd(it["qty"] * (it["cost_override"] if it["cost_override"] is not None else it["cost_price"])) for it in items)
        rule = q1(db, "SELECT type,value,base FROM commission_rules WHERE scope='package' AND ref_id=? AND active=1", (pkg["id"],))
        out.update(cost_total=cost, gross_profit=pkg["sale_price"] - cost, commission_rule=rule,
                   items=[{k: it[k] for k in ("id", "product_id", "name", "sku", "unit", "qty", "cost_override", "price_alloc", "commission_eligible", "removable")}
                          | {"unit_cost": it["cost_override"] if it["cost_override"] is not None else it["cost_price"]} for it in items])
    else:  # vendedor: nomes e quantidades, sem custos nem rateio interno
        out["items"] = [{"id": it["id"], "name": it["name"], "unit": it["unit"], "qty": it["qty"], "removable": it["removable"],
                         "credit": L.rnd(it["price_alloc"] * it["qty"]) if it["removable"] else 0} for it in items]
    return out


@app.get("/api/packages")
@login_required
def packages_list():
    db, admin = get_db(), cu()["role"] == "admin"
    rows = q(db, "SELECT id,name,description,sale_price,allow_extras,active,created_at,COALESCE(length(image),0) img_v, "
                 "(SELECT p.model FROM package_items pi JOIN products p ON p.id=pi.product_id WHERE pi.package_id=packages.id ORDER BY pi.id LIMIT 1) model FROM packages"
                 + ("" if admin else " WHERE active=1") + " ORDER BY name")
    return jsonify([package_full(db, p, admin) for p in rows])


def save_package(db, pid, d):
    name = need(d, "name", "o nome do pacote")
    price = to_int(d.get("sale_price"), "preço final", 0)
    img = img_data(d["image"], PHOTO_KB) or None if d.get("image") is not None else False   # False = não mexer
    items = d.get("items") or []
    if not items:
        raise ApiError("Inclua ao menos um componente no pacote", field="items")
    if pid is None:
        pid = db.execute("INSERT INTO packages(name,description,sale_price,allow_extras,active,created_at) VALUES(?,?,?,?,?,?)",
                         (name, s(d.get("description"), 1000), price, flag(d.get("allow_extras", 1)), flag(d.get("active", 1)), now_s())).lastrowid
        if img:
            db.execute("UPDATE packages SET image=? WHERE id=?", (img, pid))
    else:
        db.execute("UPDATE packages SET name=?,description=?,sale_price=?,allow_extras=?,active=? WHERE id=?",
                   (name, s(d.get("description"), 1000), price, flag(d.get("allow_extras", 1)), flag(d.get("active", 1)), pid))
        if img is not False:
            db.execute("UPDATE packages SET image=? WHERE id=?", (img, pid))
        db.execute("DELETE FROM package_items WHERE package_id=?", (pid,))
    seen = set()
    for it in items:
        p = q1(db, "SELECT id FROM products WHERE id=?", (it.get("product_id"),))
        if not p:
            raise ApiError("Componente inválido")
        if p["id"] in seen:
            raise ApiError("Componente repetido no pacote — some as quantidades")
        seen.add(p["id"])
        co = it.get("cost_override")
        db.execute("INSERT INTO package_items(package_id,product_id,qty,cost_override,price_alloc,commission_eligible,removable) VALUES(?,?,?,?,?,?,?)",
                   (pid, p["id"], to_qty(it.get("qty", 1)), None if co in (None, "") else to_int(co, "custo do componente"),
                    to_int(it.get("price_alloc") or 0, "valor do componente"), flag(it.get("commission_eligible", 1)), flag(it.get("removable", 0))))
    cr = d.get("commission")
    if cr and cr.get("type") in ("percent", "fixed"):
        try:
            val = float(cr.get("value"))
        except (TypeError, ValueError):
            raise ApiError("Valor de comissão inválido")
        if val < 0 or (cr["type"] == "percent" and val > 100):
            raise ApiError("Valor de comissão inválido")
        base = cr.get("base") if cr.get("base") in ("total", "eligible") else "total"
        db.execute("INSERT INTO commission_rules(scope,ref_id,type,value,base,active,updated_at) VALUES('package',?,?,?,?,1,?) "
                   "ON CONFLICT(scope,ref_id) DO UPDATE SET type=excluded.type,value=excluded.value,base=excluded.base,active=1,updated_at=excluded.updated_at",
                   (pid, cr["type"], val, base, now_s()))
    elif cr is None or cr == {}:
        db.execute("UPDATE commission_rules SET active=0 WHERE scope='package' AND ref_id=?", (pid,))
    return pid


@app.post("/api/packages")
@general_required
def packages_create():
    db = get_db()
    with tx(db):
        pid = save_package(db, None, body())
        audit(db, cu(), "pacote.criar", "package", pid, None, ip())
    return jsonify(id=pid), 201


@app.put("/api/packages/<int:pid>")
@general_required
def packages_update(pid):
    db = get_db()
    if not q1(db, "SELECT 1 x FROM packages WHERE id=?", (pid,)):
        raise ApiError("Pacote não encontrado", 404)
    with tx(db):
        save_package(db, pid, body())
        audit(db, cu(), "pacote.alterar", "package", pid, None, ip())
    return jsonify(ok=True)


# ------------------------------------------------------------------ clientes
def seller_customer_filter(u):
    """Clientes são por loja. Vendedor ainda só vê os que cadastrou ou vendeu."""
    par = []
    sw = store_where("c.store_id", par)
    if u["role"] == "admin":
        return sw, par
    return sw + " AND (c.created_by=? OR c.id IN (SELECT customer_id FROM sales WHERE seller_id=?))", par + [u["id"], u["id"]]


@app.get("/api/customers")
@login_required
def customers_list():
    u, a = cu(), request.args
    extra, par = seller_customer_filter(u)
    where = "c.walkin=0" + extra
    if a.get("q"):
        qv = a["q"].strip()
        like = f"%{qv}%"
        # só números/pontuação (CPF, CNPJ, telefone): compara pelos dígitos, que é como ficam gravados
        num = f"%{digits(qv)}%" if digits(qv) and not any(ch.isalpha() for ch in qv) else like
        where += " AND (c.name LIKE ? OR c.doc LIKE ? OR c.phone LIKE ? OR c.whatsapp LIKE ?)"
        par += [like, num, num, like]
    rows = q(get_db(), f"SELECT c.id,c.name,c.doc,c.phone,c.whatsapp,c.email,c.address,c.city,c.notes,c.created_at, "
                       f"(SELECT COUNT(*) FROM sales s WHERE s.customer_id=c.id AND s.status='confirmed'"
                       f"{'' if u['role']=='admin' else ' AND s.seller_id='+str(u['id'])}) purchases, "
                       f"(SELECT MAX(created_at) FROM sales s WHERE s.customer_id=c.id AND s.status='confirmed'"
                       f"{'' if u['role']=='admin' else ' AND s.seller_id='+str(u['id'])}) last_purchase "
                       f"FROM customers c WHERE {where} ORDER BY c.name LIMIT 300", par)
    return jsonify(rows)


def customer_fields(d):
    name = need(d, "name", "o nome do cliente")
    doc = digits(d.get("doc"))
    if doc and not (valid_cpf(doc) or valid_cnpj(doc)):
        raise ApiError("CPF/CNPJ inválido", field="doc")
    email = s(d.get("email"), 100)
    if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise ApiError("E-mail inválido", field="email")
    return dict(name=name, doc=doc or None, phone=digits(d.get("phone"))[:15] or None, whatsapp=digits(d.get("whatsapp"))[:15] or None,
                email=email or None, address=s(d.get("address"), 300) or None, city=s(d.get("city"), 80) or None, notes=s(d.get("notes"), 1000) or None)


@app.post("/api/customers")
@login_required
def customers_create():
    db, u = get_db(), cu()
    f = customer_fields(body())
    store = require_store()
    if f["doc"] and q1(db, "SELECT 1 x FROM customers WHERE doc=? AND store_id=?", (f["doc"], store)):
        raise ApiError("CPF/CNPJ já cadastrado." + ("" if u["role"] == "admin" else " Peça ao administrador para vinculá-lo a você."), 409, "doc")
    f.update(created_by=u["id"], store_id=store, created_at=now_s())
    cid = db.execute(f"INSERT INTO customers({','.join(f)}) VALUES({','.join('?'*len(f))})", list(f.values())).lastrowid
    audit(db, u, "cliente.criar", "customer", cid, None, ip())
    return jsonify(id=cid, name=f["name"]), 201


@app.put("/api/customers/<int:cid>")
@login_required
def customers_update(cid):
    db, u = get_db(), cu()
    extra, par = seller_customer_filter(u)
    if not q1(db, "SELECT 1 x FROM customers c WHERE c.id=?" + extra, [cid] + par):
        raise ApiError("Cliente não encontrado", 404)
    f = customer_fields(body())
    if f["doc"] and q1(db, "SELECT 1 x FROM customers WHERE doc=? AND id<>? AND store_id=(SELECT store_id FROM customers WHERE id=?)", (f["doc"], cid, cid)):
        raise ApiError("CPF/CNPJ já cadastrado em outro cliente", 409, "doc")
    db.execute(f"UPDATE customers SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [cid])
    audit(db, u, "cliente.alterar", "customer", cid, None, ip())
    return jsonify(ok=True)


@app.get("/api/customers/<int:cid>")
@login_required
def customers_get(cid):
    db, u = get_db(), cu()
    extra, par = seller_customer_filter(u)
    c = q1(db, "SELECT c.* FROM customers c WHERE c.id=?" + extra, [cid] + par)
    if not c:
        raise ApiError("Cliente não encontrado", 404)
    sf, sp = ("", []) if u["role"] == "admin" else (" AND s.seller_id=?", [u["id"]])
    c["sales"] = q(db, "SELECT s.id,s.number,s.created_at,s.total,s.status,s.payment_method,u.name seller FROM sales s JOIN users u ON u.id=s.seller_id "
                       "WHERE s.customer_id=?" + sf + " ORDER BY s.id DESC", [cid] + sp)
    return jsonify(c)


# ------------------------------------------------------------------ vendas
def pay_label(m):
    return m


def sale_store_guard(sale, u):
    """Admin de loja e vendedor só alcançam vendas da própria loja (404, para não revelar que existe)."""
    if not sale or (store_ctx() and sale["store_id"] != store_ctx()):
        raise ApiError("Venda não encontrada", 404)


@app.post("/api/sales/preview")
@login_required
def sale_preview():
    db, u = get_db(), cu()
    d = body()
    seller = u
    if u["role"] == "admin" and d.get("seller_id"):
        seller = q1(db, "SELECT id,name,role,store_id FROM users WHERE id=? AND role='vendedor' AND active=1", (d["seller_id"],)) or u
    keep, old_need = None, None
    if d.get("edit_sale_id"):   # prévia de edição: mantém os preços originais e confere só a diferença de estoque
        sale = q1(db, "SELECT * FROM sales WHERE id=?", (d["edit_sale_id"],))
        sale_store_guard(sale, u)
        L.edit_guard(db, sale, u)
        _, keep, old_need = L.sale_old_state(db, sale["id"])
        if u["role"] == "admin" and not d.get("seller_id"):
            seller = q1(db, "SELECT id,name,role,store_id FROM users WHERE id=?", (sale["seller_id"],)) or u
        elif u["role"] != "admin":
            seller = u
    d["_store_id"] = sale["store_id"] if d.get("edit_sale_id") else store_ctx()
    p = L.build_sale(db, seller, d, u, keep=keep)
    if old_need is not None:
        p["stock_issues"] = L.edit_stock_diff(db, old_need, p["need"], sale["store_id"])[1]
        L.check_receivables_edit(db, sale, p, u)
    out = {"gross": p["gross"], "discount": p["discount"], "items_discount": p["items_discount"],
           "general_discount": p["general_discount"], "freight": p["freight"], "install": p["install"], "other": p["other"],
           "total": p["total"], "stock_issues": p["stock_issues"], "commission": p["commission"]["amount"],
           "lines": [{"name": l["name"], "qty": l["qty"], "unit_price": l["unit_price"], "total": l["line_total"], "discount": l["discount"],
                      "components": [{"name": c["name"], "qty": c["qty"]} for c in l["comps"]]} for l in p["lines"]]}
    if u["role"] == "admin":
        out.update(cost_total=p["cost_total"], gross_profit=p["gross_profit"])
    return jsonify(out)


@app.post("/api/sales")
@login_required
def sale_create():
    db, u, d = get_db(), cu(), body()
    key = s(d.get("idempotency_key"), 80)
    if not key:
        raise ApiError("Chave de operação ausente")
    seller = u
    if u["role"] == "admin" and d.get("seller_id"):
        seller = q1(db, "SELECT id,name,role,store_id FROM users WHERE id=? AND role='vendedor' AND active=1", (d["seller_id"],))
        if not seller:
            raise ApiError("Vendedor inválido", field="seller_id")
    d["_store_id"] = store_ctx()
    with tx(db):
        plan = L.build_sale(db, seller, d, u)
        sid, dup = L.commit_sale(db, plan, seller, u, idem_key=key)
    row = q1(db, "SELECT number,total FROM sales WHERE id=?", (sid,))
    return jsonify(id=sid, number=row["number"], total=row["total"], duplicate=dup), 200 if dup else 201


@app.put("/api/sales/<int:sid>")
@login_required
def sale_edit(sid):
    db, u, d = get_db(), cu(), body()
    with tx(db):
        sale = q1(db, "SELECT * FROM sales WHERE id=?", (sid,))
        sale_store_guard(sale, u)
        if u["role"] != "admin" and sale["seller_id"] != u["id"]:
            raise ApiError("Venda não encontrada", 404)
        seller = q1(db, "SELECT id,name,role,store_id FROM users WHERE id=?", (sale["seller_id"],))
        if u["role"] == "admin" and d.get("seller_id"):
            seller = q1(db, "SELECT id,name,role,store_id FROM users WHERE id=? AND role='vendedor' AND active=1", (d["seller_id"],))
            if not seller:
                raise ApiError("Vendedor inválido", field="seller_id")
        plan = L.edit_sale(db, sid, d, seller, u, ip())
    return jsonify(id=sid, number=sale["number"], total=plan["total"])


@app.get("/api/sales/<int:sid>/edit")
@login_required
def sale_edit_data(sid):
    """Venda reconstruída no formato da tela de venda, para edição."""
    db, u = get_db(), cu()
    sale = sale_visible(db, sid, u)
    L.edit_guard(db, sale, u)
    rows, _, _ = L.sale_old_state(db, sid)
    cust = q1(db, "SELECT id,name,phone,doc,walkin FROM customers WHERE id=?", (sale["customer_id"],))
    cart, last_pkg = [], None
    for r in rows:
        if r["kind"] == "package":
            pitems = q(db, "SELECT id,product_id FROM package_items WHERE package_id=?", (r["package_id"],))
            have = {c["product_id"] for c in rows if c["parent_id"] == r["id"]}
            last_pkg = {"type": "package", "package_id": r["package_id"], "name": r["name"], "qty": int(r["qty"]),
                        "removed": [pi["id"] for pi in pitems if pi["product_id"] not in have], "extras": [],
                        "discount": r["discount"]}
            cart.append(last_pkg)
        elif r["kind"] == "product":
            if r["name"].endswith(" (adicional)") and last_pkg is not None:
                last_pkg["extras"].append({"product_id": r["product_id"], "name": r["name"][:-12], "qty": r["qty"], "discount": r["discount"]})
            else:
                last_pkg = None
                cart.append({"type": "product", "product_id": r["product_id"], "name": r["name"], "qty": r["qty"],
                             "price": r["unit_price"], "discount": r["discount"]})
    items_disc = sum(r["discount"] for r in rows if r["kind"] in ("product", "package"))
    return jsonify(number=sale["number"], customer=cust, seller_id=sale["seller_id"], cart=cart,
                   discount=sale["discount"] - items_disc, freight=sale["freight"], install=sale["install"], other=sale["other"],
                   payment_method=sale["payment_method"], installments=sale["installments"],
                   down_payment=sale["down_payment"], notes=sale["notes"] or "")


def sale_visible(db, sid, u):
    s_ = q1(db, "SELECT s.*, c.name customer_name, u.name seller_name FROM sales s JOIN customers c ON c.id=s.customer_id "
                "JOIN users u ON u.id=s.seller_id WHERE s.id=?", (sid,))
    sale_store_guard(s_, u)
    if u["role"] != "admin" and s_["seller_id"] != u["id"]:
        raise ApiError("Venda não encontrada", 404)  # 404 (e não 403) para não revelar existência
    return s_


@app.get("/api/sales")
@login_required
def sales_list():
    db, u, a = get_db(), cu(), request.args
    f, t, t0, t1 = period({"from": a.get("from") or "2000-01-01", "to": a.get("to") or "2999-12-31"})
    where, par = ["s.created_at>=?", "s.created_at<?"], [t0, t1]
    sw = store_where("s.store_id", par)
    if sw:
        where.append(sw[5:])
    if u["role"] != "admin":
        where.append("s.seller_id=?"); par.append(u["id"])
    elif a.get("seller_id"):
        where.append("s.seller_id=?"); par.append(a["seller_id"])
    if a.get("status") in ("confirmed", "cancelled", "refunded"):
        where.append("s.status=?"); par.append(a["status"])
    if a.get("customer_id"):
        where.append("s.customer_id=?"); par.append(a["customer_id"])
    if a.get("q"):
        where.append("(s.number LIKE ? OR c.name LIKE ?)"); par += [f"%{a['q']}%"] * 2
    cols = "s.id,s.number,s.created_at,s.status,s.total,s.payment_method,s.installments,c.name customer,u.name seller"
    if u["role"] == "admin":
        cols += ",s.cost_total+s.freight_cost+s.install_cost+s.other_cost cost,s.gross_profit,s.costs_confirmed,sc.amount commission,sc.status commission_status"
    else:
        cols += ",sc.amount commission,sc.status commission_status"
    rows = q(db, f"SELECT {cols} FROM sales s JOIN customers c ON c.id=s.customer_id JOIN users u ON u.id=s.seller_id "
                 f"LEFT JOIN sale_commissions sc ON sc.sale_id=s.id AND sc.kind='normal' WHERE {' AND '.join(where)} ORDER BY s.id DESC LIMIT 500", par)
    return jsonify(rows)


@app.get("/api/sales/<int:sid>")
@login_required
def sale_get(sid):
    db, u = get_db(), cu()
    s_ = sale_visible(db, sid, u)
    admin = u["role"] == "admin"
    items = q(db, "SELECT id,parent_id,kind,product_id,package_id,name,qty,unit_price,line_total,discount,net_revenue,unit_cost,cost_total, COALESCE((SELECT length(p.image) FROM products p WHERE p.id=sale_items.product_id),0) p_img, COALESCE((SELECT length(k.image) FROM packages k WHERE k.id=sale_items.package_id),0) k_img FROM sale_items WHERE sale_id=? ORDER BY id", (sid,))
    if not admin:
        items = [{k: v for k, v in it.items() if k not in ("unit_cost", "cost_total", "net_revenue")} for it in items]
    cm = q1(db, "SELECT id,kind,amount,status,base,snapshot,created_at,approved_at,paid_at FROM sale_commissions WHERE sale_id=? AND kind='normal'", (sid,))
    if cm and not admin:
        cm.pop("snapshot", None)
    s_["items"], s_["commission"] = items, cm
    if admin:
        s_["receivables"] = q(db, "SELECT * FROM receivables WHERE sale_id=? ORDER BY installment_no", (sid,))
    else:
        for k in ("cost_total", "freight_cost", "install_cost", "other_cost", "gross_profit", "costs_confirmed", "idem_key", "cancelled_by"):
            s_.pop(k, None)
    cust = q1(db, "SELECT name,doc,phone,whatsapp,address,city FROM customers WHERE id=?", (s_["customer_id"],))
    s_["customer"] = cust
    s_["store"] = {k: v for k, v in get_settings(db).items() if k in ("store_name", "store_tagline", "logo")}
    stn = q1(db, "SELECT name FROM stores WHERE id=?", (s_["store_id"],))
    if stn and q1(db, "SELECT COUNT(*) n FROM stores WHERE active=1")["n"] > 1:
        s_["store"]["store_name"] = f"{s_['store']['store_name']} — {stn['name']}"
    return jsonify(s_)


@app.post("/api/sales/<int:sid>/cancel")
@admin_required
def sale_cancel(sid):
    d, db = body(), get_db()
    reason = s(d.get("reason"), 500)
    if not reason:
        raise ApiError("Informe o motivo do cancelamento", field="reason")
    sale_store_guard(q1(db, "SELECT store_id FROM sales WHERE id=?", (sid,)), cu())
    with tx(db):
        L.cancel_sale(db, sid, cu(), d.get("status", "cancelled"), reason)
    return jsonify(ok=True)


@app.put("/api/sales/<int:sid>/costs")
@admin_required
def sale_costs(sid):
    d, db = body(), get_db()
    with tx(db):
        sl = q1(db, "SELECT * FROM sales WHERE id=?", (sid,))
        sale_store_guard(sl, cu())
        fc, ic, oc = (to_int(d.get(k, 0), k) for k in ("freight_cost", "install_cost", "other_cost"))
        gp = sl["total"] - sl["cost_total"] - fc - ic - oc
        db.execute("UPDATE sales SET freight_cost=?,install_cost=?,other_cost=?,costs_confirmed=1,gross_profit=? WHERE id=?", (fc, ic, oc, gp, sid))
        audit(db, cu(), "venda.custos", "sale", sid, {"frete": fc, "instalacao": ic, "outros": oc}, ip())
    return jsonify(gross_profit=gp)


# ------------------------------------------------------------------ comissões
@app.get("/api/commission-rules")
@admin_required
def rules_list():
    return jsonify(q(get_db(), "SELECT r.*, CASE r.scope WHEN 'category' THEN (SELECT name FROM categories WHERE id=r.ref_id) "
                               "WHEN 'product' THEN (SELECT name FROM products WHERE id=r.ref_id) "
                               "WHEN 'package' THEN (SELECT name FROM packages WHERE id=r.ref_id) ELSE 'Padrão (todos os produtos sem regra específica)' END ref_name "
                               "FROM commission_rules r ORDER BY CASE scope WHEN 'default' THEN 0 WHEN 'category' THEN 1 WHEN 'product' THEN 2 ELSE 3 END, id"))


@app.put("/api/commission-rules")
@general_required
def rules_put():
    d, db = body(), get_db()
    scope = d.get("scope")
    bulk = d.get("bulk") if scope == "package" else None   # "all" ou "model:<nome>"
    try:
        ref = int(d.get("ref_id") or 0)
    except (TypeError, ValueError):
        ref = 0
    if scope not in ("default", "category", "product", "package"):
        raise ApiError("Escopo inválido")
    if scope != "default" and not ref and not bulk:
        raise ApiError("Selecione o item da regra", field="ref_id")
    if d.get("type") not in ("percent", "fixed"):
        raise ApiError("Tipo inválido", field="type")
    try:
        val = float(d.get("value"))
    except (TypeError, ValueError):
        raise ApiError("Valor inválido", field="value")
    if val < 0 or (d["type"] == "percent" and val > 100):
        raise ApiError("Valor inválido", field="value")
    base = d.get("base") if d.get("base") in ("line", "total", "eligible") else ("total" if scope == "package" else "line")
    refs = [0 if scope == "default" else ref]
    if bulk:
        sql = ("SELECT id FROM packages pk WHERE active=1")
        par = []
        if bulk.startswith("model:"):
            sql += (" AND (SELECT p.model FROM package_items pi JOIN products p ON p.id=pi.product_id "
                    "WHERE pi.package_id=pk.id ORDER BY pi.id LIMIT 1)=?")
            par.append(bulk[6:])
        elif bulk != "all":
            raise ApiError("Seleção inválida", field="ref_id")
        refs = [r["id"] for r in q(db, sql, tuple(par))]
        if not refs:
            raise ApiError("Nenhum pacote encontrado para essa seleção", field="ref_id")
    with tx(db):
        for rid_ in refs:
            db.execute("INSERT INTO commission_rules(scope,ref_id,type,value,base,active,note,updated_at) VALUES(?,?,?,?,?,?,?,?) "
                       "ON CONFLICT(scope,ref_id) DO UPDATE SET type=excluded.type,value=excluded.value,base=excluded.base,"
                       "active=excluded.active,note=excluded.note,updated_at=excluded.updated_at",
                       (scope, rid_, d["type"], val, base, flag(d.get("active", 1)), s(d.get("note"), 200), now_s()))
        audit(db, cu(), "comissao.regra", "commission_rule", f"{scope}:{bulk or ref}",
              {"type": d["type"], "value": val, "base": base, "pacotes": len(refs) if bulk else None}, ip())
    return jsonify(ok=True, count=len(refs))


@app.delete("/api/commission-rules/<int:rid>")
@general_required
def rules_delete(rid):
    db = get_db()
    r = q1(db, "SELECT * FROM commission_rules WHERE id=?", (rid,))
    if not r:
        raise ApiError("Regra não encontrada", 404)
    if r["scope"] == "default":
        raise ApiError("A regra padrão não pode ser removida; altere o valor.")
    db.execute("DELETE FROM commission_rules WHERE id=?", (rid,))
    audit(db, cu(), "comissao.regra.remover", "commission_rule", rid, None, ip())
    return jsonify(ok=True)


@app.get("/api/commissions")
@login_required
def commissions_list():
    db, u, a = get_db(), cu(), request.args
    f, t, t0, t1 = period({"from": a.get("from") or "2000-01-01", "to": a.get("to") or "2999-12-31"})
    where, par = ["s.created_at>=?", "s.created_at<?"], [t0, t1]
    sw = store_where("s.store_id", par)
    if sw:
        where.append(sw[5:])
    if u["role"] != "admin":
        where.append("sc.seller_id=?"); par.append(u["id"])
    elif a.get("seller_id"):
        where.append("sc.seller_id=?"); par.append(a["seller_id"])
    if a.get("status") in ("prevista", "aprovada", "paga", "cancelada"):
        where.append("sc.status=?"); par.append(a["status"])
    rows = q(db, "SELECT sc.id,sc.sale_id,sc.kind,sc.base,sc.amount,sc.status,sc.note,sc.created_at,sc.approved_at,sc.paid_at,"
                 "s.number,s.total,s.status sale_status,s.created_at sale_date,c.name customer,u.name seller "
                 "FROM sale_commissions sc JOIN sales s ON s.id=sc.sale_id JOIN customers c ON c.id=s.customer_id JOIN users u ON u.id=sc.seller_id "
                 f"WHERE {' AND '.join(where)} ORDER BY sc.id DESC LIMIT 500", par)
    tot = {"prevista": 0, "aprovada": 0, "paga": 0}
    for r in rows:
        if r["status"] in tot:
            tot[r["status"]] += r["amount"]
    return jsonify(rows=rows, totals=tot)


@app.post("/api/commissions/status")
@admin_required
def commissions_status():
    d, db = body(), get_db()
    ids, new = d.get("ids") or [], d.get("status")
    if new not in ("aprovada", "paga", "cancelada") or not ids:
        raise ApiError("Dados inválidos")
    allowed = {"aprovada": ("prevista",), "paga": ("aprovada",), "cancelada": ("prevista", "aprovada")}[new]
    done = 0
    with tx(db):
        for i in ids:
            c = q1(db, "SELECT sc.* FROM sale_commissions sc JOIN sales s ON s.id=sc.sale_id WHERE sc.id=?"
                       + (" AND s.store_id=?" if store_ctx() else ""), (i, store_ctx()) if store_ctx() else (i,))
            if not c or c["status"] not in allowed:
                continue
            if new == "cancelada" and c["kind"] == "estorno":
                continue
            ts = now_s()
            db.execute("UPDATE sale_commissions SET status=?, approved_at=COALESCE(approved_at, ?), paid_at=? WHERE id=?",
                       (new, ts if new in ("aprovada", "paga") else None, ts if new == "paga" else c["paid_at"], i))
            done += 1
        audit(db, cu(), "comissao." + new, "sale_commission", ",".join(map(str, ids)), {"alteradas": done}, ip())
    return jsonify(changed=done)


# ------------------------------------------------------------------ metas
@app.get("/api/awards")
@login_required
def awards_get():
    db, u = get_db(), cu()
    month = request.args.get("month") or D.now().strftime("%Y-%m")
    L.month_bounds(month)
    tiers = q(db, "SELECT id,name,min_sold,min_pools,prize FROM award_tiers WHERE active=1 ORDER BY prize, id")
    rows = []
    for r in L.award_stats(db, month, store_ctx()):
        if u["role"] != "admin" and r["id"] != u["id"]:
            continue
        cur, nxt = L.award_apply(tiers, r["sold"], r["pools"])
        rows.append({"id": r["id"], "name": r["name"], "avatar": r.get("avatar"), "sold": r["sold"], "pools": r["pools"],
                     "tier": cur, "prize": cur["prize"] if cur else 0, "next": nxt})
    return jsonify(month=month, tiers=tiers, rows=rows, total=sum(r["prize"] for r in rows) if u["role"] == "admin" else None)


@app.get("/api/award-tiers")
@admin_required
def award_tiers_list():
    return jsonify(q(get_db(), "SELECT * FROM award_tiers ORDER BY prize, id"))


@app.put("/api/award-tiers")
@general_required
def award_tiers_put():
    d, db = body(), get_db()
    name = s(d.get("name"), 80)
    if not name:
        raise ApiError("Informe o nome da premiação", field="name")
    ms, mp, pz = to_int(d.get("min_sold") or 0, "valor vendido"), to_int(d.get("min_pools") or 0, "piscinas", 0, 100000), to_int(d.get("prize"), "prêmio")
    if ms <= 0 and mp <= 0:
        raise ApiError("Informe o valor vendido e/ou o número de piscinas para atingir o prêmio", field="min_sold")
    if pz <= 0:
        raise ApiError("Informe o valor do prêmio", field="prize")
    with tx(db):
        if d.get("id"):
            if not q1(db, "SELECT 1 x FROM award_tiers WHERE id=?", (d["id"],)):
                raise ApiError("Premiação não encontrada", 404)
            db.execute("UPDATE award_tiers SET name=?,min_sold=?,min_pools=?,prize=?,active=? WHERE id=?",
                       (name, ms, mp, pz, flag(d.get("active", 1)), d["id"]))
            tid = d["id"]
        else:
            tid = db.execute("INSERT INTO award_tiers(name,min_sold,min_pools,prize,active,created_at) VALUES(?,?,?,?,?,?)",
                             (name, ms, mp, pz, flag(d.get("active", 1)), now_s())).lastrowid
        audit(db, cu(), "premiacao.regra", "award_tier", tid, {"name": name, "min_sold": ms, "min_pools": mp, "prize": pz}, ip())
    return jsonify(ok=True, id=tid)


@app.delete("/api/award-tiers/<int:tid>")
@general_required
def award_tiers_delete(tid):
    db = get_db()
    with tx(db):
        db.execute("DELETE FROM award_tiers WHERE id=?", (tid,))
        audit(db, cu(), "premiacao.remover", "award_tier", tid, None, ip())
    return jsonify(ok=True)


@app.get("/api/goals")
@admin_required
def goals_list():
    db, month = get_db(), request.args.get("month") or D.now().strftime("%Y-%m")
    L.month_bounds(month)
    rows = []
    par = []
    sw = store_where("store_id", par)
    for sl in q(db, "SELECT id,name,avatar FROM users WHERE role='vendedor' AND active=1" + sw + " ORDER BY name", par):
        rows.append(sl | L.seller_month(db, sl["id"], month))
    return jsonify(month=month, rows=rows)


@app.put("/api/goals")
@admin_required
def goals_put():
    d, db = body(), get_db()
    month = s(d.get("month"), 7)
    L.month_bounds(month)
    amount = to_int(d.get("amount"), "meta")
    sl = q1(db, "SELECT id,store_id FROM users WHERE id=? AND role='vendedor'", (d.get("seller_id"),))
    if sl and store_ctx() and sl["store_id"] != store_ctx():
        sl = None
    if not sl:
        raise ApiError("Vendedor inválido", field="seller_id")
    with tx(db):
        if amount == 0:   # meta zerada = sem meta no mês
            db.execute("DELETE FROM goals WHERE seller_id=? AND month=?", (sl["id"], month))
        else:
            db.execute("INSERT INTO goals(seller_id,month,amount) VALUES(?,?,?) ON CONFLICT(seller_id,month) DO UPDATE SET amount=excluded.amount",
                       (sl["id"], month, amount))
        audit(db, cu(), "meta.definir", "goal", f"{sl['id']}:{month}", {"valor": amount}, ip())
    return jsonify(ok=True)


@app.get("/api/goals/history")
@login_required
def goals_history():
    db, u = get_db(), cu()
    sid = u["id"] if u["role"] != "admin" else int_arg("seller_id")
    if not sid:
        raise ApiError("Informe o vendedor")
    if u["role"] == "admin" and store_ctx() and not q1(db, "SELECT 1 x FROM users WHERE id=? AND store_id=?", (sid, store_ctx())):
        raise ApiError("Vendedor inválido", 404)
    months = {r["m"] for r in q(db, "SELECT DISTINCT substr(created_at,1,7) m FROM sales WHERE seller_id=?", (sid,))} | \
             {r["month"] for r in q(db, "SELECT month FROM goals WHERE seller_id=?", (sid,))}
    return jsonify([L.seller_month(db, sid, m) for m in sorted(months, reverse=True)][:24])


@app.get("/api/dashboard/seller")
@login_required
def dash_seller():
    u = cu()
    if u["role"] == "admin" and request.args.get("seller_id"):
        sid = int_arg("seller_id")
    else:
        sid = u["id"]
    db = get_db()
    if u["role"] == "admin" and store_ctx() and not q1(db, "SELECT 1 x FROM users WHERE id=? AND store_id=?", (sid, store_ctx())):
        raise ApiError("Vendedor inválido", 404)
    d = L.seller_dashboard(db, sid)
    usr = q1(db, "SELECT id,name,avatar FROM users WHERE id=?", (sid,))
    return jsonify(d | {"seller": usr})


# ------------------------------------------------------------------ financeiro e relatórios
import reports as R  # noqa: E402


@app.get("/api/dashboard/admin")
@admin_required
def dash_admin():
    return jsonify(R.admin_dashboard(get_db(), request.args, store_ctx()))


@app.get("/api/finance/receivables")
@admin_required
def receivables_list():
    return jsonify(R.receivables(get_db(), request.args, store_ctx()))


@app.post("/api/finance/receivables/<int:rid>/receive")
@admin_required
def receivable_receive(rid):
    db = get_db()
    with tx(db):
        r = q1(db, "SELECT r.*, s.store_id FROM receivables r JOIN sales s ON s.id=r.sale_id WHERE r.id=?", (rid,))
        if r and store_ctx() and r["store_id"] != store_ctx():
            r = None
        if not r or r["status"] != "pendente":
            raise ApiError("Parcela não está pendente", 409)
        db.execute("UPDATE receivables SET status='recebido', received_at=? WHERE id=?", (now_s(), rid))
        audit(db, cu(), "recebimento", "receivable", rid, {"valor": r["amount"]}, ip())
    return jsonify(ok=True)


# ---------------------------------------------------------------- despesas operacionais (gastos do dia a dia)
@app.get("/api/expense-categories")
@admin_required
def expcat_list():
    return jsonify(q(get_db(), "SELECT c.id,c.name,c.active,(SELECT COUNT(*) FROM expenses e WHERE e.category_id=c.id) uses FROM expense_categories c ORDER BY c.active DESC, c.name"))


@app.post("/api/expense-categories")
@admin_required
def expcat_create():
    db = get_db()
    name = need(body(), "name", "o nome da categoria")[:60]
    if q1(db, "SELECT 1 x FROM expense_categories WHERE lower(name)=lower(?)", (name,)):
        raise ApiError("Já existe uma categoria com esse nome", 409, "name")
    cid = db.execute("INSERT INTO expense_categories(name,created_at) VALUES(?,?)", (name, now_s())).lastrowid
    audit(db, cu(), "despesa_categoria.criar", "expense_category", cid, {"nome": name}, ip())
    return jsonify(id=cid, name=name), 201


@app.put("/api/expense-categories/<int:cid>")
@admin_required
def expcat_update(cid):
    db, d = get_db(), body()
    c = q1(db, "SELECT * FROM expense_categories WHERE id=?", (cid,))
    if not c:
        raise ApiError("Categoria não encontrada", 404)
    name = need(d, "name", "o nome da categoria")[:60] if "name" in d else c["name"]
    if q1(db, "SELECT 1 x FROM expense_categories WHERE lower(name)=lower(?) AND id<>?", (name, cid)):
        raise ApiError("Já existe uma categoria com esse nome", 409, "name")
    db.execute("UPDATE expense_categories SET name=?, active=? WHERE id=?", (name, flag(d["active"]) if "active" in d else c["active"], cid))
    audit(db, cu(), "despesa_categoria.alterar", "expense_category", cid, None, ip())
    return jsonify(ok=True)


def expense_fields(d, db, old_cat=None):
    cat = q1(db, "SELECT * FROM expense_categories WHERE id=?", (d.get("category_id"),))
    if not cat or (not cat["active"] and cat["id"] != old_cat):
        raise ApiError("Escolha a categoria", field="category_id")
    dt = s(d.get("expense_date"), 10)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", dt):
        raise ApiError("Informe a data", field="expense_date")
    method = s(d.get("method"), 20) or None
    if method and method not in L.PAY_METHODS:
        raise ApiError("Forma de pagamento inválida", field="method")
    return dict(description=need(d, "description", "a descrição")[:120], amount=L.to_int(d.get("amount"), "valor", 1), expense_date=dt,
                category_id=cat["id"], method=method, notes=s(d.get("notes"), 500) or None)


def expense_guard(r):
    if not r or (store_ctx() and r["store_id"] != store_ctx()):
        raise ApiError("Despesa não encontrada", 404)


@app.get("/api/finance/expenses")
@admin_required
def expenses_list():
    db, a = get_db(), request.args
    f, t, *_ = L.period({"from": a.get("from") or "2000-01-01", "to": a.get("to") or "2999-12-31"})
    w, p = ["e.expense_date>=?", "e.expense_date<=?"], [f, t]
    cid = int_arg("category_id")
    if cid:
        w.append("e.category_id=?"); p.append(cid)
    where = " AND ".join(w) + store_where("e.store_id", p)
    rows = q(db, "SELECT e.*, c.name category, u.name user_name FROM expenses e JOIN expense_categories c ON c.id=e.category_id "
                 "LEFT JOIN users u ON u.id=e.created_by WHERE " + where + " ORDER BY e.expense_date DESC, e.id DESC LIMIT 800", p)
    by, total = {}, 0
    for r in rows:
        by[r["category"]] = by.get(r["category"], 0) + r["amount"]
        total += r["amount"]
    td = today_s()
    return jsonify(rows=rows, total=total, today=sum(r["amount"] for r in rows if r["expense_date"] == td),
                   by_category=sorted(({"category": k, "total": v} for k, v in by.items()), key=lambda x: -x["total"]))


@app.post("/api/finance/expenses")
@admin_required
def expenses_create():
    db, u = get_db(), cu()
    f = expense_fields(body(), db)
    f.update(store_id=require_store(), created_by=u["id"], created_at=now_s())
    eid = db.execute(f"INSERT INTO expenses({','.join(f)}) VALUES({','.join('?'*len(f))})", list(f.values())).lastrowid
    audit(db, u, "despesa.criar", "expense", eid, {"valor": f["amount"], "descricao": f["description"]}, ip())
    return jsonify(id=eid), 201


@app.put("/api/finance/expenses/<int:eid>")
@admin_required
def expenses_update(eid):
    db = get_db()
    r = q1(db, "SELECT * FROM expenses WHERE id=?", (eid,))
    expense_guard(r)
    f = expense_fields(body(), db, r["category_id"])
    db.execute(f"UPDATE expenses SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [eid])
    audit(db, cu(), "despesa.alterar", "expense", eid, {"valor": f["amount"]}, ip())
    return jsonify(ok=True)


@app.delete("/api/finance/expenses/<int:eid>")
@admin_required
def expenses_delete(eid):
    db = get_db()
    r = q1(db, "SELECT * FROM expenses WHERE id=?", (eid,))
    expense_guard(r)
    db.execute("DELETE FROM expenses WHERE id=?", (eid,))
    audit(db, cu(), "despesa.excluir", "expense", eid, {"valor": r["amount"], "descricao": r["description"]}, ip())
    return jsonify(ok=True)


@app.get("/api/finance/payables")
@admin_required
def payables_list():
    return jsonify(R.payables(get_db(), request.args, store_ctx()))


def payable_fields(d):
    cat = d.get("category", "despesa")
    if cat not in ("despesa", "fornecedor", "frete", "instalacao", "outros"):
        raise ApiError("Categoria inválida", field="category")
    due = s(d.get("due_date"), 10)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", due):
        raise ApiError("Informe o vencimento", field="due_date")
    amount = to_int(d.get("amount"), "valor", 1)
    return dict(description=need(d, "description", "a descrição"), category=cat, amount=amount, due_date=due,
                supplier_id=d.get("supplier_id") or None, notes=s(d.get("notes"), 500) or None)


def payable_guard(r):
    if not r or (store_ctx() and r["store_id"] != store_ctx()):
        raise ApiError("Conta não encontrada", 404)


@app.post("/api/finance/payables")
@admin_required
def payables_create():
    db = get_db()
    f = payable_fields(body())
    f["store_id"] = require_store()
    n = int(body().get("repeat") or 1)
    if not 1 <= n <= 36:
        raise ApiError("Repetições devem ser entre 1 e 36")
    ids = []
    with tx(db):
        for i in range(n):
            g_ = dict(f, due_date=L.add_months(f["due_date"], i), created_at=now_s())
            if n > 1:
                g_["description"] = f"{f['description']} ({i+1}/{n})"
            ids.append(db.execute(f"INSERT INTO payables({','.join(g_)}) VALUES({','.join('?'*len(g_))})", list(g_.values())).lastrowid)
        audit(db, cu(), "conta_pagar.criar", "payable", ids[0], {"parcelas": n}, ip())
    return jsonify(ids=ids), 201


@app.put("/api/finance/payables/<int:pid>")
@admin_required
def payables_update(pid):
    db = get_db()
    r = q1(db, "SELECT * FROM payables WHERE id=?", (pid,))
    payable_guard(r)
    if r["status"] != "pendente":
        raise ApiError("Só contas pendentes podem ser editadas", 409)
    f = payable_fields(body())
    db.execute(f"UPDATE payables SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [pid])
    return jsonify(ok=True)


@app.post("/api/finance/payables/<int:pid>/<action>")
@admin_required
def payables_action(pid, action):
    db = get_db()
    if action not in ("pay", "cancel"):
        abort(404)
    with tx(db):
        r = q1(db, "SELECT * FROM payables WHERE id=?", (pid,))
        payable_guard(r)
        if r["status"] != "pendente":
            raise ApiError("Conta não está pendente", 409)
        if action == "pay":
            db.execute("UPDATE payables SET status='pago', paid_at=? WHERE id=?", (now_s(), pid))
        else:
            db.execute("UPDATE payables SET status='cancelado' WHERE id=?", (pid,))
        audit(db, cu(), "conta_pagar." + action, "payable", pid, {"valor": r["amount"]}, ip())
    return jsonify(ok=True)


@app.get("/api/finance/cashflow")
@admin_required
def cashflow():
    return jsonify(R.cashflow(get_db(), request.args, store_ctx()))


@app.get("/api/reports/<name>")
@admin_required
def report(name):
    rep = R.build_report(get_db(), name, request.args, store_ctx())
    fmt = request.args.get("format", "json")
    if fmt == "json":
        return jsonify(rep)
    if fmt == "xlsx":
        return send_file(R.export_xlsx(rep), as_attachment=True, download_name=f"{name}.xlsx",
                         mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    if fmt == "pdf":
        return send_file(R.export_pdf(rep, get_settings(get_db())["store_name"]), as_attachment=True, download_name=f"{name}.pdf",
                         mimetype="application/pdf")
    raise ApiError("Formato inválido")


@app.get("/api/audit")
@general_required
def audit_list():
    return jsonify(q(get_db(), "SELECT * FROM audit_log ORDER BY id DESC LIMIT 300"))


# ------------------------------------------------------------------ agenda
AG_KINDS = ("instalacao", "outro")


def ag_fields(d):
    kind = d.get("kind", "instalacao")
    if kind not in AG_KINDS:
        raise ApiError("Tipo inválido", field="kind")
    dt = s(d.get("event_date"), 10)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", dt):
        raise ApiError("Informe a data", field="event_date")
    end = s(d.get("end_date"), 10) or None
    if end and (not re.match(r"^\d{4}-\d{2}-\d{2}$", end) or end < dt):
        raise ApiError("A data final não pode ser antes da inicial", field="end_date")
    if end == dt:
        end = None
    tm = s(d.get("event_time"), 5) or None
    if tm and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", tm):
        raise ApiError("Hora inválida", field="event_time")
    return dict(kind=kind, title=need(d, "title", "o título"), event_date=dt, end_date=end, event_time=tm,
                customer_name=s(d.get("customer_name"), 120) or None, address=s(d.get("address"), 200) or None,
                notes=s(d.get("notes"), 500) or None)


def ag_get(db, eid):
    r = q1(db, "SELECT * FROM agenda_events WHERE id=?", (eid,))
    if not r or (store_ctx() and r["store_id"] != store_ctx()):
        raise ApiError("Compromisso não encontrado", 404)
    return r


@app.get("/api/agenda")
@login_required
def agenda_list():
    """Compromissos do mês + atrasados pendentes. O administrador também vê as contas a pagar."""
    import calendar as _cal
    db, u = get_db(), cu()
    month = request.args.get("month") or D.now().strftime("%Y-%m")
    if not re.match(r"^\d{4}-\d{2}$", month):
        raise ApiError("Mês inválido")
    y, m = int(month[:4]), int(month[5:])
    f, t = f"{month}-01", f"{month}-{_cal.monthrange(y, m)[1]:02d}"
    today = today_s()
    par = []
    sw = store_where("store_id", par)
    items = []
    for r in q(db, "SELECT e.*, u.name done_by_name FROM agenda_events e LEFT JOIN users u ON u.id=e.done_by WHERE ((e.event_date<=? AND COALESCE(e.end_date,e.event_date)>=?) OR (e.status='pendente' AND COALESCE(e.end_date,e.event_date)<?))"
                   + sw.replace("store_id", "e.store_id") + " ORDER BY e.event_date, COALESCE(e.event_time,'99:99'), e.id", [t, f, today] + par):
        items.append(dict(src="event", id=r["id"], kind=r["kind"], title=r["title"], date=r["event_date"], end_date=r["end_date"], time=r["event_time"], customer_name=r["customer_name"],
                          address=r["address"], notes=r["notes"], status=r["status"], done_at=r["done_at"], done_by=r["done_by_name"],
                          mine=(u["role"] == "admin" or r["created_by"] == u["id"])))
    if u["role"] == "admin":
        par = []
        sw = store_where("p.store_id", par)
        for r in q(db, "SELECT p.*, s.name supplier FROM payables p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.status IN ('pendente','pago') AND ((p.due_date>=? AND p.due_date<=?) OR (p.status='pendente' AND p.due_date<?))"
                       + sw + " ORDER BY p.due_date, p.id", [f, t, today] + par):
            items.append(dict(src="payable", id=r["id"], kind="conta", title=r["description"], date=r["due_date"], time=None, amount=r["amount"],
                              customer_name=r["supplier"], notes=r["notes"], status="concluido" if r["status"] == "pago" else "pendente",
                              done_at=r["paid_at"], mine=True))
    items.sort(key=lambda i: (i["date"], i["time"] or "99:99"))
    return jsonify(month=month, today=today, items=items, overdue=sum(1 for i in items if i["status"] == "pendente" and (i.get("end_date") or i["date"]) < today))


@app.post("/api/agenda")
@login_required
def agenda_create():
    db, u = get_db(), cu()
    f = ag_fields(body())
    f.update(store_id=require_store(), created_by=u["id"], created_at=now_s())
    with tx(db):
        eid = db.execute(f"INSERT INTO agenda_events({','.join(f)}) VALUES({','.join('?'*len(f))})", list(f.values())).lastrowid
        audit(db, u, "agenda.criar", "agenda", eid, {"titulo": f["title"], "data": f["event_date"]}, ip())
    return jsonify(id=eid), 201


@app.put("/api/agenda/<int:eid>")
@login_required
def agenda_update(eid):
    db, u = get_db(), cu()
    with tx(db):
        r = ag_get(db, eid)
        if u["role"] != "admin" and r["created_by"] != u["id"]:
            raise ApiError("Só quem criou ou o administrador pode editar", 403)
        f = ag_fields(body())
        db.execute(f"UPDATE agenda_events SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [eid])
        audit(db, u, "agenda.editar", "agenda", eid, {"titulo": f["title"]}, ip())
    return jsonify(ok=True)


@app.post("/api/agenda/<int:eid>/<action>")
@login_required
def agenda_action(eid, action):
    if action not in ("done", "reopen"):
        abort(404)
    db, u = get_db(), cu()
    with tx(db):
        r = ag_get(db, eid)
        if action == "done":
            db.execute("UPDATE agenda_events SET status='concluido', done_at=?, done_by=? WHERE id=?", (now_s(), u["id"], eid))
        else:
            db.execute("UPDATE agenda_events SET status='pendente', done_at=NULL, done_by=NULL WHERE id=?", (eid,))
        audit(db, u, "agenda." + action, "agenda", eid, {"titulo": r["title"]}, ip())
    return jsonify(ok=True)


@app.delete("/api/agenda/<int:eid>")
@login_required
def agenda_delete(eid):
    db, u = get_db(), cu()
    with tx(db):
        r = ag_get(db, eid)
        if u["role"] != "admin" and r["created_by"] != u["id"]:
            raise ApiError("Só quem criou ou o administrador pode excluir", 403)
        db.execute("DELETE FROM agenda_events WHERE id=?", (eid,))
        audit(db, u, "agenda.excluir", "agenda", eid, {"titulo": r["title"]}, ip())
    return jsonify(ok=True)


# ------------------------------------------------------------------ visitas
def visit_fields(d):
    dt = s(d.get("visit_date"), 10)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", dt):
        raise ApiError("Informe a data da visita", field="visit_date")
    tm = s(d.get("visit_time"), 5) or None
    if tm and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", tm):
        raise ApiError("Hora inválida", field="visit_time")
    return dict(customer_name=need(d, "customer_name", "o nome do cliente"), phone=s(d.get("phone"), 30) or None,
                address=s(d.get("address"), 200) or None, notes=s(d.get("notes"), 500) or None, visit_date=dt, visit_time=tm)


def visit_get(db, vid):
    """Vendedor só alcança as próprias visitas; administrador, as da loja em uso."""
    r = q1(db, "SELECT * FROM visits WHERE id=?", (vid,))
    u = cu()
    if not r or (store_ctx() and r["store_id"] != store_ctx()) or (u["role"] != "admin" and r["seller_id"] != u["id"]):
        raise ApiError("Visita não encontrada", 404)
    return r


@app.get("/api/visits")
@login_required
def visits_list():
    import calendar as _cal
    db, u = get_db(), cu()
    month = request.args.get("month") or D.now().strftime("%Y-%m")
    if not re.match(r"^\d{4}-\d{2}$", month):
        raise ApiError("Mês inválido")
    y, m = int(month[:4]), int(month[5:])
    f, t = f"{month}-01", f"{month}-{_cal.monthrange(y, m)[1]:02d}"
    today = today_s()
    par = []
    sw = store_where("v.store_id", par)
    extra = ""
    if u["role"] != "admin":
        extra, par = " AND v.seller_id=?", par + [u["id"]]
    elif request.args.get("seller_id"):
        extra, par = " AND v.seller_id=?", par + [int_arg("seller_id")]
    rows = q(db, "SELECT v.*, u.name seller FROM visits v JOIN users u ON u.id=v.seller_id WHERE ((v.visit_date>=? AND v.visit_date<=?) OR (v.status='agendada' AND v.visit_date<?))"
                 + sw + extra + " ORDER BY v.visit_date, COALESCE(v.visit_time,'99:99'), v.id", [f, t, today] + par)
    items = [dict(id=r["id"], date=r["visit_date"], time=r["visit_time"], customer_name=r["customer_name"], phone=r["phone"], address=r["address"], notes=r["notes"],
                  result=r["result"], status=r["status"], seller=r["seller"], seller_id=r["seller_id"], done_at=r["done_at"]) for r in rows]
    return jsonify(month=month, today=today, items=items,
                   overdue=sum(1 for i in items if i["status"] == "agendada" and i["date"] < today))


@app.post("/api/visits")
@login_required
def visit_create():
    db, u = get_db(), cu()
    d = body()
    f = visit_fields(d)
    sid = u["id"]
    if u["role"] == "admin":
        sid = int(d.get("seller_id") or 0)
        sl = q1(db, "SELECT id,store_id FROM users WHERE id=? AND role='vendedor' AND active=1", (sid,))
        if not sl or (store_ctx() and sl["store_id"] != store_ctx()):
            raise ApiError("Escolha o vendedor da visita", field="seller_id")
        store = sl["store_id"]
    else:
        store = u.get("store_id") or require_store()
    f.update(seller_id=sid, store_id=store, created_by=u["id"], created_at=now_s())
    with tx(db):
        vid = db.execute(f"INSERT INTO visits({','.join(f)}) VALUES({','.join('?'*len(f))})", list(f.values())).lastrowid
        audit(db, u, "visita.criar", "visita", vid, {"cliente": f["customer_name"], "data": f["visit_date"]}, ip())
    return jsonify(id=vid), 201


@app.put("/api/visits/<int:vid>")
@login_required
def visit_update(vid):
    db, u = get_db(), cu()
    with tx(db):
        visit_get(db, vid)
        f = visit_fields(body())
        db.execute(f"UPDATE visits SET {','.join(k+'=?' for k in f)} WHERE id=?", list(f.values()) + [vid])
        audit(db, u, "visita.editar", "visita", vid, {"cliente": f["customer_name"]}, ip())
    return jsonify(ok=True)


@app.post("/api/visits/<int:vid>/<action>")
@login_required
def visit_action(vid, action):
    if action not in ("done", "cancel", "reopen"):
        abort(404)
    db, u = get_db(), cu()
    with tx(db):
        r = visit_get(db, vid)
        if action == "reopen":
            db.execute("UPDATE visits SET status='agendada', done_at=NULL WHERE id=?", (vid,))
        else:
            res = s(body().get("result"), 500) or None
            db.execute("UPDATE visits SET status=?, done_at=?, result=COALESCE(?, result) WHERE id=?",
                       ("realizada" if action == "done" else "cancelada", now_s(), res, vid))
        audit(db, u, "visita." + action, "visita", vid, {"cliente": r["customer_name"]}, ip())
    return jsonify(ok=True)


@app.delete("/api/visits/<int:vid>")
@login_required
def visit_delete(vid):
    db, u = get_db(), cu()
    with tx(db):
        r = visit_get(db, vid)
        db.execute("DELETE FROM visits WHERE id=?", (vid,))
        audit(db, u, "visita.excluir", "visita", vid, {"cliente": r["customer_name"]}, ip())
    return jsonify(ok=True)


# ------------------------------------------------------------------ backup
BACKUP_DIR = os.environ.get("BACKUP_DIR", os.path.join(os.path.dirname(D.DB_PATH), "backups"))


BK_EXT = ".json.gz" if D.IS_PG else ".db"


def do_backup(keep=14):
    os.makedirs(BACKUP_DIR, exist_ok=True)
    name = "piscinas-" + D.now().strftime("%Y%m%d-%H%M%S") + BK_EXT
    path = os.path.join(BACKUP_DIR, name)
    if D.IS_PG:
        import gzip
        db = D.connect()
        try:
            tabs = [r["table_name"] for r in q(db, "SELECT table_name FROM information_schema.tables "
                                                "WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1")]
            dump = {t: q(db, f"SELECT * FROM {t}") for t in tabs}
        finally:
            db.close()
        with gzip.open(path, "wt", encoding="utf-8") as fh:
            json.dump(dump, fh, default=str, ensure_ascii=False)
    else:
        import sqlite3
        src, dst = D.connect(), sqlite3.connect(path)
        try:
            src.backup(dst)
        finally:
            dst.close(); src.close()
    os.chmod(path, 0o600)
    files = sorted(f for f in os.listdir(BACKUP_DIR) if f.endswith(BK_EXT))
    for old in files[:-keep]:
        os.remove(os.path.join(BACKUP_DIR, old))
    return name


@app.get("/api/backups")
@general_required
def backups_list():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    return jsonify([{"name": f, "size": os.path.getsize(os.path.join(BACKUP_DIR, f))}
                    for f in sorted(os.listdir(BACKUP_DIR), reverse=True) if f.endswith(BK_EXT)])


@app.post("/api/backups")
@general_required
def backups_create():
    n = do_backup()
    audit(get_db(), cu(), "backup.criar", "backup", n, None, ip())
    return jsonify(name=n), 201


@app.get("/api/backups/<name>")
@general_required
def backups_download(name):
    if not re.match(r"^piscinas-\d{8}-\d{6}" + re.escape(BK_EXT) + "$", name):
        abort(404)
    p = os.path.join(BACKUP_DIR, name)
    if not os.path.exists(p):
        abort(404)
    return send_file(p, as_attachment=True, download_name=name)


def _backup_loop():
    while True:
        try:
            today = D.now().strftime("%Y%m%d")
            os.makedirs(BACKUP_DIR, exist_ok=True)
            if not any(f.startswith("piscinas-" + today) for f in os.listdir(BACKUP_DIR)):
                do_backup()
        except Exception as e:  # pragma: no cover
            app.logger.error("backup falhou: %s", e)
        time.sleep(3600)


def init_app():
    D.init_db()
    if os.environ.get("AUTO_BACKUP", "1") == "1":
        threading.Thread(target=_backup_loop, daemon=True).start()


if __name__ == "__main__":
    init_app()
    app.run(host=os.environ.get("HOST", "0.0.0.0"), port=int(os.environ.get("PORT", "5000")), debug=False, threaded=True)
else:
    init_app()
