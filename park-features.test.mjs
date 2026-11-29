import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPark} from './park-db.mjs';

const park=createPark(join(mkdtempSync(join(tmpdir(),'ferris-features-')),'demo.sqlite'));
const run=randomUUID();
const send=(type,props={})=>park.execute(run,{key:randomUUID(),type,...props});
const add=(props)=>send('add',{name:'Crew',size:2,lane:'Normal',mode:'Walk',...props}).partyId;
const ready=(party,issue={})=>{send('issue',{party,...issue});send('pay',{party});send('check',{party});send('queue',{party});};

// Social Media referral tracking.
const social=add({referral:'Social Media'});
assert.equal(park.snapshot(run).parties.find(p=>p.id===social).referral,'Social Media');
assert.throws(()=>add({referral:'Billboard'}),/heard about/);

// Amazing Arcade: ARCADE50 needs 500+ membership points.
const arcade=add({});
assert.throws(()=>send('issue',{party:arcade,code:'ARCADE50',points:499}),/500 arcade/);
const t=send('issue',{party:arcade,code:'ARCADE50',points:650}).db.transactions.find(x=>x.party_id===arcade);
assert.equal(t.discount_cents,t.base_cents/2);
assert.equal(t.arcade_points,650);

// Bumper Cars prize codes are single use within a run.
const winner=add({});send('issue',{party:winner,code:'BC002'});
assert.throws(()=>send('issue',{party:add({}),code:'BC002'}),/already been used/);

// Games Bundle needs a membership card.
const bundle=add({});
assert.throws(()=>send('issue',{party:bundle,code:'GAMESBUNDLE'}),/membership card/);
assert.equal(send('issue',{party:bundle,code:'GAMESBUNDLE',member:'gm-1042'}).db.transactions.find(x=>x.party_id===bundle).member_id,'GM-1042');

// Burger Place for every paid party; Ice Cream Parlour for parties of 4+.
const big=add({size:4});
ready(big);
const small=add({});ready(small);
const perks=park.snapshot(run).perks;
assert.deepEqual(perks.filter(p=>p.party_id===big).map(p=>p.code).sort(),['FERRISWHEEL','PARLOUR10']);
assert.deepEqual(perks.filter(p=>p.party_id===small).map(p=>p.code),['FERRISWHEEL']);

// Italian Place registers paid transactions as eligible, then the voucher can be redeemed once.
assert.throws(()=>send('register',{party:winner}),/Only paid/);
const italian=send('register',{party:big}).db.perks.find(p=>p.party_id===big&&p.partner==='Italian Place');
assert.equal(italian.status,'Eligible');
assert.throws(()=>send('register',{party:big}),/already registered/);
send('redeem',{party:big,perk:italian.id});
assert.throws(()=>send('redeem',{party:big,perk:italian.id}),/already been redeemed/);

// Live Shows / Mini Zoo: boarding during a show tags the ride.
send('allocate',{party:big,cab:'C1'});
send('board',{party:big,clock:'19:10'});
assert.equal(park.snapshot(run).allocations.find(a=>a.party_id===big).show_event,'drone');
send('allocate',{party:small,cab:'A1'});
send('board',{party:small,clock:'12:00'});
assert.equal(park.snapshot(run).allocations.find(a=>a.party_id===small).show_event,null);

// Transport: 12 bike docks, released when the party's ride completes.
const cyclists=add({size:6,mode:'Bike'});add({size:6,mode:'Bike'});
assert.throws(()=>add({size:1,mode:'Bike'}),/Bike rack full/);
send('finish',{party:big});ready(cyclists);send('allocate',{party:cyclists,cab:'C1'});send('board',{party:cyclists});send('finish',{party:cyclists});
add({size:6,mode:'Bike'});

park.close();
console.log('Verified referrals, arcade points, single-use prize codes, games bundle, burger/parlour/Italian perks, show rides and bike rack.');

// Simulated collaboration hours override the clock.
{
  const park2=createPark(join(mkdtempSync(join(tmpdir(),'ferris-sim-')),'demo.sqlite'));
  const r=randomUUID(),go=(type,props={})=>park2.execute(r,{key:randomUUID(),type,...props});
  const p=go('add',{name:'Sim',size:2,lane:'Normal'}).partyId;
  for(const type of ['issue','pay','check','queue'])go(type,{party:p});
  go('allocate',{party:p,cab:'A2'});
  assert.throws(()=>go('board',{party:p,show:'fireworks'}),/Unknown show/);
  go('board',{party:p,show:'seasonal',clock:'12:00'});
  assert.equal(park2.snapshot(r).allocations[0].show_event,'seasonal');
  park2.close();
  console.log('Verified simulated show hours.');
}
