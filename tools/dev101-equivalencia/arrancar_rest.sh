#!/bin/bash
# PostgREST local sobre la copia (puerto 3009). Secreto JWT solo local, generado aquí; nada de producción.
cd /workspace/dev101-rpc
[ -f secreto_local.txt ] || python3 -c "import secrets;print(secrets.token_hex(32))" > secreto_local.txt
S=$(cat secreto_local.txt)
cat > rest.conf <<EOF
db-uri = "postgres://authenticator@localhost:54329/sunsu"
db-schemas = "public"
db-anon-role = "anon"
db-max-rows = 1000
server-port = 3009
jwt-secret = "$S"
EOF
python3 - <<'PY' > jwt_local.txt
import hmac,hashlib,base64,json
s=open('/workspace/dev101-rpc/secreto_local.txt').read().strip().encode()
b=lambda x: base64.urlsafe_b64encode(x).rstrip(b'=')
h=b(json.dumps({"alg":"HS256","typ":"JWT"}).encode()); p=b(json.dumps({"role":"service_role"}).encode())
sig=b(hmac.new(s,h+b'.'+p,hashlib.sha256).digest()); print((h+b'.'+p+b'.'+sig).decode())
PY
pkill -f "postgrest rest.conf" 2>/dev/null; sleep 0.5
nohup ./postgrest rest.conf > rest.log 2>&1 &
sleep 2
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $(cat jwt_local.txt)" "http://localhost:3009/tickets?select=id&limit=1"
