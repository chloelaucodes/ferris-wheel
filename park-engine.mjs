const validRun = run => typeof run==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(run);
const createId = prefix => prefix + '-' + globalThis.crypto.randomUUID().slice(0,8);
const now = () => new Date().toISOString();
const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
class DemoError extends Error { constructor(message, status=409) { super(message);this.status=status; } }
const insist = (condition,message,status) => { if(!condition)throw new DemoError(message,status); };
export const BIKE_DOCKS = 12;
export const REFERRALS = ['Unknown','Social Media','Friend','Partner module','Walk-up'];
const londonClock = () => new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
const FEATURES_SQL = `
CREATE TABLE IF NOT EXISTS perks (
  id TEXT PRIMARY KEY, run TEXT NOT NULL, party_id TEXT NOT NULL REFERENCES parties(id),
  transaction_id TEXT NOT NULL REFERENCES transactions(id), partner TEXT NOT NULL, code TEXT NOT NULL, offer TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Issued','Eligible','Redeemed')), issued_at TEXT NOT NULL,
  UNIQUE (transaction_id, partner)
);
UPDATE promotions SET single_use=1 WHERE code='BC001';
UPDATE promotions SET min_points=500 WHERE code='ARCADE50';
INSERT OR IGNORE INTO promotions(code,partner,kind,amount,single_use,min_points,needs_member) VALUES
  ('BC002','Bumper Cars','fixed',1000,1,NULL,0), ('BC003','Bumper Cars','fixed',1000,1,NULL,0),
  ('GAMESBUNDLE','Games Bundle','percent',20,0,NULL,1), ('SOCIAL10','Social Media','percent',10,0,NULL,0);
UPDATE wheel_events SET label='Drone show',theme='Live Shows',starts_at='19:00',ends_at='19:30' WHERE id='drone';
INSERT OR IGNORE INTO wheel_events VALUES ('falconry','Falconry show','Mini Zoo','15:00','15:30');
UPDATE cabs SET event_id='falconry' WHERE id='B1' AND event_id IS NULL;
`;

