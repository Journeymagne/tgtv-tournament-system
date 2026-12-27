const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../public/studio/cloud');
const model = require('../../public/studio/model');
const memory = () => {
 const values = new Map();
 return {getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value), removeItem: key => values.delete(key), keys:()=>[...values.keys()], get length(){return values.size}, key:index=>[...values.keys()][index]??null};
};
function harness(storage=memory()) {
 const project=model.newProject('team','Team'), calls=[], cleaned=[];
 const server={teams:[{id:'team',name:'Team',revision:1}],deletedIds:[],failDelete:false,failRename:false};
 const cloud=create({storage,schedule:null,loadProject:async()=>JSON.stringify(project),onRemove:async id=>cleaned.push(id),onRename:async(id,name)=>project.team.name=name,request:async(url,options)=>{
  calls.push({url,...options});let value;
  if(url==='/api/session')value={csrfToken:'token'};
  else if(url==='/api/drafts')value={teams:server.teams,deletedIds:server.deletedIds};
  else if(options.method==='DELETE') {
   if(server.failDelete)return {ok:false,status:503,json:async()=>({error:'Unavailable'})};
   server.teams=[];server.deletedIds=['team'];value={id:'team',deleted:true};
  } else if(options.method==='PATCH'){
   if(server.failRename)return {ok:false,status:503,json:async()=>({error:'Unavailable'})};
   const body=JSON.parse(options.body);value={id:'team',name:body.name,revision:body.revision+1};
  } else {value={id:'team',name:'Team',revision:2};}
  return {ok:true,status:200,json:async()=>structuredClone(value)};
 }});
 return {cloud,storage,server,project,calls,cleaned};
}
test('deleted teams are removed from the queue and cannot be tracked or republished', async()=>{
 const h=harness();await h.cloud.connect();h.cloud.track(h.project);
 await h.cloud.remove('team');h.cloud.track(h.project);await h.cloud.flush();await h.cloud.save('team',true);
 assert.deepEqual(h.cloud.list(),[]);
 assert(h.cleaned.includes('team'));
 assert.equal(h.calls.filter(c=>c.method==='PUT'||c.method==='POST').length,0);
 assert.equal(JSON.parse(h.calls.find(c=>c.method==='DELETE').body).revision,1);
});

test('rename preserves dirty edits and the next autosave uses the new name and revision', async()=>{
 const h=harness();await h.cloud.connect();h.project.strategicPloys[0].body='Private edit';h.cloud.track(h.project);
 await h.cloud.rename('team','New name',1);
 assert.equal(h.cloud.state('team').name,'New name');assert.equal(h.cloud.state('team').dirty,true);
 assert.equal(h.project.strategicPloys[0].body,'Private edit');
 await h.cloud.flush();const body=JSON.parse(h.calls.find(c=>c.method==='PUT').body);
 assert.equal(body.revision,2);assert.equal(body.project.team.name,'New name');assert.equal(body.project.strategicPloys[0].body,'Private edit');
});

test('a failed rename does not change the local name or revision and allows retry', async()=>{
 const h=harness();await h.cloud.connect();h.server.failRename=true;
 await assert.rejects(h.cloud.rename('team','New name',1),/Unavailable/);
 assert.equal(h.project.team.name,'Team');assert.equal(h.cloud.state('team').revision,1);
 h.server.failRename=false;await h.cloud.rename('team','New name',1);assert.equal(h.project.team.name,'New name');
});

test('publishing a saved card uses only its confirmed revision and keeps the active editor in sync', async()=>{
 const h=harness();await h.cloud.connect();
 await h.cloud.manage('team',1,'publish',true);
 const change=h.calls.find(call=>call.method==='PATCH');
 assert.equal(change.url,'/api/drafts/team/publication');
 assert.deepEqual(JSON.parse(change.body),{revision:1,action:'publish',contestEntry:true});
 assert.equal(h.cloud.state('team').revision,2);
 h.project.team.version='1.1';h.cloud.track(h.project);
 await assert.rejects(h.cloud.manage('team',2,'playtest'),/сохранения/);
 await h.cloud.flush();
 assert.equal(JSON.parse(h.calls.find(call=>call.method==='PUT').body).revision,2);
});

