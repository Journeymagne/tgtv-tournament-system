const test = require('node:test');
const assert = require('node:assert/strict');
const {loadSources}=require('../../src/domain/history-sources');
const {eligibleGames}=require('../../src/domain/kill-team-statistics');

test('an explicit table zero survives for review without converting an empty cell to a match',()=>{
  const source={gid:12345,name:'Zero',start:'2025-11-10T00:00:00Z',
    rows:[[],[],['Rank','Player','Table','VP','TP'],[1,'A','0',9,3],[2,'B','0',0,0],[3,'C',null,0,0]]};
  const {events:[event]}=require('../../src/domain/history-ratings').prepareHistory(loadSources({ezl:[source]}));
  assert.equal(event.matches.length,1);
  assert.equal(event.matches[0].heldReason,'invalid-table');
  assert.equal(event.matches[0].a.score,9);
  assert.equal(event.matches[0].b.entryId,'ezl:12345:9');
});

test('archive keeps source stages, BYEs and adjudicated venue without relabelling a guest as a proxy',()=>{
  const input={challonge:{events:[{name:'Cup',slug:'minor',start:'2025-11-10T00:00:00Z',
    entries:[{id:'a',name:'Guest'}], stageLabels:['F'],byeLabels:[{name:'Guest'}],standings:[],matches:[]}]},
    overrides:{'tg-minor':{venueMode:'irl'}}};
  const [event]=loadSources(input);
  assert.equal(event.venueOverride,'irl');
  assert.equal(event.byes[0].name,'Guest');
  assert.deepEqual(event.stageLabels,['F']);
  assert.ok(!event.entries[0].isProxy);
});
test('faction statistics omit all earlier editions and technical draws but retain actual draws',()=>{
  const draw={status:'completed',submittedAt:'2024-10-04T20:00:00Z',result:{winnerId:null,scores:{1:{total:9},2:{total:9}}}};
  const old={...draw,submittedAt:'2024-10-04T19:59:59Z'};
  const zero={...draw,result:{winnerId:null,scores:{1:{total:0},2:{total:0}}}};
  assert.deepEqual(eligibleGames([old,draw,zero],null,new Set()),[draw]);
});
test('series without individual games are excluded from faction statistics', ()=>{
  const game={status:'completed',result:{historicalSeries:true},sourceType:'tournament_match',tournament:{id:2}};
  assert.equal(eligibleGames([game],null,new Set([2])).length,0);
});
test('mirrored EZL supplement only adds faction to verified seats, preserves Challonge result',()=>{
  const [cup]=loadSources({challonge:{events:[{slug:'hyperturbo',entries:[{id:'l',name:'L'},{id:'r',name:'R'}],
    matches:[{a:{entryId:'l',score:14},b:{entryId:'r',score:16},ezl:{rows:[10,8]},reportedOutcome:'b'}]}]},
    ezl:[{gid:316997992,rows:[[],[],['Player','Faction'],['X','Ratlings'],['Y','Kasrkin'],[],
      ['Z','Novitiates'],['R','Orks'],[],['L','Kommandos']]}]});
  assert.equal(cup.matches[0].a.faction,'Kommandos');
  assert.equal(cup.matches[0].b.faction,'Orks');
  assert.equal(cup.matches[0].a.score,14);
});
test('Junior uses team TP and explicit byes while Hogfathers stays archive-only',()=>{
  const sheet={gid:613383594,name:'Junior',start:'2025-11-23T00:00:00Z',
    rows:[[],[],['Rank','Player','Table','VP','TP'],[1,'Mike/Oksfold',1,23,3],[2,'Che/Beer',1,22,3],
      [],[],[],[6,'Madbro/Geo',5,28,3]]};
  const input={events:[{source:'ezl',gid:10,name:'Other',start:sheet.start,entries:[{id:'x',name:'oksfold',userId:7}],matches:[]}],
    ezl:[sheet,{...sheet,gid:953091542,name:'Hogfathers'}]};
  const {prepareHistory}=require('../../src/domain/history-ratings');
  const events=prepareHistory(loadSources(input)).events;
  const junior=events.find(e=>e.gid===613383594),hog=events.find(e=>e.gid===953091542);
  assert.equal(junior.teamSize,2);
  assert.equal(junior.entries[0].members[1].userId,7);
  assert.equal(junior.entries[0].members[0].userId,undefined);
  assert.equal(junior.matches[0].reportedOutcome,'draw');
  assert.equal(junior.matches[0].heldReason,null);
  assert.equal(junior.matches[1].heldReason,'bye');
  assert.equal(junior.matches[1].a.score,28);
  assert.equal(junior.matches[1].a.points,3);
  assert.equal(junior.teamRatingPolicy,'ranked');
  assert.equal(hog.archiveOnly,true);
  assert.deepEqual([hog.ratedTeam,hog.ratedIndividual,hog.factionStats],[false,false,false]);
  assert.ok(hog.matches.every(m=>m.heldReason==='excluded'));
});