export function createParkEngine(db) {
  const get=(sql,...values)=>db.prepare(sql).get(...values);
  const all=(sql,...values)=>db.prepare(sql).all(...values);
  const run=(sql,...values)=>db.prepare(sql).run(...values);
  const groupFor=(size,group)=>size>=4?group==='C':group==='A'||group==='B';
  migrate();

  // Partner-module features (Connections Made). Columns are added in place so older demo databases keep working.
  function migrate() {
    const add=(table,column,definition)=>{
      if(!all(`PRAGMA table_info(${table})`).some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    };
    add('parties','referral',"TEXT NOT NULL DEFAULT 'Unknown'");
    add('transactions','arcade_points','INTEGER');
    add('transactions','member_id','TEXT');
    add('promotions','single_use','INTEGER NOT NULL DEFAULT 0');
    add('promotions','min_points','INTEGER');
    add('promotions','needs_member','INTEGER NOT NULL DEFAULT 0');
    add('allocations','show_event','TEXT');
    db.exec(FEATURES_SQL);
  }

  function listRuns() {
    return all(`SELECT recent.run,recent.parties,recent.started_at,
        (SELECT p.name FROM parties p WHERE p.run=recent.run ORDER BY p.created_at,p.id LIMIT 1) AS name
      FROM (SELECT run,count(*) AS parties,min(created_at) AS started_at FROM parties GROUP BY run
        ORDER BY started_at DESC LIMIT 20) AS recent ORDER BY recent.started_at DESC`);
  }

  function snapshot(context) {
    return {
      parties:all('SELECT * FROM parties WHERE run=? ORDER BY created_at,id',context),
      people:all('SELECT people.* FROM people JOIN parties ON parties.id=people.party_id WHERE parties.run=? ORDER BY people.rowid',context),
      transactions:all('SELECT transactions.* FROM transactions JOIN parties ON parties.id=transactions.party_id WHERE parties.run=? ORDER BY transactions.rowid',context),
      queue_entries:all('SELECT queue_entries.*, parties.lane, parties.size FROM queue_entries JOIN parties ON parties.id=queue_entries.party_id WHERE parties.run=? ORDER BY queue_entries.id',context),
      allocations:all('SELECT allocations.*, queue_entries.party_id FROM allocations JOIN queue_entries ON queue_entries.id=allocations.queue_id WHERE allocations.run=? ORDER BY allocations.rowid',context),
      cabs:all(`SELECT cabs.*, allocations.id AS current_allocation,
           CASE WHEN allocations.status='Boarded' THEN parties.size ELSE 0 END AS aboard
        FROM cabs LEFT JOIN allocations ON allocations.cab_id=cabs.id AND allocations.run=? AND allocations.status IN ('Ready','Boarded')
        LEFT JOIN queue_entries ON queue_entries.id=allocations.queue_id LEFT JOIN parties ON parties.id=queue_entries.party_id ORDER BY cabs.id`,context),
      promotions:all('SELECT * FROM promotions ORDER BY code'),
      perks:all('SELECT * FROM perks WHERE run=? ORDER BY issued_at,rowid',context),
      wheel_events:all('SELECT * FROM wheel_events ORDER BY ends_at IS NULL,starts_at')
    };
  }
  function createParty(context,form) {
    const name=typeof form.name==='string'?form.name.trim():'';
    insist(name.length>0&&name.length<=42,'Enter a party name up to 42 characters.',400);
    insist(Number.isInteger(form.size)&&form.size>=1&&form.size<=6,'Party size must be between 1 and 6.',400);
    insist(['Normal','Fast Pass'].includes(form.lane),'Choose Normal or Fast Pass.',400);
    const mode=form.mode??'Unknown';
    insist(['Walk','Bus','Bike','Car','Other','Unknown'].includes(mode),'Choose an arrival mode.',400);
    const referral=form.referral??'Unknown';
    insist(REFERRALS.includes(referral),'Choose how the party heard about the wheel.',400);
    insist(get('SELECT count(*) AS total FROM parties WHERE run=?',context).total<24,'Open a new demo run to add more than 24 parties.');
    if(mode==='Bike'){
      const docked=bikesDocked(context);
      insist(docked+form.size<=BIKE_DOCKS,'Bike rack full: '+(BIKE_DOCKS-docked)+' of '+BIKE_DOCKS+' docks free.');
    }
    const party=createId('P');
    run('INSERT INTO parties(id,run,name,size,lane,session_id,created_at,arrival_mode,referral) VALUES (?,?,?,?,?,?,?,?,?)',
      party,context,name,form.size,form.lane,createId('S'),now(),mode,referral);
    for(let i=1;i<=form.size;i++)run('INSERT INTO people VALUES (?,?,?)',createId('V'),party,name+' · Rider '+i);
    return party;
  }
  // Rental bikes stay docked at the wheel's rack until that party's ride is complete.
  function bikesDocked(context) {
    return get(`SELECT coalesce(sum(parties.size),0) AS docked FROM parties LEFT JOIN queue_entries ON queue_entries.party_id=parties.id
      WHERE parties.run=? AND parties.arrival_mode='Bike' AND coalesce(queue_entries.status,'')!='Complete'`,context).docked;
  }
  function perk(context,party,ticket,partner,code,offer,status='Issued') {
    run(`INSERT OR IGNORE INTO perks(id,run,party_id,transaction_id,partner,code,offer,status,issued_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      createId('PK'),context,party.id,ticket.id,partner,code,offer,status,now());
  }
  function advance(context,action) {
    if(action.type==='add')return createParty(context,action);
    const party=get('SELECT * FROM parties WHERE id=? AND run=?',String(action.party??''),context);
    insist(party,'Select an existing party.',404);
    const ticket=get('SELECT * FROM transactions WHERE party_id=?',party.id);
    const entry=get('SELECT * FROM queue_entries WHERE party_id=?',party.id);
    const allocation=entry?get('SELECT * FROM allocations WHERE queue_id=?',entry.id):null;
    switch(action.type) {
      case 'issue': {
        insist(!ticket,'This party already has a ticket.');
        const base=(party.lane==='Fast Pass'?3000:2500)*party.size;
        const code=String(action.code??'').trim().toUpperCase();
        const promo=code?get('SELECT * FROM promotions WHERE code=?',code):null;
        insist(!code||promo,'Discount code not recognised.',400);
        const points=promo?.min_points!=null?action.points:null;
        if(promo?.min_points!=null)insist(Number.isInteger(points)&&points>=promo.min_points,
          promo.code+' needs at least '+promo.min_points+' arcade membership points.',400);
        const member=promo?.needs_member?String(action.member??'').trim().toUpperCase():null;
        if(promo?.needs_member)insist(/^[A-Z0-9-]{4,20}$/.test(member),'Enter the games membership card number.',400);
        if(promo?.single_use)insist(!get(`SELECT transactions.id FROM transactions JOIN parties ON parties.id=transactions.party_id
          WHERE parties.run=? AND transactions.promotion_code=? AND transactions.status!='Failed'`,context,promo.code),'That prize code has already been used.');
        const discount=promo?Math.min(base,promo.kind==='percent'?Math.round(base*promo.amount/100):promo.amount):0;
        run(`INSERT INTO transactions(id,party_id,promotion_code,base_cents,discount_cents,status,checked_at,arcade_points,member_id)
          VALUES (?,?,?,?,?,?,NULL,?,?)`,createId('TX'),party.id,promo?.code??null,base,discount,'Pending',points,member);
        break;
      }
      case 'pay':
      case 'fail':
        insist(ticket&&['Pending','Failed'].includes(ticket.status),'This ticket is not awaiting payment.');
        run('UPDATE transactions SET status=? WHERE id=?',action.type==='pay'?'Paid':'Failed',ticket.id);
        if(action.type==='pay'){
          perk(context,party,ticket,'Burger Place','FERRISWHEEL','Free burger');
          if(party.size>=4)perk(context,party,ticket,'Ice Cream Parlour','PARLOUR10','10% off for parties of 4+');
        }
        break;
      case 'register':
        insist(ticket?.status==='Paid','Only paid transactions can be shared with Italian Place.');
        insist(!get("SELECT id FROM perks WHERE transaction_id=? AND partner='Italian Place'",ticket.id),'Italian Place already registered this transaction.');
        perk(context,party,ticket,'Italian Place',createId('IT').toUpperCase(),'Partner voucher for eligible transaction','Eligible');
        break;
      case 'redeem': {
        const item=get('SELECT * FROM perks WHERE id=? AND party_id=?',String(action.perk??''),party.id);
        insist(item,'Select a perk belonging to this party.',404);
        insist(item.status!=='Redeemed','That perk has already been redeemed.');
        run("UPDATE perks SET status='Redeemed' WHERE id=?",item.id);
        break;
      }
      case 'check':
        insist(ticket?.status==='Paid'&&!ticket.checked_at,'A paid, unchecked ticket is required.');
        run('UPDATE transactions SET checked_at=? WHERE id=?',now(),ticket.id);
        break;
      case 'queue':
        insist(ticket?.checked_at&&!entry,'Check the ticket first. Each party may join only once.');
        run('INSERT INTO queue_entries(party_id,ticket_id,status,joined_at) VALUES (?,?,?,?)',party.id,ticket.id,'Queued',now());
        break;
      case 'allocate': {
        insist(entry?.status==='Queued'&&!allocation,'The party must be waiting in the queue.');
        const cab=get('SELECT * FROM cabs WHERE id=?',String(action.cab??''));
        insist(cab&&groupFor(party.size,cab.boarding_group),'This cab does not serve that party size.');
        insist(cab.capacity>=party.size,'The whole party must fit in the cab.');
        insist(!get("SELECT id FROM allocations WHERE run=? AND cab_id=? AND status IN ('Ready','Boarded')",context,cab.id),'That cab is occupied or reserved.');
        const ahead=all(`SELECT parties.size FROM queue_entries JOIN parties ON parties.id=queue_entries.party_id
          WHERE parties.run=? AND parties.lane=? AND queue_entries.status='Queued' AND queue_entries.id<?`,context,party.lane,entry.id);
        insist(!ahead.some(row=>row.size<=cab.capacity&&groupFor(row.size,cab.boarding_group)),'An earlier eligible party is waiting in this lane.');
        run('INSERT INTO allocations(id,run,queue_id,cab_id,status) VALUES (?,?,?,?,?)',createId('AL'),context,entry.id,cab.id,'Ready');
        run("UPDATE queue_entries SET status='Allocated' WHERE id=?",entry.id);
        break;
      }
      case 'board':
        insist(allocation?.status==='Ready','Allocate a cab before boarding.');
        {
          // Rides that depart during a scheduled show (London time) are tagged as show rides.
          const clock=typeof action.clock==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(action.clock)?action.clock:londonClock();
          // A simulated show (demo button) overrides the clock.
          const simulated=action.show==null||action.show===''?null:get('SELECT id FROM wheel_events WHERE id=?',String(action.show));
          insist(action.show==null||action.show===''||simulated,'Unknown show.',400);
          const show=simulated??get(`SELECT id FROM wheel_events WHERE length(starts_at)=5 AND starts_at<=? AND ends_at>? ORDER BY starts_at LIMIT 1`,clock,clock);
          run("UPDATE allocations SET status='Boarded',boarded_at=?,show_event=? WHERE id=?",now(),show?.id??null,allocation.id);
        }
        break;
      case 'finish':
        insist(allocation?.status==='Boarded','The party must be aboard before finishing.');
        run("UPDATE allocations SET status='Complete',unloaded_at=? WHERE id=?",now(),allocation.id);
        run("UPDATE queue_entries SET status='Complete' WHERE id=?",entry.id);
        break;
      default: throw new DemoError('Unknown action.',400);
    }
    return party.id;
  }
  function execute(context,action) {
    insist(validRun(context),'Invalid demo run.',400);
    insist(action&&validRun(action.key)&&typeof action.type==='string','Invalid action.',400);
    const {key,type,party,name,size,lane,mode,code,cab,referral,points,member,clock,perk,show}=action;
    const fingerprint=JSON.stringify({type,party,name,size,lane,mode,code,cab,referral,points,member,clock,perk,show});
    db.exec('BEGIN IMMEDIATE;');
    let partyId,replayed=false;
    try {
      const prior=get('SELECT payload,party_id FROM actions WHERE run=? AND action_key=?',context,key);
      if(prior){
        insist(prior.payload===fingerprint,'That request key already belongs to a different action.');
        replayed=true;partyId=prior.party_id;
      }else{
        partyId=advance(context,action);
        run('INSERT INTO actions VALUES (?,?,?,?)',context,key,fingerprint,partyId);
      }
      db.exec('COMMIT;');
    }catch(error){db.exec('ROLLBACK;');throw error;}
    return {replayed,partyId,db:snapshot(context),runs:listRuns()};
  }
  async function route(request) {
    const url=new URL(request.url),context=url.searchParams.get('run');
    try{
      insist(validRun(context),'Invalid demo run.',400);
      if(request.method==='GET')return json({db:snapshot(context),runs:listRuns()});
      if(request.method!=='POST')return json({error:'Method not allowed.'},405);
      insist(request.headers.get('Origin')===url.origin&&request.headers.get('Content-Type')?.startsWith('application/json'),'Expected a same-origin JSON action.',403);
      const reader=request.body?.getReader();insist(reader,'Missing action.',400);
      let size=0,raw='';
      const decoder=new TextDecoder();
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        size+=part.value.byteLength;
        if(size>4096){await reader.cancel();throw new DemoError('Action body is too large.',413);}
        raw+=decoder.decode(part.value,{stream:true});
      }
      let data;
      try{data=JSON.parse(raw+decoder.decode());}catch{throw new DemoError('Invalid action JSON.',400);}
      return json(execute(context,data));
    }catch(error){
      if(error instanceof DemoError)return json({error:error.message},error.status);
      console.error('Local park operation failed:',error.name);
      return json({error:'The local database could not complete this action.'},500);
    }
  }
  return {execute,snapshot,listRuns,route,close:()=>db.close()};
}