test('refresh updates visibility and version data without advancing an older editor past unseen edits', async()=>{
 const h=harness();await h.cloud.connect();
 Object.assign(h.server.teams[0],{revision:3,listed:true,publicationId:'release',version:'2',publishedVersion:'1',hasChanges:true});
 await h.cloud.connect(true);
 const team=h.cloud.state('team');
 assert.equal(team.version,'2');
 assert.equal(team.hasChanges,true);
 assert.equal(team.revision,1);
 assert.equal(team.remoteRevision,3);
 await h.cloud.manage('team',team.remoteRevision,'withdraw');
 assert.equal(h.cloud.state('team').remoteRevision,4);
 assert.equal(h.cloud.state('team').revision,1);
 h.project.team.subtitle='Change from older tab';
 h.cloud.track(h.project);await h.cloud.flush();
 assert.equal(JSON.parse(h.calls.find(call=>call.method==='PUT').body).revision,1);
});

test('renaming from a newer listing never advances an old editor past content it has not loaded', async()=>{
 const h=harness();await h.cloud.connect();h.server.teams[0].revision=3;await h.cloud.connect(true);
 await h.cloud.rename('team','New name',3);
 assert.equal(h.cloud.state('team').revision,1);assert.equal(h.cloud.state('team').remoteRevision,4);
 assert.equal(h.cloud.state('team').conflict,true);h.cloud.track(h.project);await h.cloud.flush();
 const upload=JSON.parse(h.calls.find(c=>c.method==='PUT').body);
 assert.equal(upload.revision,1);assert.notEqual(upload.recoveryId,'team');
});

test('tracked edits upload without reading browser storage or another tab\'s project', async()=>{
 const uploads=[];
 const cloud=create({storage:memory(),schedule:null,loadProject:async()=>{throw Error('Quota exceeded')},request:async(url,options)=>{
  let value=url==='/api/session'?{csrfToken:'token'}:{teams:[]};
  if(options.method==='PUT'){const body=JSON.parse(options.body);uploads.push(body.project);value={id:body.project.team.id,name:body.project.team.name,revision:1}}
  return {ok:true,json:async()=>value};
 }});
 const project=model.newProject('memory-only','My edits');cloud.track(project);
 project.team.name='Other tab';await cloud.flush();
 assert.equal(uploads.length,1);assert.equal(uploads[0].team.name,'My edits');
 assert.equal(cloud.state('memory-only').dirty,false);
});

test('autosave debounces edits for less than a second', async()=>{
 const callbacks=new Map(),uploads=[];let sequence=0,wait;
 const cloud=create({storage:memory(),schedule:null,delay:(fn,ms)=>{wait=ms;callbacks.set(++sequence,fn);return sequence},cancel:id=>callbacks.delete(id),loadProject:async()=>null,request:async(url,options)=>{
  let value=url==='/api/session'?{csrfToken:'token'}:{teams:[{id:'team',revision:1}]};
  if(options.method==='PUT'){uploads.push(JSON.parse(options.body));value={id:'team',revision:2}}
  return {ok:true,json:async()=>value};
 }});
 const project=model.newProject('team','First');await cloud.connect();cloud.track(project);
 project.team.name='Second';cloud.track(project);assert.equal(callbacks.size,1);assert(wait<1000);
 callbacks.values().next().value();await cloud.flush();
 assert.equal(uploads.length,1);assert.equal(uploads[0].project.team.name,'Second');
});

