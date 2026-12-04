import json,sys,collections
old=json.load(open(sys.argv[1])); new=json.load(open(sys.argv[2]))
def walk(a,b,path,out):
    if isinstance(a,dict) and isinstance(b,dict):
        for k in a:
            if k not in b: out['missing'].append(path+'.'+k)
            else: walk(a[k],b[k],path+'.'+k,out)
        for k in b:
            if k not in a: out['extra'].append(path+'.'+k)
    elif isinstance(a,list) and isinstance(b,list):
        if len(a)!=len(b): out['len'].append(f'{path} {len(a)}->{len(b)}')
        for i,(x,y) in enumerate(zip(a,b)): walk(x,y,f'{path}[{i}]',out)
    elif type(a)!=type(b) and not (isinstance(a,(int,float)) and isinstance(b,(int,float)) and not isinstance(a,bool) and not isinstance(b,bool)):
        out['type'].append(f'{path} {type(a).__name__}->{type(b).__name__}')
    elif a!=b: out['value'].append(path)
tot=collections.Counter(); bad=0
for k in old:
    out=collections.defaultdict(list)
    if k not in new: print('NO NEW',k); bad+=1; continue
    walk(old[k],new[k],'',out)
    if out:
        short=k[:70]
        print(('BLOCKER ' if out['missing'] or out['type'] else 'diff    ')+short, {c:len(v) for c,v in out.items()}, '|', (out['missing'][:3] or out['type'][:3] or out['len'][:2] or out['value'][:3]))
        if out['missing'] or out['type']: bad+=1
    for c,v in out.items(): tot[c]+=len(v)
print('acciones',len(old),'bloqueantes',bad,'totales',dict(tot))
errs=[k for k,v in new.items() if isinstance(v,dict) and (v.get('error') or '__throw' in v)]
print('con error en NEW:',[(k[:50],new[k].get('error') or new[k].get('__throw')) for k in errs][:12])
errs=[k for k,v in old.items() if isinstance(v,dict) and (v.get('error') or '__throw' in v)]
print('con error en OLD:',[(k[:50],old[k].get('error') or old[k].get('__throw')) for k in errs][:12])
