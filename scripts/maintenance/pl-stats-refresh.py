#!/usr/bin/env python3
"""Daily Premier League stat refresh for current-player profiles.

Usage: python3 scripts/maintenance/pl-stats-refresh.py <club-id> [<club-id> ...]

Exit codes:
  0  at least one club checked (message says whether rows changed)
  2  no club ids given
  3  zero clubs checked (every club skipped: live match or missing PL team id) - a failed run, not a no-change run

Rules: only fixtures with status C are applied; clubs with a live match are skipped; a row is
never lowered; the Arabic note under the stats card is rewritten from the same opponent and date.
"""
import json,re,subprocess,unicodedata,glob,datetime,sys
TR=str.maketrans({'ø':'o','Ø':'O','æ':'ae','Æ':'AE','ß':'ss','đ':'d','Đ':'D','ł':'l','Ł':'L','ð':'d','þ':'th','ı':'i'})
def n(s):
    return re.sub('[^a-z]','',unicodedata.normalize('NFKD',s.translate(TR)).encode('ascii','ignore').decode().lower())
H=['-H','Origin:https://www.premierleague.com','-H','Referer:https://www.premierleague.com/','-A','Mozilla/5.0']
get=lambda u:json.loads(subprocess.run(['curl','-s',*H,u],capture_output=True,text=True).stdout)
NOW=datetime.datetime.now().astimezone().replace(microsecond=0).isoformat()
ARM=json.load(open('/tmp/gen/arclubs.json'))
MONTHS={1:'يناير',2:'فبراير',3:'مارس',4:'أبريل',5:'مايو',6:'يونيو',7:'يوليو',8:'أغسطس',9:'سبتمبر',10:'أكتوبر',11:'نوفمبر',12:'ديسمبر'}
def stats_note(opp,dt):
    ar=ARM.get(opp) or opp
    return ('أرقام الدوري الإنجليزي الممتاز فقط، موسم 2026/27، حتى مباراة %s في %d %s %d. '
            'لا تشمل الكؤوس أو أوروبا أو المنتخب.'%(ar,dt.day,MONTHS[dt.month],dt.year))
r='/tmp/kora-player-maintenance/'
live=set()
for f in get('https://footballapi.pulselive.com/football/fixtures?comps=1&compSeasons=841&statuses=L&pageSize=20')['content']:
    for t in f['teams']:live.add(int(t['team']['club']['id']))
BIG={'arsenal':1,'chelsea':4,'liverpool':10,'manchester-city':11,'manchester-united':12,'tottenham':21}
ONLY=set(sys.argv[1:]); tot=0; notes=[]
if not ONLY:
    sys.stderr.write('ERROR: no clubs given. Pass club ids (e.g. chelsea liverpool). Refusing to report a silent zero.\n')
    sys.exit(2)
def match(pl,d):
    for cand in (d.get('squadName'),d.get('nameEn')):
        if cand and n(cand) in pl: return pl[n(cand)],'exact'
    k=n(d.get('squadName') or '')
    if k:
        hits=[(key,p) for key,p in pl.items() if key.startswith(k)]
        if len(hits)==1: return hits[0][1],'prefix-squad'
        hits=[(key,p) for key,p in pl.items() if k.startswith(key) and len(key)>3]
        if len(hits)==1: return hits[0][1],'feed-prefix'
    # surname + first initial, unique within the club
    toks=[t for t in re.split(r'[^A-Za-z]+',(d.get('squadName') or d.get('nameEn') or '')) if t]
    if toks:
        last=n(toks[-1]); ini=toks[0][:1].lower()
        hits=[(key,p) for key,p in pl.items() if key.endswith(last) and p['name']['display'][:1].lower()==ini]
        if len(hits)==1: return hits[0][1],'surname-initial'
    return None,None
checked=0
for f in sorted(glob.glob(r+'data/clubs/*.json')):
    c=json.load(open(f))
    if c['id'] not in ONLY: continue
    s=next((x for x in c['sources'] if x['id']=='current-squad'),None)
    m=re.search(r'premierleague\.com/clubs/(\d+)/',s['url']) if s else None
    tid=BIG.get(c['id']) or (int(m.group(1)) if m else None)
    if not tid: notes.append((c['id'],'no team id')); continue
    if tid in live: notes.append((c['id'],'live match, skipped')); continue
    fx=get(f'https://footballapi.pulselive.com/football/fixtures?comps=1&compSeasons=841&teams={tid}&statuses=C&sort=desc&pageSize=1')['content'][0]
    dt=datetime.datetime.strptime(re.search(r'\d+ \w{3} \d{4}',fx['kickoff']['label']).group(0),'%d %b %Y').date()
    through=dt.isoformat()
    opp=[t['team']['name'] for t in fx['teams'] if int(t['team']['club']['id'])!=tid][0]
    pl={n(p['name']['display']):p for p in get(f'https://footballapi.pulselive.com/football/teams/{tid}/compseasons/841/staff?pageSize=80')['players']}
    k=0;miss=[];behind=[]
    for p_ in glob.glob(r+'data/players/*.json'):
        d=json.load(open(p_))
        if d.get('clubId')!=c['id'] or not d.get('stats'): continue
        st=d['stats'][0]
        x,how=match(pl,d)
        if not x:
            if st.get('through','')<through: miss.append(d['nameEn'])
            continue
        a=int(x.get('appearances',0)); g=x.get('goals'); As=x.get('assists')
        if st.get('through','')>=through:
            if a>(st.get('appearances') or 0): behind.append((d['nameEn'],st.get('through'),st.get('appearances'),a))
            continue
        if a<(st.get('appearances') or 0): notes.append((d['nameEn'],'feed lower than stored, skipped')); continue
        if x.get('latestPosition')=='GOALKEEPER' and g is None: g=0
        st.update(appearances=a,goals=int(g or 0),assists=int(As or 0),through=through,checkedAt=NOW)
        st['noteAr']=stats_note(opp,dt)
        json.dump(d,open(p_,'w'),ensure_ascii=False,indent=2); open(p_,'a').write('\n'); k+=1
    tot+=k; checked+=1
    print(c['id'],through,opp,'updated',k,'| unmatched stale:',miss,'| same-date-behind:',behind)
print('checked %d clubs, updated %d stat rows'%(checked,tot))
for x in notes: print('NOTE',x)
if checked==0:
    sys.stderr.write('ERROR: zero clubs checked (all skipped: live match or missing team id). This is a failed run, not a no-change run.\n')
    sys.exit(3)
if tot==0:
    print('NO CHANGES: %d clubs checked, nothing to update.'%checked)
else:
    print('CHANGES: %d clubs checked, %d rows updated.'%(checked,tot))