test('a queued autosave cannot reactivate a superseded snapshot while newer edits await durable storage',{timeout:5000},async()=>{
 const storage=memory(),uploads=[],recovered=[];
 let begin,release,releaseWrite,holdWrite=false,revision=1;
 const preparing=new Promise(resolve=>begin=resolve),prepared=new Promise(resolve=>release=resolve);
 const writing=new Promise(resolve=>releaseWrite=resolve);
 const cloud=create({storage,schedule:null,loadProject:async()=>null,
  journal:{keys:async()=>storage.keys(),load:async key=>storage.getItem(key),remove:async key=>storage.removeItem(key),
   save:async(key,value)=>{if(holdWrite)await writing;storage.setItem(key,value);return true}},
  beforeSave:async()=>{begin();await prepared;return true},onRecover:(id,project)=>recovered.push(project),
  request:async(url,options={})=>{
   let value=url==='/api/session'?{csrfToken:'token'}:{teams:[{id:'team',name:'Team',revision}]};
   if(options.method==='PUT'){
    const body=JSON.parse(options.body);uploads.push(body);
    if(body.revision===revision)value={id:'team',name:body.project.team.name,revision:++revision};
    else value={id:body.recoveryId,name:'Team (копия правок)',revision:1,recoveredFrom:'team',original:{id:'team',revision}};
   }
   return {ok:true,json:async()=>value};
  }});
 await cloud.connect();const project=model.newProject('team','Team');cloud.track(project);
 const flushing=cloud.flush();await preparing;
 holdWrite=true;project.team.subtitle='Newer edit';cloud.track(project);
 release();await flushing;releaseWrite();await cloud.flush();
 assert.equal(uploads.length,1,'only the newest snapshot may be uploaded');
 assert.equal(uploads[0].project.team.subtitle,'Newer edit');
 assert.equal(uploads[0].revision,1);assert.deepEqual(recovered,[]);
 assert.equal(cloud.state('team').dirty,false);
});

for(const conflict of [false,true])for(const phase of ['source','ancestor'])test(`edits during ${conflict?'conflict':'normal'} ${phase} acknowledgement keep their latest content and acknowledged revision`,{timeout:5000},async()=>{
 const storage=memory(),uploads=[],recoveries=[];
 let begin,release,removals=0,revision=1;
 const acknowledging=new Promise(resolve=>begin=resolve),held=new Promise(resolve=>release=resolve);
 const cloud=create({storage,schedule:null,loadProject:async()=>null,
  journal:{keys:async()=>storage.keys(),load:async key=>storage.getItem(key),save:async(key,value)=>{storage.setItem(key,value);return true},
   remove:async key=>{if(++removals===(phase==='source'?1:3)){begin();await held}storage.removeItem(key)}},
  onRecover:(id,project)=>recoveries.push(project),
  request:async(url,options={})=>{
   let value=url==='/api/session'?{csrfToken:'token'}:{teams:[{id:'team',name:'Team',revision}]};
   if(options.method==='PUT'){
    const body=JSON.parse(options.body);uploads.push({url,...body});
    if(conflict&&uploads.length===1)value={id:'recovered-team',name:'Team (копия правок)',revision:1,recoveredFrom:'team',original:{id:'team',revision:2}};
    else value={id:body.project.team.id,name:body.project.team.name,revision:++revision};
   }
   return {ok:true,json:async()=>value};
  }});
 await cloud.connect();const project=model.newProject('team','Team');cloud.track(project);
 // Supersession removes the first key once; acknowledgement removes it again
 // after the uploaded source. Hold that later ancestor cleanup as well.
 if(phase==='ancestor'){project.team.version='2';cloud.track(project)}
 const saving=cloud.save('team');await acknowledging;
 project.team.subtitle='Typed during acknowledgement';cloud.track(project);
 release();await saving;await cloud.flush();
 const id=conflict?'recovered-team':'team';
 assert.equal(uploads.length,2,'the edit made during acknowledgement must be saved');
 assert.equal(uploads[1].url,'/api/drafts/'+id);
 assert.equal(uploads[1].revision,conflict?1:2);
 assert.equal(uploads[1].project.team.subtitle,'Typed during acknowledgement');
 if(conflict)assert.equal(recoveries[0].team.subtitle,'Typed during acknowledgement');
 assert.equal(cloud.state(id).dirty,false);assert.equal(cloud.pendingProject(id),null);
});

