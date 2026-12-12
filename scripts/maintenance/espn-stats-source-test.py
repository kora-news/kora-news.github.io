#!/usr/bin/env python3
"""Read-and-match test for a candidate ESPN stats source before publishing.

Usage: python3 scripts/maintenance/espn-stats-source-test.py <league> <espn-team-id> <club-id> [season]
Example: python3 scripts/maintenance/espn-stats-source-test.py esp.1 83 barcelona

Prints roster size, our profiles for the club, matched/unmatched names, last completed league
match date (candidate through-date) and a per-player comparison of appearances/goals/assists.
Never writes to data/.
"""
import json,subprocess,unicodedata,re,sys,glob,datetime
TR=str.maketrans({'ø':'o','Ø':'O','æ':'ae','Æ':'AE','ß':'ss','đ':'d','Đ':'D','ł':'l','Ł':'L','ð':'d','þ':'th','ı':'i','ş':'s','ğ':'g','ç':'c','ö':'o','ü':'u','ä':'a','é':'e','á':'a','í':'i','ó':'o','ú':'u','ñ':'n','å':'a','ř':'r','ž':'z','č':'c','š':'s'})
def nrm(s): return re.sub('[^a-z]','',unicodedata.normalize('NFKD',s.translate(TR)).encode('ascii','ignore').decode().lower())
get=lambda u:json.loads(subprocess.run(['curl','-s','-m','30',u],capture_output=True,text=True).stdout)
league,teamId,clubId=sys.argv[1],sys.argv[2],sys.argv[3]
season=sys.argv[4] if len(sys.argv)>4 else '2026'
sch=get(f'https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{teamId}/schedule?season={season}')
comp=[e for e in sch.get('events',[]) if e['competitions'][0]['status']['type']['completed']]
last=max(e['date'][:10] for e in comp) if comp else None
roster=get(f'https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{teamId}/roster')
feed={}
for a in roster['athletes']:
    st=get(f'https://sports.core.api.espn.com/v2/sports/soccer/leagues/{league}/seasons/{season}/types/1/athletes/{a["id"]}/statistics/0')
    cats={c['name']:{s['name']:s.get('value') for s in c['stats']} for c in st.get('splits',{}).get('categories',[])}
    g=cats.get('general',{}); o=cats.get('offensive',{})
    feed[nrm(a['displayName'])]={'name':a['displayName'],'app':int(g.get('appearances') or 0),'goals':int(o.get('totalGoals') or 0),'assists':int(o.get('goalAssists') or 0),'min':int(g.get('minutes') or 0)}
print('LEAGUE',league,'TEAM',teamId,'roster',len(feed),'last completed',last)
ours=[]
for p in glob.glob('/tmp/kora-player-maintenance/data/players/*.json'):
    d=json.load(open(p))
    if d.get('clubId')!=clubId: continue
    ours.append(d)
print('our profiles',len(ours))
matched=0; unmatched=[]; rows=[]
for d in ours:
    key=nrm(d.get('squadName') or d.get('nameEn') or '')
    f=feed.get(key)
    if not f:
        # surname+initial fallback
        toks=[t for t in re.split(r'[^A-Za-z]+',d.get('squadName') or '') if t]
        cand=[v for k,v in feed.items() if toks and k.endswith(nrm(toks[-1])) and v['name'][:1].lower()==toks[0][:1].lower()]
        f=cand[0] if len(cand)==1 else None
    st=(d.get('stats') or [{}])[0]
    if not f:
        unmatched.append(d['nameEn']); continue
    matched+=1
    rows.append((d['nameEn'],st.get('appearances'),st.get('goals'),st.get('assists'),f['app'],f['goals'],f['assists']))
print('matched',matched,'unmatched',len(unmatched),unmatched[:8])
print('name | ours(app,g,a) through', (ours[0].get('stats') or [{}])[0].get('through'), '| espn(app,g,a)')
for r in sorted(rows,key=lambda x:-(x[4] or 0))[:12]:
    print('%-28s %s,%s,%s  ->  %s,%s,%s'%r)
deltas=[(r[4]-(r[1] or 0)) for r in rows if r[1] is not None]
print('delta apps min/max', min(deltas) if deltas else None, max(deltas) if deltas else None)
