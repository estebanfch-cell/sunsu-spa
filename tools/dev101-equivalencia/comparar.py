# Compara salidas del código en producción (9682a78) y el nuevo (DEV-101) sobre la copia local. Uso: comparar.py a.json b.json
import json, sys, statistics
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
def dif(x, y, ruta=''):
    if type(x) != type(y): return [ruta + ' tipo %s vs %s' % (type(x).__name__, type(y).__name__)]
    if isinstance(x, dict):
        out = []
        for k in sorted(set(x) | set(y)):
            if k not in x or k not in y: out.append(ruta + '.' + k + ' falta en ' + ('viejo' if k not in x else 'nuevo')); continue
            out += dif(x[k], y[k], ruta + '.' + k)
        return out
    if isinstance(x, list):
        if len(x) != len(y): return [ruta + ' largo %d vs %d' % (len(x), len(y))]
        out = []
        for i, (p, q) in enumerate(zip(x, y)): out += dif(p, q, ruta + '[%d]' % i)
        return out
    return [] if x == y else [ruta + ' %r vs %r' % (str(x)[:80], str(y)[:80])]
igual = 0; malos = []
por = {}
for k in a:
    if k not in b: malos.append((k, ['falta en nuevo'])); continue
    d = [x for x in dif(a[k]['res'], b[k]['res']) if not x.startswith('.ms ')]
    if d: malos.append((k, d))
    else: igual += 1
    acc = k.split(' ')[0]
    p = por.setdefault(acc, {'a': [], 'b': [], 'da': [], 'db': [], 'n': 0})
    p['a'].append(a[k]['ms'][-1]); p['b'].append(b[k]['ms'][-1]); p['da'].append(a[k]['db']); p['db'].append(b[k]['db']); p['n'] += 1
print('iguales', igual, 'de', len(a))
for k, d in malos[:30]: print('DIF', k[:110], '|', '; '.join(d[:4])[:400])
for acc, p in por.items():
    print('%-13s n=%2d  viejo med %5d ms (max %5d, %2d llamadas)  nuevo med %5d ms (max %5d, %2d llamadas)' % (acc, p['n'], statistics.median(p['a']), max(p['a']), statistics.median(p['da']), statistics.median(p['b']), max(p['b']), statistics.median(p['db'])))