test('conflict recovery retains edits typed during upload and continues on the database copy', async()=>{
 const uploads=[],recovered=[];let release,started;
 const sent=new Promise(resolve=>started=resolve),held=new Promise(resolve=>release=resolve);
 const cloud=create({storage:memory(),schedule:null,loadProject:async()=>null,onRecover:(id,project)=>recovered.push({id,project}),makeId:()=> 'recovered-team',request:async(url,options)=>{
  let value=url==='/api/session'?{csrfToken:'token'}:{teams:[{id:'team',name:'Server',revision:1}]};
  if(options.method==='PUT'){
   const body=JSON.parse(options.body);uploads.push({url,...body});
   if(url.endsWith('/team')){started();await held;value={id:'recovered-team',name:'First (копия правок)',revision:1,recoveredFrom:'team',original:{id:'team',name:'Remote edits',revision:2}}}
   else value={id:'recovered-team',name:body.project.team.name,revision:2};
  }
  return {ok:true,json:async()=>value};
 }});
 await cloud.connect();const project=model.newProject('team','First');cloud.track(project);
 const saving=cloud.save('team');await sent;
 const queuedPublish=cloud.save('team',true);
 project.team.subtitle='Typed during save';cloud.track(project);release();await saving;
 assert.equal((await queuedPublish).recoveredFrom,'team');
 assert.equal(uploads.length,1,'a queued publication must not upload stale content to the original');
 assert.equal(recovered[0].project.team.subtitle,'Typed during save');
 assert.equal(recovered[0].project.team.id,'recovered-team');
 assert.equal(cloud.state('team').revision,2);assert.equal(cloud.state('team').dirty,false);
 await cloud.flush();assert.equal(uploads[1].url,'/api/drafts/recovered-team');
 assert.equal(uploads[1].revision,1);assert.equal(uploads[1].project.team.subtitle,'Typed during save');
 assert.equal(cloud.state('recovered-team').dirty,false);
});

test('an unversioned local project cannot adopt the server revision before uploading', async()=>{
 const h=harness();h.project.team.name='Unsynced import';h.cloud.track(h.project);await h.cloud.flush();
 const upload=JSON.parse(h.calls.find(c=>c.method==='PUT').body);
 assert.equal(upload.revision,0);assert.equal(upload.project.team.name,'Unsynced import');
});
test('a failed deletion preserves the draft for retry', async()=>{
 const h=harness();await h.cloud.connect();h.server.failDelete=true;
 await assert.rejects(h.cloud.remove('team'),/Unavailable/);
 assert.equal(h.cloud.list().length,1);assert.deepEqual(h.cleaned,[]);
 h.server.failDelete=false;await h.cloud.remove('team');assert.deepEqual(h.cloud.list(),[]);
});
test('another tab receives deletion and cannot recreate the project from local metadata', async()=>{
 const storage=memory(),a=harness(storage),b=harness(storage);
 await a.cloud.connect();await b.cloud.connect();await a.cloud.remove('team');
 await b.cloud.syncRemoved();b.cloud.track(b.project);await b.cloud.flush();
 assert.deepEqual(b.cloud.list(),[]);assert.deepEqual(b.cleaned,['team']);
 assert.equal(b.calls.filter(c=>['PUT','POST'].includes(c.method)).length,0);
 const stale=harness(storage);await stale.cloud.connect();assert.deepEqual(stale.cloud.list(),[]);
});
test('refresh removes drafts deleted on another device and cleans the local project', async()=>{
 const h=harness();await h.cloud.connect();h.server.teams=[];h.server.deletedIds=['team'];
 await h.cloud.connect(true);assert.deepEqual(h.cloud.list(),[]);assert.deepEqual(h.cleaned,['team']);
});
test('deletion uses the confirmed revision even if refresh finds newer remote content', async()=>{
 const h=harness();await h.cloud.connect();h.server.teams[0].revision=3;
 await h.cloud.connect(true);await h.cloud.remove('team',1);
 assert.equal(JSON.parse(h.calls.find(c=>c.method==='DELETE').body).revision,1);
});

