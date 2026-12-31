#!/usr/bin/env python3
"""Who gets the royalty of four.meme's coins? Read-only calls to public BNB Chain nodes.

  cd openfour/royalties && pip install eth-abi
  forge build --root . --contracts . --out /tmp/royalties --cache-path /tmp/royalties/cache --use 0.8.30 --optimize --via-ir
  python3 count.py scan 0 end   every PancakeSwap V2 pool, more than an hour; parts may run side by side
  python3 count.py read         who is paid, and how much; writes coins.csv and demo/royalties.json

Scan.sol and Read.sol are never deployed: a node runs their constructors and hands back the answer.
"""
import csv, glob, json, os, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('OUT', '/tmp/royalties')
NODES = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed1.defibit.io', 'https://bsc-dataseed1.ninicoin.io', 'https://bsc-rpc.publicnode.com']
FACTORY = 'ca143ce32fe78f1f7019d7d551a6402fc5350c73'  # PancakeSwap V2
WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'
FIELDS = ('token pair founder quote rateFounder rateHolder buy sell feeFounder feeTotal waiting vaultType codeSize code '
          'poolQuote poolToken lastTrade quoteFounder kind symbol').split()
TYPE = '(' + ','.join(['address'] * 4 + ['uint256'] * 7 + ['address', 'uint256', 'bytes3'] + ['uint256'] * 5 + ['string']) + ')[]'


def rpc(method, params, node=0):
    for k in range(6):
        try:
            body = json.dumps(dict(jsonrpc='2.0', id=1, method=method, params=params)).encode()
            request = urllib.request.Request(NODES[(node + k) % len(NODES)], body, {'content-type': 'application/json', 'user-agent': 'curl/8'})
            answer = json.load(urllib.request.urlopen(request, timeout=25))
            if 'result' in answer:
                return answer['result']
            failure = answer['error']
        except Exception as error:
            failure = error
        time.sleep(.3 * (k + 1))
    raise RuntimeError(failure)


def code(name):
    return json.load(open(f'{OUT}/{name}.sol/{name}.json'))['bytecode']['object']


def scan(start, end):
    total = int(rpc('eth_call', [{'to': '0x' + FACTORY, 'data': '0x574f2ba3'}, 'latest']), 16)
    end = total if end == 'end' else min(int(end), total)
    program = code('Scan') + '0' * 24 + FACTORY

    def part(job):
        i, a, b = job
        try:
            raw = bytes.fromhex(rpc('eth_call', [{'data': program + f'{a:064x}{b:064x}'}, 'latest'], i)[2:])
        except RuntimeError:
            if b - a < 50:
                raise
            return part((i, a, (a + b) // 2)) + part((i, (a + b) // 2, b))
        n = int.from_bytes(raw[32:64], 'big')
        found = ['0x' + raw[76 + 32 * j:96 + 32 * j].hex() for j in range(n)]
        return list(zip(found[::2], found[1::2]))

    with ThreadPoolExecutor(5) as pool:
        found = [x for r in pool.map(part, [(i, a, min(a + 1000, end)) for i, a in enumerate(range(int(start), end, 1000))]) for x in r]
    json.dump(found, open(f'{OUT}/tokens-{start}-{end}.json', 'w'))
    print(f'pools {start} to {end} of {total}: {len(found)} royalty tokens')


def read():
    from eth_abi import decode, encode
    pairs = sorted({tuple(x) for f in glob.glob(f'{OUT}/tokens-*.json') for x in json.load(open(f))})
    block = rpc('eth_blockNumber', [])
    now = int(rpc('eth_getBlockByNumber', [block, False])['timestamp'], 16)

    def part(job):
        i, rows = job
        try:
            data = code('Read') + encode(['address[]', 'address[]'], [[t for t, _ in rows], [p for _, p in rows]]).hex()
            return list(decode([TYPE], bytes.fromhex(rpc('eth_call', [{'data': data}, 'latest'], i)[2:]))[0])
        except Exception:
            if len(rows) == 1:
                print('left out, no answer:', rows)
                return []
            half = len(rows) // 2
            return part((i, rows[:half])) + part((i, rows[half:]))

    with ThreadPoolExecutor(8) as pool:
        found = [x for r in pool.map(part, enumerate(pairs[i:i + 60] for i in range(0, len(pairs), 60))) for x in r]
    coins = {}
    for r in (dict(zip(FIELDS, x)) for x in found):
        # kind: 1 and 2 are four.meme's older launcher (it counted the founder's share in the coin, then in the quote
        # token), 3 is OpenFour, 0 is a token that neither knows. One token can have many pools: keep its largest.
        if r['kind'] in (1, 2, 3) and (r['token'] not in coins or r['poolToken'] > coins[r['token']]['poolToken']):
            r['paid'] = (r['quoteFounder'] if r['kind'] == 1 else r['feeFounder']) / 1e18
            # an address with EIP-7702 code (ef0100…) is still one person's wallet
            r['wallet'] = r['codeSize'] == 0 or r['code'].hex() == 'ef0100'
            r['days'] = max(0, now - r['lastTrade']) // 86400
            coins[r['token']] = r
    rows = sorted((r for r in coins.values() if r['quote'].lower() == WBNB), key=lambda r: -r['paid'])
    share = [r for r in rows if r['rateFounder'] > 0]
    with open(f'{HERE}/coins.csv', 'w', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['token', 'launcher', 'founder_percent', 'founder_is', 'founder_paid_bnb', 'days_since_last_trade'])
        for r in rows:
            w.writerow([r['token'], 'openfour' if r['kind'] == 3 else 'four.meme', r['rateFounder'],
                        '' if not r['rateFounder'] else 'wallet' if r['wallet'] else 'contract', f"{r['paid']:.4f}", r['days']])
    paid = [r['paid'] for r in share]
    summary = dict(block=int(block, 16), time=now, coins=len(coins), inBnb=len(rows), withFounder=len(share),
                   allToFounder=sum(r['rateFounder'] == 100 for r in share), toWallet=sum(r['wallet'] for r in share),
                   wallets=len({r['founder'] for r in share if r['wallet']}),
                   paid=round(sum(paid), 1), paidToWallets=round(sum(r['paid'] for r in share if r['wallet']), 1),
                   over1=sum(p >= 1 for p in paid), over10=sum(p >= 10 for p in paid), over100=sum(p >= 100 for p in paid),
                   traded7=sum(r['days'] < 7 for r in share), openfour=sum(r['kind'] == 3 for r in share),
                   example=os.environ.get('EXAMPLE', share[0]['token']))
    json.dump(summary, open(f'{HERE}/../demo/royalties.json', 'w'), indent=1)
    print(json.dumps(summary, indent=1))


if __name__ == '__main__':
    scan(*sys.argv[2:4]) if sys.argv[1] == 'scan' else read()
