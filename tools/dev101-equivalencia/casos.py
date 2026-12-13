# Genera los casos de equivalencia desde la copia local (no se guardan cédulas ni números de ticket en el repo).
import json, subprocess, sys
def q(s): return [l.split('\t')[:3] for l in subprocess.run(['psql','-h','/tmp','-p','54329','-U','postgres','-d','sunsu','-tA','-F','\t','-c',s],capture_output=True,text=True).stdout.splitlines() if l.count('\t')>=2]
A, AN, AL, EV = ['h-' + x + '-' + '0' * (33 - len('h-' + x)) for x in ['admin', 'andrea', 'alejandra', 'evelyn']]
rec=q("select coalesce(so_num,beta_num), coalesce(atendido_por,''), coalesce(id_3,'') from tickets where borrado_at is null and coalesce(so_num,beta_num) is not null order by timestamp desc limit 30")
old=q("select coalesce(so_num,beta_num), coalesce(atendido_por,''), coalesce(id_3,'') from tickets where borrado_at is null and coalesce(so_num,beta_num) is not null and timestamp < '2026-11-15' order by md5(id::text) limit 15")
anul=q("select coalesce(so_num,beta_num), coalesce(atendido_por,''), coalesce(id_3,'') from tickets where orig->>'anulado'='true' and coalesce(so_num,beta_num) is not null limit 3")
casos=[]
for c,at,ced in rec+old+anul: casos.append(["tk_get",{"clave":c},A])
for c,at,ced in rec[:12]:
    casos.append(["tk_get",{"clave":c},AN]); casos.append(["tk_get",{"clave":c,"cliente":"c:"+ced.split('.')[0].lstrip('0')},EV])
casos.append(["tk_get",{"clave":"TK-SO-999999"},A])
H={"desde":"","hasta":"","cosm":"","q":"","est":"","seg":"","offset":0,"limit":50}
for tok in [A,AN,AL,EV]: casos.append(["tk_historial",H,tok]); casos.append(["tk_historial",dict(H,offset=50),tok])
for v in [dict(desde="2026-12-01",hasta="2026-12-12"),dict(est="pagado"),dict(est="porcobrar"),dict(est="sinfactura"),dict(est="abierto"),dict(est="cerrado"),dict(est="cancelado"),dict(seg="corregir"),dict(seg="faltadoc"),dict(seg="pago_no"),dict(seg="porreag"),dict(q="maria"),dict(q="TK-SO-2190"),dict(cosm="Andrea Robles"),dict(desde="2026-11-01",hasta="2026-11-30",offset=100)]:
    casos.append(["tk_historial",dict(H,**v),A])
casos.append(["tk_historial",dict(H,desde="2026-12-01",hasta="2026-12-12"),AN])
for d,h in [("2026-12-12","2026-12-12"),("2026-12-06","2026-12-12"),("2026-11-01","2026-11-30"),("2026-06-01","2026-06-30"),("2025-01-01","2026-12-31"),("2026-12-12","2026-12-01")]:
    for tok in [A,AL,AN]: casos.append(["pg_lista",{"desde":d,"hasta":h},tok])
casos.append(["pg_lista",{},A])
for per in ["hoy","semana","mes","ano"]: casos.append(["getDashboard",{"periodo":per},A])
casos.append(["getDashboard",{"periodo":"rango","desde":"2026-10-01","hasta":"2026-10-31"},A])
casos.append(["getDashboard",{"periodo":"mes","cosm":"Andrea Robles"},A])
casos.append(["getDashboard",{"periodo":"hoy"},AN]); casos.append(["getDashboard",{"periodo":"hoy"},AL])
json.dump(casos,open(sys.argv[1] if len(sys.argv)>1 else 'casos.json','w')); print(len(casos))