test('refresh never advances the revision of an editor whose newer content was not loaded', async()=>{
 const h=harness();await h.cloud.connect();h.server.teams[0].revision=3;
 await h.cloud.connect(true);assert.equal(h.cloud.state('team').revision,1);
 h.cloud.track(h.project);await h.cloud.flush();
 assert.equal(JSON.parse(h.calls.find(c=>c.method==='PUT').body).revision,1);
});

// Each instance is a real KTCloud tab, with a shared account store and the same
// persisted project key used by community.init. No tab can read another's RAM.
function recoveryHarness() {
 const storage=memory(), uploads=[], recoveries=[], removed=[];
 const original=model.newProject('team','Server'), server={revision:1,deleted:false,fail:true};
 storage.setItem('kt-studio-cards-v6:team',JSON.stringify(original));
 let sequence=0;
 function tab(accountStorage=storage) {
  return create({storage:accountStorage,schedule:null,makeId:()=>`recovery-${++sequence}`,
   loadProject:async id=>accountStorage.getItem('kt-studio-cards-v6:'+id),
   onRemove:async id=>{removed.push(id);accountStorage.removeItem('kt-studio-cards-v6:'+id)},
   onRecover:async(id,project,options)=>{recoveries.push({id,project,options});accountStorage.setItem('kt-studio-cards-v6:'+project.team.id,JSON.stringify(project))},
   request:async(url,options={})=>{
    let value;
    if(url==='/api/session')value={csrfToken:'token'};
    else if(url==='/api/drafts')value={teams:server.deleted?[]:[{id:'team',name:'Server',revision:server.revision}],deletedIds:server.deleted?['team']:[]};
    else if(options.method==='PUT'){
     if(server.fail)return {ok:false,status:503,json:async()=>({error:'Offline'})};
     const body=JSON.parse(options.body);uploads.push({url,...body});
     if(server.hold){const hold=server.hold;server.hold=null;hold.started();await hold.wait}
     if(body.revision!==server.revision)value={id:body.recoveryId,name:body.project.team.name,revision:1,recoveredFrom:'team',original:{id:'team',name:'Server',revision:server.revision}};
     else value={id:'team',name:body.project.team.name,revision:++server.revision};
    }else if(options.method==='DELETE'){server.deleted=true;value={id:'team',deleted:true}}
    else value={id:'team',name:'Server',revision:server.revision,project:original};
    return {ok:true,status:200,json:async()=>structuredClone(value)};
   }});
 }
 function edit(cloud,name){const project=model.newProject('team',name);project.strategicPloys[0].body=name+' private rule';storage.setItem('kt-studio-cards-v6:team',JSON.stringify(project));cloud.track(project);return project}
 return {storage,uploads,recoveries,removed,server,tab,edit};
}

test('failed persisted upload survives a clean tab refresh and editor restart with its base revision',async()=>{
 const h=recoveryHarness(),a=h.tab(),b=h.tab();await a.connect();await b.connect();
 h.edit(a,'Unsynced edit');await assert.rejects(a.save('team'),/Offline/);
 await b.connect(true); // The clean tab rewrites the old shared metadata object.
 const restarted=h.tab();await restarted.connect();
 assert.equal(restarted.state('team').dirty,true,'restart must protect persisted local content before community.init can adopt the server copy');
 h.server.revision=2;await restarted.connect(true);h.server.fail=false;await restarted.flush();
 assert.equal(h.uploads.length,1);assert.equal(h.uploads[0].revision,1,'keep the edited snapshot base revision');
 assert.equal(h.uploads[0].project.team.name,'Unsynced edit');
 assert.equal(h.uploads[0].project.strategicPloys[0].body,'Unsynced edit private rule');
 assert.equal(h.recoveries[0].project.team.name,'Unsynced edit');
 const clean=h.tab();await clean.connect();await clean.flush();assert.equal(h.uploads.length,1,'acknowledged recovery is not uploaded again');
});

