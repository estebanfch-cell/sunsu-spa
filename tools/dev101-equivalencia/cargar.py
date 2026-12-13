# Carga la copia local: tablas con los tipos reales de producción + filas del snapshot (snap/*.json).
import json, os, subprocess, sys
SNAP = os.environ.get('SNAP', '/workspace/dev96-carga-instantanea/snap/')
ddl = {}
for l in open(os.environ.get('COPIA_DIR', '/workspace/dev101-rpc') + '/ddl.jsonl'):
    x = json.loads(l, strict=False); ddl[x['t']] = x['cols']
def psql(sql, db='sunsu'):
    r = subprocess.run(['psql', '-h', '/tmp', '-p', '54329', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], capture_output=True, text=True)
    if r.returncode: raise Exception(r.stderr[:400])
    return r.stdout
subprocess.run(['dropdb', '-h', '/tmp', '-p', '54329', '-U', 'postgres', '--if-exists', 'sunsu'])
subprocess.run(['createdb', '-h', '/tmp', '-p', '54329', '-U', 'postgres', '-T', 'template0', '--locale-provider=icu', '--icu-locale=en-US', '--locale=C.UTF-8', 'sunsu'], check=True)
psql("""do $$ begin
 if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
 if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login noinherit; end if;
end $$; grant anon, authenticated, service_role to authenticator; grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;""")
n = 0
for f in sorted(os.listdir(SNAP)):
    t = f[:-5]
    if t not in ddl: print('sin ddl', t); continue
    psql('create table "%s" (%s)' % (t, ddl[t]))
    rows = json.load(open(SNAP + f))
    tmp = '/tmp/dev101_carga.txt'
    open(tmp, 'w').write(json.dumps(rows).replace('\x01', ' ').replace('\x02', ' '))
    psql("create temp table _j(j jsonb); \\copy _j from '%s' with (format csv, quote e'\\x01', delimiter e'\\x02')" % tmp) if False else None
    r = subprocess.run(['psql', '-h', '/tmp', '-p', '54329', '-U', 'postgres', '-d', 'sunsu', '-v', 'ON_ERROR_STOP=1', '-q'], input="create temp table _j(j jsonb);\n\\copy _j from '%s' with (format csv, quote e'\\x01', delimiter e'\\x02')\ninsert into \"%s\" select * from jsonb_populate_recordset(null::\"%s\", (select j from _j));\n" % (tmp, t, t), capture_output=True, text=True)
    if r.returncode: print('ERR', t, r.stderr[:300]); continue
    n += len(rows)
psql('grant all on all tables in schema public to service_role')
print('filas', n)