test('skipped KT21 results retain source scores and do not suppress new unresolved games',()=>{
  const {prepareHistory}=require('../../src/domain/history-ratings');
  const match={key:'gachie2|main|-|Round 4|55',a:{entryId:'ch:pandaladin',score:20},b:{entryId:'ch:tot_',score:16},reportedOutcome:null};
  const event={source:'thundergrounds',slug:'gachie2',start:'2024-03-01T12:00:00Z',
    entries:[{id:match.a.entryId},{id:match.b.entryId}],matches:[match,{...match,key:'other'}]};
  const input=loadSources({events:[event]});
  const [skipped,other]=prepareHistory(input).events[0].matches;
  assert.deepEqual([skipped.heldReason,skipped.a.score,skipped.b.score,skipped.reportedOutcome],['excluded',20,16,null]);
  assert.equal(other.heldReason,'unresolved');
  assert.deepEqual(loadSources({events:input}),input);
});

test('confirmed results preserve original scores for comparison and use the registered Solevoy faction',()=>{
  const make=(slug,key,a,b,scores)=>({source:'thundergrounds',slug,start:'2026-01-04T12:00:00Z',
    entries:[{id:a},{id:b},{id:'ch:solevoy',faction:'Hernkyn Yaegirs'}],
    matches:[{key,a:{entryId:a,score:scores[0]},b:{entryId:b,score:scores[1]},checks:['low']}]});
  const turbo=make('nowolfs','nowolfs|main|-|Round 3|62','ch:_pinkie_pie_','ch:gulastus',[57,43]);
  turbo.matches.push({key:'other',a:{entryId:'x',score:5},b:{entryId:'ch:solevoy',score:8,faction:'Hearthkyn Salvagers'},reportedOutcome:'b'});
  const e5=make('rotateanotherday','rotateanotherday|final|-|-|6','ch:kancler45','ch:pandaladin',[2,3]);
  const {prepareHistory}=require('../../src/domain/history-ratings');
  const input=loadSources({events:[turbo,e5]});
  const [first,second]=prepareHistory(input).events;
  const [win,other]=first.matches, played=second.matches[0];
  assert.deepEqual([win.heldReason,win.reportedOutcome,win.a.score,win.b.score],['forfeit','a',12,0]);
  assert.deepEqual(win.sourceScores,[57,43]);
  assert.equal(other.b.faction,'Hernkyn Yaegirs');
  assert.deepEqual([played.heldReason,played.reportedOutcome,played.resultType,played.a.score,played.b.score],[null,'b','played',2,3]);
  assert.deepEqual(loadSources({events:input}),input);
  assert.equal(turbo.matches[0].a.score,57);
  assert.throws(()=>loadSources({events:[make('nowolfs',win.key,'ch:other','ch:gulastus',[57,43])]}),/participants/i);
});

test('historical faction names keep their edition and ignore unassigned teams',()=>{
  const {historicalFaction}=require('../../src/domain/history-sources');
  assert.equal(historicalFaction("Mandrake"),"Mandrakes");
  assert.equal(historicalFaction("Fellgore Ravagers"),"Fellgor Ravagers");
  assert.equal(historicalFaction("VeteranGuardsmen"),"Veteran Guardsmen");
  assert.equal(historicalFaction("Random"),"");
  assert.equal(historicalFaction("Unknown legacy faction"),"Unknown legacy faction");
});