test('restart recovers both independently dirty snapshots of one draft after clean metadata overwrite',async()=>{
 const h=recoveryHarness(),a=h.tab(),b=h.tab(),clean=h.tab();await a.connect();await b.connect();await clean.connect();
 h.edit(a,'Tab A');await assert.rejects(a.save('team'),/Offline/);
 h.edit(b,'Tab B');await assert.rejects(b.save('team'),/Offline/);
 await clean.connect(true);h.server.fail=false;
 const restarted=h.tab();await restarted.connect();await restarted.flush();
 assert.deepEqual(h.uploads.map(row=>row.project.team.name).sort(),['Tab A','Tab B']);
 assert(h.uploads.every(row=>row.revision===1),'neither pending snapshot may adopt the other tab upload revision');
 assert.equal(h.recoveries.length,1,'the second original-base snapshot receives a conflict recovery copy');
 assert.equal(new Set(h.uploads.map(row=>row.recoveryId)).size,2);
});

test('restart recovery respects deleted-draft tombstones and does not resurrect pending edits',async()=>{
 const h=recoveryHarness(),a=h.tab(),b=h.tab();await a.connect();await b.connect();
 h.edit(a,'Deleted pending edit');await assert.rejects(a.save('team'),/Offline/);
 await b.remove('team');h.server.fail=false;
 const restarted=h.tab();await restarted.connect();await restarted.flush();
 assert.deepEqual(restarted.list(),[]);assert.equal(h.uploads.length,0);
 assert.equal(h.storage.getItem('kt-studio-cards-v6:team'),null);
});

test('durable pending snapshots stay inside their account storage scope',async()=>{
 const h=recoveryHarness(),a=h.tab();await a.connect();h.edit(a,'Private account edit');await assert.rejects(a.save('team'),/Offline/);
 const otherAccount=h.tab(memory());await otherAccount.connect();h.server.fail=false;await otherAccount.flush();
 assert.equal(otherAccount.state('team').dirty,false);assert.equal(h.uploads.length,0);
 const restarted=h.tab();await restarted.connect();await restarted.flush();
 assert.equal(h.uploads[0]?.project.team.name,'Private account edit');
});

test('acknowledging one tab snapshot cannot erase another tab unacknowledged snapshot',async()=>{
 const h=recoveryHarness(),a=h.tab(),b=h.tab();await a.connect();await b.connect();h.server.fail=false;
 let started,release;const sent=new Promise(resolve=>started=resolve),wait=new Promise(resolve=>release=resolve);
 h.server.hold={started,wait};h.edit(a,'Acknowledged A');const saving=a.save('team');await sent;
 h.server.fail=true;h.edit(b,'Pending B');await assert.rejects(b.save('team'),/Offline/);
 h.server.fail=false;release();await saving;
 const restarted=h.tab();await restarted.connect();await restarted.flush();
 assert.deepEqual(h.uploads.map(row=>row.project.team.name),['Acknowledged A','Pending B']);
 assert.equal(h.uploads[1].revision,1,'the remaining snapshot retains its own base after another tab acknowledges revision 2');
});

test('legacy dirty metadata still uploads its persisted project after restart',async()=>{
 const h=recoveryHarness(),project=model.newProject('team','Legacy local edit');
 h.storage.setItem('kt-studio-cards-v6:team',JSON.stringify(project));
 h.storage.setItem('kt-studio-cloud-v1',JSON.stringify({team:{id:'team',name:'Legacy local edit',revision:1,dirty:true}}));
 h.server.revision=2;h.server.fail=false;
 const restarted=h.tab();await restarted.connect();await restarted.flush();
 assert.equal(h.uploads[0].revision,1);assert.equal(h.uploads[0].project.team.name,'Legacy local edit');
});

test('failed durable recovery write remains explicit when the account upload also fails',async()=>{
 const cloud=create({storage:memory(),schedule:null,loadProject:async()=>null,
  journal:{keys:async()=>[],save:async()=>false,load:async()=>null,remove:async()=>{}},
  request:async(url,options={})=>{
   if(options.method==='PUT')return {ok:false,status:503,json:async()=>({error:'Offline'})};
   return {ok:true,json:async()=>url==='/api/session'?{csrfToken:'token'}:{teams:[{id:'team',revision:1}]}};
  }});
 await cloud.connect();cloud.track(model.newProject('team','Not durably saved'));
 await assert.rejects(cloud.save('team'),/Offline/);
 assert.equal(cloud.state('team').dirty,true);
 assert.match(cloud.state('team').error,/Локальная копия.*Не закрывайте вкладку/,'the upload error must not hide failed local recovery persistence');
});

test('inaccessible pending journal stops connection before remote content can be adopted',async()=>{
 const calls=[];
 const cloud=create({storage:memory(),schedule:null,loadProject:async()=>null,
  journal:{keys:async()=>{throw Error('Recovery journal unavailable')}},
  request:async url=>{calls.push(url);return {ok:true,json:async()=>({teams:[]})}}});
 await assert.rejects(cloud.connect(),/Recovery journal unavailable/);
 assert.equal(cloud.isReady(),false);assert.deepEqual(calls,[]);
});

for(const remoteRevision of [1,2])test(`an unadopted restored upload at remote revision ${remoteRevision} preserves an independent editor branch`,async()=>{
 const h=recoveryHarness(),editing=h.tab();await editing.connect();h.edit(editing,'Restored A');
 await assert.rejects(editing.save('team'),/Offline/);
 h.server.revision=remoteRevision;
 const restarted=h.tab();await restarted.connect();h.server.fail=false;
 let started,release;const sent=new Promise(resolve=>started=resolve),wait=new Promise(resolve=>release=resolve);
 h.server.hold={started,wait};const saving=restarted.save('team');await sent;
 h.edit(restarted,'Independent B');release();await saving;
 if(remoteRevision===2){assert.equal(h.recoveries[0].project.team.name,'Restored A','the first recovery copy contains its uploaded payload, never the newer independent editor');assert.equal(h.recoveries[0].options.activate,false,'persist the earlier recovery without replacing the newer editor')}
 await restarted.flush();
 assert.deepEqual(h.uploads.map(row=>row.project.team.name),['Restored A','Independent B']);
 assert.deepEqual(h.uploads.map(row=>row.revision),[1,1],'the independent branch must retain its own base revision after either normal or conflict acknowledgement');
});

test('a project tracked with its own serialisation yields the same recovery snapshot and stays independent of the editor', async()=>{
 const snapshot=async(withSerialised)=>{
  const storage=memory(),h=harness(storage);await h.cloud.connect();
  h.project.strategicPloys[0].body='First edit';
  h.cloud.track(h.project,withSerialised?JSON.stringify(h.project):undefined);
  h.project.strategicPloys[0].body='Later edit that was never tracked';
  await h.cloud.flush();
  const records=storage.keys().map(key=>storage.getItem(key)).filter(value=>value.includes('"recoveryId"')).map(value=>JSON.parse(value).project);
  return {records,uploaded:h.calls.filter(call=>call.method==='PUT').map(call=>JSON.parse(call.body).project)};
 };
 const plain=await snapshot(false),reused=await snapshot(true);
 assert.deepEqual(reused,plain);
 for(const project of [...reused.records,...reused.uploaded])assert.equal(project.strategicPloys[0].body,'First edit');
 assert.ok(reused.records.length+reused.uploaded.length>0);
});
